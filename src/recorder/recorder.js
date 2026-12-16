// Kiosk audio recorder. Runs in the background of the POS app on the one tablet an admin enabled.
// - 5-minute chunks; each chunk is a complete, playable file.
// - Chunks are saved on the tablet (IndexedDB) first, then uploaded; offline chunks wait for the connection.
// - Follows the admin schedule / manual on-off. Never throws into the POS screen.
// - When the screen leaves the POS (e.g. the Square app opens for a card payment), the current chunk
//   is closed and saved; recording resumes when the POS comes back.
import { shouldRecord } from '../../shared/schedule.js';
import { createUploadQueue, idbStore } from './uploadQueue.js';
import { decideSilent } from '../../shared/silence.js';

const CHUNK_MS = 5 * 60 * 1000;
const TICK_MS = 15 * 1000;
const CONFIG_MS = 60 * 1000;

export const RECORDER_KEY_STORAGE = 'audioRecorderKey';

function pickMimeType() {
  const options = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4', 'audio/webm'];
  return options.find((t) => window.MediaRecorder?.isTypeSupported?.(t)) || '';
}

function deviceIdForThisTablet() {
  let id = localStorage.getItem('audioRecorderDeviceId');
  if (!id) {
    id = (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2)) ;
    localStorage.setItem('audioRecorderDeviceId', id);
  }
  return id;
}

export function startRecorder({ onStatus = () => {} } = {}) {
  const key = localStorage.getItem(RECORDER_KEY_STORAGE);
  if (!key || !navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
    onStatus({ state: 'disabled' });
    return () => {};
  }

  const deviceId = deviceIdForThisTablet();
  const mimeType = pickMimeType();
  let config = JSON.parse(localStorage.getItem('audioRecorderConfig') || 'null') || { mode: 'off', schedule: null };
  let stream = null, rec = null, parts = [], chunkStart = 0, rotateTimer = null;
  let audioCtx = null, analyser = null, levelTimer = null, peak = 0, runningSamples = 0, totalSamples = 0;
  let wakeLock = null, stopped = false, lastError = null, retryAfter = 0, queued = 0, recording = false;

  const status = () => onStatus({ state: lastError ? 'error' : recording ? 'recording' : 'idle', queued, message: lastError });

  const queue = createUploadQueue({
    store: idbStore(),
    upload: async (item) => {
      const res = await fetch('/api/audio/chunks', {
        method: 'POST',
        headers: {
          'Content-Type': item.mimeType || 'audio/webm',
          'X-Recorder-Key': key,
          'X-Chunk-Id': item.id,
          'X-Device-Id': item.deviceId,
          'X-Started-At': String(item.startedAt),
          'X-Ended-At': String(item.endedAt),
          'X-Client-Now': String(Date.now()),
          'X-Silent': item.silent ? '1' : '0',
          'X-Peak': String(item.peak ?? ''),
          'X-Meter-Coverage': String(item.coverage ?? ''),
        },
        body: item.blob,
      });
      if (res.ok) return { ok: true };
      if (res.status === 413 || res.status === 422) return { ok: false, retry: false };
      return { ok: false, retry: true };
    },
  });

  async function flush() {
    try { await queue.flush(); queued = await queue.size(); status(); } catch { /* try again later */ }
  }

  async function loadConfig() {
    try {
      const res = await fetch('/api/audio/config');
      if (res.ok) {
        config = await res.json();
        localStorage.setItem('audioRecorderConfig', JSON.stringify(config));
      }
    } catch { /* offline: keep the last known schedule */ }
  }

  async function chooseMic() {
    // Prefer the admin's mic name, otherwise anything that looks like a USB / external mic.
    const devices = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audioinput');
    const wanted = (config.preferredMicLabel || '').toLowerCase();
    const match = (d) => (wanted ? d.label.toLowerCase().includes(wanted) : /usb|external|lavalier|lav|rode|boya/i.test(d.label));
    return devices.find(match)?.deviceId || null;
  }

  async function openStream() {
    const base = { echoCancellation: false, noiseSuppression: true, autoGainControl: true };
    let s = await navigator.mediaDevices.getUserMedia({ audio: base });
    const preferred = await chooseMic(); // labels are only readable after permission
    const current = s.getAudioTracks()[0]?.getSettings?.().deviceId;
    if (preferred && preferred !== current) {
      s.getTracks().forEach((t) => t.stop());
      s = await navigator.mediaDevices.getUserMedia({ audio: { ...base, deviceId: { exact: preferred } } });
    }
    return s;
  }

  function startLevelMeter() {
    try {
      audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      // Android starts it "suspended" without a user tap; try now, and again on every tap (see wakeAudio).
      audioCtx.resume?.().catch(() => {});
      const src = audioCtx.createMediaStreamSource(stream);
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 1024;
      src.connect(analyser);
      const buf = new Float32Array(analyser.fftSize);
      levelTimer = setInterval(() => {
        totalSamples++;
        if (audioCtx.state !== 'running') { audioCtx.resume?.().catch(() => {}); return; }
        runningSamples++;
        analyser.getFloatTimeDomainData(buf);
        let sum = 0;
        for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
        peak = Math.max(peak, Math.sqrt(sum / buf.length));
      }, 500);
    } catch { audioCtx = null; /* no meter: decideSilent sees no running samples and keeps the chunk */ }
  }

  function startChunk() {
    parts = [];
    peak = 0; runningSamples = 0; totalSamples = 0;
    chunkStart = Date.now();
    const thisStart = chunkStart;
    const r = new MediaRecorder(stream, mimeType ? { mimeType, audioBitsPerSecond: 32000 } : undefined);
    const chunkParts = parts;
    r.ondataavailable = (e) => { if (e.data && e.data.size) chunkParts.push(e.data); };
    r.onstop = async () => {
      const endedAt = Date.now();
      const meter = { peak, runningSamples, totalSamples };
      const silent = decideSilent(meter);
      const blob = new Blob(chunkParts, { type: r.mimeType || mimeType || 'audio/webm' });
      if (blob.size > 0 && endedAt - thisStart > 2000) {
        try {
          await queue.add({ id: `${deviceId}-${thisStart}`, deviceId, startedAt: thisStart, endedAt, mimeType: blob.type, blob, silent, peak: meter.peak, coverage: meter.totalSamples ? meter.runningSamples / meter.totalSamples : 0 });
        } catch (e) { lastError = 'Could not save audio on tablet'; }
        flush();
      }
    };
    r.start(10000); // hand data over every 10 s so a stop always has everything
    rec = r;
    rotateTimer = setTimeout(rotate, CHUNK_MS);
  }

  function closeChunk() {
    clearTimeout(rotateTimer);
    if (rec && rec.state !== 'inactive') { try { rec.stop(); } catch { /* ignore */ } }
    rec = null;
  }

  function rotate() {
    closeChunk();
    if (recording && stream) startChunk();
  }

  async function begin() {
    if (Date.now() < retryAfter) return;
    try {
      stream = await openStream();
      startLevelMeter();
      recording = true;
      lastError = null;
      startChunk();
      try { wakeLock = await navigator.wakeLock?.request('screen'); } catch { /* optional */ }
    } catch (e) {
      lastError = e.name === 'NotAllowedError' ? 'Microphone permission denied' : 'Microphone not available';
      retryAfter = Date.now() + 60 * 1000;
      end();
    }
    status();
  }

  function end() {
    closeChunk();
    recording = false;
    clearInterval(levelTimer);
    try { audioCtx?.close(); } catch { /* ignore */ }
    audioCtx = null;
    stream?.getTracks().forEach((t) => t.stop());
    stream = null;
    try { wakeLock?.release(); } catch { /* ignore */ }
    wakeLock = null;
    status();
  }

  async function tick() {
    if (stopped) return;
    const want = shouldRecord(config) && document.visibilityState === 'visible';
    if (want && !recording) await begin();
    else if (!want && recording) end();
  }

  const onVisibility = () => { if (document.visibilityState === 'hidden') end(); else { audioCtx?.resume?.().catch(() => {}); tick(); } };
  const wakeAudio = () => { if (audioCtx && audioCtx.state !== 'running') audioCtx.resume?.().catch(() => {}); };
  const onPageHide = () => end();
  const onOnline = () => flush();
  const onDeviceChange = () => { if (recording) { end(); setTimeout(tick, 1000); } };

  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('pagehide', onPageHide);
  window.addEventListener('online', onOnline);
  document.addEventListener('pointerdown', wakeAudio, { passive: true });
  document.addEventListener('keydown', wakeAudio);
  navigator.mediaDevices.addEventListener?.('devicechange', onDeviceChange);

  const tickTimer = setInterval(tick, TICK_MS);
  const configTimer = setInterval(() => loadConfig().then(tick), CONFIG_MS);
  const flushTimer = setInterval(flush, 60 * 1000);
  loadConfig().then(tick);
  flush();

  return function stop() {
    stopped = true;
    clearInterval(tickTimer); clearInterval(configTimer); clearInterval(flushTimer);
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('pagehide', onPageHide);
    window.removeEventListener('online', onOnline);
    document.removeEventListener('pointerdown', wakeAudio);
    document.removeEventListener('keydown', wakeAudio);
    navigator.mediaDevices.removeEventListener?.('devicechange', onDeviceChange);
    end();
  };
}
