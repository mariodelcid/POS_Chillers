import React, { useEffect, useState, useCallback } from 'react';
import { DAYS, localDate } from '../../shared/schedule.js';
import { RECORDER_KEY_STORAGE } from '../recorder/recorder.js';

const TZ = 'America/Chicago';
const usd = (c) => '$' + ((c || 0) / 100).toFixed(2);
const timeCT = (d) => new Date(d).toLocaleTimeString('en-US', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });
const today = () => localDate(new Date());

const box = { background: '#fff', border: '1px solid #e5e7eb', borderRadius: 10, padding: 16, marginBottom: 16 };
const btn = (bg = '#2563eb') => ({ padding: '8px 14px', background: bg, color: '#fff', border: 'none', borderRadius: 6, cursor: 'pointer', fontSize: 14 });
const inp = { padding: '6px 8px', border: '1px solid #d1d5db', borderRadius: 6, fontSize: 14 };

function useApi(token, onLogout) {
  return useCallback(async (url, opts = {}) => {
    const res = await fetch(url, {
      ...opts,
      headers: { ...(opts.body ? { 'Content-Type': 'application/json' } : {}), ...(opts.headers || {}), Authorization: `Bearer ${token}` },
    });
    if (res.status === 401) { onLogout(); throw new Error('Session expired'); }
    if (!res.ok) { let m = res.statusText; try { m = (await res.json()).error || m; } catch { /* */ } throw new Error(m); }
    return res;
  }, [token, onLogout]);
}

function Login({ onLogin }) {
  const [name, setName] = useState(localStorage.getItem('adminName') || '');
  const [pin, setPin] = useState('');
  const [err, setErr] = useState('');
  const submit = async (e) => {
    e.preventDefault(); setErr('');
    const res = await fetch('/api/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, pin }) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return setErr(data.error || 'Login failed');
    localStorage.setItem('adminName', name);
    sessionStorage.setItem('adminToken', data.token);
    onLogin(data.token);
  };
  return (
    <form onSubmit={submit} style={{ ...box, maxWidth: 340, margin: '40px auto' }}>
      <h3 style={{ marginTop: 0 }}>Admin login</h3>
      <div style={{ display: 'grid', gap: 10 }}>
        <input style={inp} placeholder="Your name" value={name} onChange={(e) => setName(e.target.value)} />
        <input style={inp} placeholder="PIN" type="password" inputMode="numeric" value={pin} onChange={(e) => setPin(e.target.value)} />
        <button style={btn()} type="submit">Log in</button>
        {err && <div style={{ color: '#dc2626' }}>{err}</div>}
      </div>
    </form>
  );
}

function SegmentLink({ id, onOpen }) {
  return <a href={`#seg-${id}`} onClick={(e) => { e.preventDefault(); onOpen(id); }} style={{ fontSize: 12, marginRight: 6 }}>#{id}</a>;
}

function Summary({ api, date, setDate, openSegment }) {
  const [s, setS] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const load = useCallback(() => { setErr(''); api(`/api/admin/audio/summary?date=${date}`).then((r) => r.json()).then(setS).catch((e) => setErr(e.message)); }, [api, date]);
  useEffect(load, [load]);
  const generate = async () => {
    setBusy(true); setErr('');
    try { setS(await (await api('/api/admin/audio/summary/generate', { method: 'POST', body: JSON.stringify({ date }) })).json()); }
    catch (e) { setErr(e.message); }
    setBusy(false);
  };
  const exportCsv = async () => {
    const blob = await (await api(`/api/admin/audio/summary.csv?date=${date}`)).blob();
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `sales-summary-${date}.csv`; a.click();
  };
  const list = (title, items) => (
    <div style={box}>
      <h4 style={{ marginTop: 0 }}>{title} ({items?.length || 0})</h4>
      {!items?.length ? <div style={{ opacity: 0.6 }}>None</div> : (
        <ul style={{ margin: 0, paddingLeft: 18 }}>
          {items.map((x, i) => <li key={i} style={{ marginBottom: 4 }}>{x.text} {(x.segmentIds || []).map((id) => <SegmentLink key={id} id={id} onOpen={openSegment} />)}</li>)}
        </ul>
      )}
    </div>
  );
  return (
    <div>
      <div className="no-print" style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 16, flexWrap: 'wrap' }}>
        <input type="date" style={inp} value={date} onChange={(e) => setDate(e.target.value)} />
        <button style={btn()} onClick={generate} disabled={busy}>{busy ? 'Working…' : s ? 'Regenerate' : 'Generate now'}</button>
        {s && <button style={btn('#059669')} onClick={exportCsv}>Export CSV</button>}
        {s && <button style={btn('#6b7280')} onClick={() => window.print()}>Print / Save PDF</button>}
      </div>
      {err && <div style={{ color: '#dc2626', marginBottom: 12 }}>{err}</div>}
      {!s ? <div style={{ opacity: 0.7 }}>No summary for {date} yet. It is made automatically about 20 minutes after closing, or press Generate now.</div> : (
        <div>
          <h3>Daily summary — {date}</h3>
          <div style={{ ...box, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 12 }}>
            <div><div style={{ fontSize: 12, opacity: 0.6 }}>Total</div><b>{usd(s.totals.totalCents)}</b></div>
            <div><div style={{ fontSize: 12, opacity: 0.6 }}>Sales</div><b>{s.totals.sales}</b></div>
            <div><div style={{ fontSize: 12, opacity: 0.6 }}>Cash</div><b>{usd(s.totals.cashCents)}</b></div>
            <div><div style={{ fontSize: 12, opacity: 0.6 }}>Credit</div><b>{usd(s.totals.creditCents)}</b></div>
            <div><div style={{ fontSize: 12, opacity: 0.6 }}>Sales with conversation</div><b>{s.salesWithConversation}</b></div>
            <div><div style={{ fontSize: 12, opacity: 0.6 }}>Possible missed sales</div><b style={{ color: '#dc2626' }}>{s.missedSales.length}</b></div>
          </div>
          {s.aiError && <div style={{ ...box, color: '#b45309' }}>Transcript analysis problem: {s.aiError}</div>}
          <div style={box}>
            <h4 style={{ marginTop: 0 }}>Top items</h4>
            {s.topItems.map((i) => <div key={i.name} style={{ display: 'flex', justifyContent: 'space-between' }}><span>{i.name}</span><span>{i.quantity} · {usd(i.revenueCents)}</span></div>)}
          </div>
          {list('What customers asked for', s.customerRequests)}
          {list('Customer questions', s.questions)}
          {list('Prices quoted', s.pricesQuoted)}
          {list('Complaints', s.complaints)}
          <div style={box}>
            <h4 style={{ marginTop: 0 }}>Possible missed sales ({s.missedSales.length})</h4>
            {s.missedSales.length === 0 ? <div style={{ opacity: 0.6 }}>None</div> : s.missedSales.map((m, i) => (
              <div key={i} style={{ borderTop: i ? '1px solid #f3f4f6' : 'none', padding: '6px 0' }}>
                <b>{timeCT(m.start)}–{timeCT(m.end)}</b> {m.preview} <SegmentLink id={m.segmentIds[0]} onOpen={openSegment} />
              </div>
            ))}
          </div>
          {list('Other notes', s.notes)}
        </div>
      )}
    </div>
  );
}

function Transcripts({ api, date, setDate, focusSegment }) {
  const [chunks, setChunks] = useState([]);
  const [audioUrls, setAudioUrls] = useState({});
  const [err, setErr] = useState('');
  useEffect(() => { setErr(''); api(`/api/admin/audio/day?date=${date}`).then((r) => r.json()).then(setChunks).catch((e) => setErr(e.message)); }, [api, date]);
  useEffect(() => {
    if (!focusSegment) return;
    const el = document.getElementById(`seg-${focusSegment}`);
    if (el) { el.scrollIntoView({ block: 'center' }); el.style.background = '#fef9c3'; }
  }, [chunks, focusSegment]);
  const play = async (id) => {
    try {
      const blob = await (await api(`/api/admin/audio/chunks/${id}/audio`)).blob();
      setAudioUrls((u) => ({ ...u, [id]: URL.createObjectURL(blob) }));
    } catch (e) { alert(e.message); }
  };
  const retry = async (id) => { await api(`/api/admin/audio/chunks/${id}/retry`, { method: 'POST' }); alert('Queued for transcription'); };
  const silentCount = chunks.filter((c) => c.error === 'silent - not transcribed' && c.hasAudio).length;
  const retranscribeSilent = async () => {
    if (!window.confirm(`Send ${silentCount} chunk(s) marked silent on ${date} to OpenAI for transcription? This uses OpenAI credit.`)) return;
    try {
      const r = await (await api('/api/admin/audio/day/retranscribe-silent', { method: 'POST', body: JSON.stringify({ date }) })).json();
      alert(`${r.queued} chunk(s) queued. They are transcribed one at a time in the background.`);
    } catch (e) { alert(e.message); }
  };
  return (
    <div>
      <div style={{ marginBottom: 16, display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <input type="date" style={inp} value={date} onChange={(e) => setDate(e.target.value)} />
        {silentCount > 0 && <button style={btn('#b45309')} onClick={retranscribeSilent}>Transcribe {silentCount} chunk(s) marked silent</button>}
      </div>
      {err && <div style={{ color: '#dc2626' }}>{err}</div>}
      {chunks.length === 0 && <div style={{ opacity: 0.7 }}>No recordings for {date}.</div>}
      {chunks.map((c) => (
        <div key={c.id} style={box}>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginBottom: 8 }}>
            <b>{timeCT(c.startedAt)}–{timeCT(c.endedAt)}</b>
            <span style={{ fontSize: 12, padding: '2px 8px', borderRadius: 10, background: c.status === 'transcribed' ? '#dcfce7' : c.status === 'failed' ? '#fee2e2' : '#e0e7ff' }}>{c.status}</span>
            {c.error && <span style={{ fontSize: 12, opacity: 0.7 }}>{c.error}</span>}
            {c.hasAudio ? (audioUrls[c.id] ? <audio controls src={audioUrls[c.id]} style={{ height: 32 }} /> : <button style={btn('#374151')} onClick={() => play(c.id)}>▶ Play</button>)
              : <span style={{ fontSize: 12, opacity: 0.6 }}>audio deleted</span>}
            {c.status === 'failed' && c.hasAudio && <button style={btn('#b45309')} onClick={() => retry(c.id)}>Retry</button>}
          </div>
          {c.segments.map((s) => (
            <div key={s.id} id={`seg-${s.id}`} style={{ display: 'grid', gridTemplateColumns: '64px 70px 1fr auto', gap: 8, padding: '3px 0', fontSize: 14 }}>
              <span style={{ opacity: 0.6 }}>{timeCT(s.startAt)}</span>
              <span style={{ fontWeight: 600 }}>{s.speaker ? `Spk ${s.speaker}` : ''}</span>
              <span>{s.text}</span>
              <span>{s.saleLinks.map((l) => <span key={l.saleId} style={{ fontSize: 11, background: '#dcfce7', borderRadius: 8, padding: '1px 6px', marginLeft: 4 }}>Sale #{l.saleId}</span>)}</span>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

function Settings({ api }) {
  const [s, setS] = useState(null);
  const [msg, setMsg] = useState('');
  const [enabledHere, setEnabledHere] = useState(!!localStorage.getItem(RECORDER_KEY_STORAGE));
  const [recStatus, setRecStatus] = useState(window.__recorderStatus || null);
  useEffect(() => {
    const on = () => setRecStatus({ ...window.__recorderStatus });
    window.addEventListener('recorder-status', on);
    return () => window.removeEventListener('recorder-status', on);
  }, []);
  const [enableMsg, setEnableMsg] = useState('');
  useEffect(() => { api('/api/admin/audio/settings').then((r) => r.json()).then(setS).catch((e) => setMsg(e.message)); }, [api]);
  if (!s) return <div>{msg || 'Loading…'}</div>;
  const setDay = (d, k, v) => setS({ ...s, schedule: { ...s.schedule, [d]: { ...s.schedule[d], [k]: v } } });
  const save = async (patch = {}) => {
    setMsg('');
    try {
      const body = { mode: s.mode, schedule: s.schedule, retentionDays: Number(s.retentionDays), businessName: s.businessName, preferredMicLabel: s.preferredMicLabel || null, beforeSeconds: Number(s.beforeSeconds), afterSeconds: Number(s.afterSeconds), ...patch };
      const next = await (await api('/api/admin/audio/settings', { method: 'PUT', body: JSON.stringify(body) })).json();
      setS((cur) => ({ ...cur, ...next })); setMsg('Saved');
    } catch (e) { setMsg(e.message); }
  };
  const enableHere = async () => {
    try {
      const { key } = await (await api('/api/admin/recorder-key')).json();
      localStorage.setItem(RECORDER_KEY_STORAGE, key);
      setEnabledHere(true);
      alert('This tablet is now the recorder. The page will reload; allow the microphone when asked.');
      window.location.href = '/';
    } catch (e) { setEnableMsg(e.message); }
  };
  const disableHere = () => { localStorage.removeItem(RECORDER_KEY_STORAGE); setEnabledHere(false); window.location.reload(); };
  const DAY_NAMES = { sun: 'Sunday', mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday' };
  return (
    <div>
      <div style={box}>
        <h4 style={{ marginTop: 0 }}>Recording</h4>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {[['auto', 'Follow schedule'], ['on', 'Always on'], ['off', 'Off']].map(([v, l]) => (
            <button key={v} onClick={() => { setS({ ...s, mode: v }); save({ mode: v }); }} style={btn(s.mode === v ? '#2563eb' : '#9ca3af')}>{l}</button>
          ))}
        </div>
        <div style={{ marginTop: 12, fontSize: 14 }}>
          This tablet: {enabledHere ? <b style={{ color: '#059669' }}>recorder enabled</b> : <b>not recording</b>}{' '}
          {enabledHere ? <button style={btn('#6b7280')} onClick={disableHere}>Disable on this tablet</button> : <button style={btn('#059669')} onClick={enableHere}>Make this tablet the recorder</button>}
        </div>
        {enableMsg && <div style={{ marginTop: 8, color: '#dc2626', fontWeight: 600 }}>{enableMsg}</div>}
        {enabledHere && recStatus && (
          <div style={{ marginTop: 8, fontSize: 14, fontWeight: 600, color: recStatus.state === 'recording' ? '#dc2626' : recStatus.state === 'error' ? '#b45309' : '#6b7280' }}>
            Status right now: {recStatus.state === 'recording' ? '● Recording' : recStatus.state === 'error' ? `Not recording — ${recStatus.message}` : 'Not recording (outside schedule or switched off)'}
            {recStatus.queued ? ` · ${recStatus.queued} chunk(s) waiting to upload` : ''}
          </div>
        )}
      </div>
      <div style={box}>
        <h4 style={{ marginTop: 0 }}>Schedule (Central Time)</h4>
        {DAYS.map((d) => (
          <div key={d} style={{ display: 'grid', gridTemplateColumns: '110px 60px 110px 20px 110px', gap: 8, alignItems: 'center', marginBottom: 6 }}>
            <span>{DAY_NAMES[d]}</span>
            <input type="checkbox" checked={s.schedule[d].enabled} onChange={(e) => setDay(d, 'enabled', e.target.checked)} />
            <input type="time" style={inp} value={s.schedule[d].start} disabled={!s.schedule[d].enabled} onChange={(e) => setDay(d, 'start', e.target.value)} />
            <span>–</span>
            <input type="time" style={inp} value={s.schedule[d].end} disabled={!s.schedule[d].enabled} onChange={(e) => setDay(d, 'end', e.target.value)} />
          </div>
        ))}
      </div>
      <div style={{ ...box, display: 'grid', gap: 10, maxWidth: 480 }}>
        <label>Delete audio after (days) <input style={{ ...inp, width: 70 }} type="number" min="1" max="365" value={s.retentionDays} onChange={(e) => setS({ ...s, retentionDays: e.target.value })} /> <span style={{ fontSize: 12, opacity: 0.6 }}>Transcripts are kept.</span></label>
        <label>Business name <input style={inp} value={s.businessName} onChange={(e) => setS({ ...s, businessName: e.target.value })} /></label>
        <label>Preferred mic name contains <input style={inp} placeholder="e.g. USB (blank = auto)" value={s.preferredMicLabel || ''} onChange={(e) => setS({ ...s, preferredMicLabel: e.target.value })} /></label>
        <label>Link conversation from <input style={{ ...inp, width: 70 }} type="number" value={s.beforeSeconds} onChange={(e) => setS({ ...s, beforeSeconds: e.target.value })} /> s before to <input style={{ ...inp, width: 70 }} type="number" value={s.afterSeconds} onChange={(e) => setS({ ...s, afterSeconds: e.target.value })} /> s after each sale</label>
      </div>
      <button style={btn()} onClick={() => save()}>Save settings</button> <span style={{ marginLeft: 8 }}>{msg}</span>
      <div style={{ ...box, marginTop: 16, fontSize: 13 }}>
        <b>Server setup:</b> OpenAI key {s.openaiKeySet ? '✅' : '❌ set OPENAI_API_KEY'} · Recorder key {s.recorderKeySet ? '✅' : '❌ set RECORDER_KEY'} · Audio folder {s.audioDirSet ? '✅' : '⚠️ set AUDIO_DIR to a Railway volume'}
      </div>
    </div>
  );
}

function Sign({ api }) {
  const [name, setName] = useState('');
  useEffect(() => { api('/api/admin/audio/settings').then((r) => r.json()).then((s) => setName(s.businessName)).catch(() => {}); }, [api]);
  return (
    <div>
      <button className="no-print" style={{ ...btn(), marginBottom: 16 }} onClick={() => window.print()}>Print sign</button>
      <div className="print-area" style={{ border: '6px solid #111', padding: 40, maxWidth: 680, textAlign: 'center', fontFamily: 'Arial, sans-serif' }}>
        <div style={{ fontSize: 56 }}>🎙️</div>
        <div style={{ fontSize: 40, fontWeight: 800, letterSpacing: 1 }}>NOTICE</div>
        <div style={{ fontSize: 30, fontWeight: 700, margin: '12px 0' }}>This area is audio recorded</div>
        <div style={{ fontSize: 18, marginBottom: 28 }}>{name || 'This business'} records audio at this counter during business hours for quality, training and customer service.</div>
        <hr style={{ border: 0, borderTop: '2px solid #111', margin: '20px 0' }} />
        <div style={{ fontSize: 40, fontWeight: 800, letterSpacing: 1 }}>AVISO</div>
        <div style={{ fontSize: 30, fontWeight: 700, margin: '12px 0' }}>En esta área se graba audio</div>
        <div style={{ fontSize: 18 }}>{name || 'Este negocio'} graba audio en este mostrador durante el horario de atención para calidad, capacitación y servicio al cliente.</div>
      </div>
    </div>
  );
}

function AccessLog({ api }) {
  const [rows, setRows] = useState([]);
  useEffect(() => { api('/api/admin/audio/access-log').then((r) => r.json()).then(setRows).catch(() => {}); }, [api]);
  return (
    <div style={box}>
      <h4 style={{ marginTop: 0 }}>Who accessed what (last 300)</h4>
      {rows.map((r) => (
        <div key={r.id} style={{ display: 'grid', gridTemplateColumns: '170px 120px 180px 1fr', gap: 8, fontSize: 13, borderBottom: '1px solid #f3f4f6', padding: '3px 0' }}>
          <span>{new Date(r.createdAt).toLocaleString('en-US', { timeZone: TZ })}</span><b>{r.who}</b><span>{r.action}</span><span style={{ opacity: 0.7 }}>{r.target || ''} {r.ip ? `· ${r.ip}` : ''}</span>
        </div>
      ))}
    </div>
  );
}

export default function AudioAdmin() {
  const [token, setToken] = useState(sessionStorage.getItem('adminToken'));
  const logout = useCallback(() => { sessionStorage.removeItem('adminToken'); setToken(null); }, []);
  const api = useApi(token, logout);
  const [tab, setTab] = useState('summary');
  const [date, setDate] = useState(today());
  const [focus, setFocus] = useState(null);
  if (!token) return <Login onLogin={setToken} />;
  const openSegment = (id) => { setFocus(id); setTab('transcripts'); };
  const tabs = [['summary', 'Daily summary'], ['transcripts', 'Transcripts'], ['settings', 'Settings'], ['sign', 'Sign'], ['log', 'Access log']];
  return (
    <div style={{ padding: 16, background: '#f9fafb', minHeight: '100%' }}>
      <style>{`@media print { .no-print, header { display: none !important; } body { background: #fff; } }`}</style>
      <div className="no-print" style={{ display: 'flex', gap: 4, borderBottom: '2px solid #e5e7eb', marginBottom: 16, flexWrap: 'wrap' }}>
        {tabs.map(([id, label]) => (
          <button key={id} onClick={() => setTab(id)} style={{ padding: '10px 16px', border: 'none', background: 'transparent', cursor: 'pointer', borderBottom: tab === id ? '2px solid #2563eb' : '2px solid transparent', color: tab === id ? '#2563eb' : '#6b7280', fontWeight: tab === id ? 700 : 400, marginBottom: -2 }}>{label}</button>
        ))}
        <button onClick={logout} style={{ marginLeft: 'auto', border: 'none', background: 'transparent', color: '#6b7280', cursor: 'pointer' }}>Log out</button>
      </div>
      {tab === 'summary' && <Summary api={api} date={date} setDate={setDate} openSegment={openSegment} />}
      {tab === 'transcripts' && <Transcripts api={api} date={date} setDate={setDate} focusSegment={focus} />}
      {tab === 'settings' && <Settings api={api} />}
      {tab === 'sign' && <Sign api={api} />}
      {tab === 'log' && <AccessLog api={api} />}
    </div>
  );
}
