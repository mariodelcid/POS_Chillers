import express from 'express';
import crypto from 'crypto';
import {
  signToken, checkPin, loginAllowed, recordFailedLogin, clientIp, requireAdmin, makeAccessLogger,
} from './auth.js';
import { saveChunkFile, readChunkFile } from './storage.js';
import { getSettings } from './settings.js';
import { buildSummary, summaryToCsv } from './summary.js';
import { matchRecent } from './jobs.js';
import { validateSchedule, dayRange, localDate } from '../../shared/schedule.js';

const MAX_CHUNK_BYTES = 30 * 1024 * 1024;

export function audioRouter(prisma) {
  const r = express.Router();
  const logAccess = makeAccessLogger(prisma);
  const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '');

  // ---------- Recorder (the tablet) ----------

  // Schedule and on/off state. No transcripts or audio here.
  r.get('/api/audio/config', async (_req, res) => {
    try {
      const s = await getSettings(prisma);
      res.json({ mode: s.mode, schedule: s.schedule, preferredMicLabel: s.preferredMicLabel, serverNow: Date.now() });
    } catch (e) { res.status(500).json({ error: e.message }); }
  });

  // Upload one chunk. Body = raw audio; details in headers. Needs the recorder key.
  r.post('/api/audio/chunks', express.raw({ type: () => true, limit: MAX_CHUNK_BYTES }), async (req, res) => {
    try {
      const key = process.env.RECORDER_KEY;
      const given = String(req.headers['x-recorder-key'] || '');
      if (!key || given.length !== key.length || !crypto.timingSafeEqual(Buffer.from(given), Buffer.from(key))) {
        return res.status(401).json({ error: 'Recorder not enabled on this device' });
      }
      const clientChunkId = String(req.headers['x-chunk-id'] || '');
      const deviceId = String(req.headers['x-device-id'] || 'unknown').slice(0, 80);
      const clientStart = Number(req.headers['x-started-at']);
      const clientEnd = Number(req.headers['x-ended-at']);
      const clientNow = Number(req.headers['x-client-now']);
      const silent = req.headers['x-silent'] === '1';
      const num = (h) => { const v = Number(req.headers[h]); return Number.isFinite(v) && req.headers[h] !== '' ? v : null; };
      const clientPeak = num('x-peak');
      const meterCoverage = num('x-meter-coverage');
      const mimeType = String(req.headers['content-type'] || 'audio/webm').slice(0, 100);
      if (!clientChunkId || !clientStart || !clientEnd || clientEnd <= clientStart) return res.status(422).json({ error: 'Bad chunk details' });
      if (!Buffer.isBuffer(req.body) || req.body.length === 0) return res.status(422).json({ error: 'Empty chunk' });

      // Already have it (a retry after a lost response): say OK so the tablet deletes its copy.
      const existing = await prisma.audioChunk.findUnique({ where: { clientChunkId } });
      if (existing) return res.json({ ok: true, id: existing.id, duplicate: true });

      // Correct for the tablet's clock being off.
      const skew = clientNow ? Date.now() - clientNow : 0;
      const fix = Math.abs(skew) > 2000 ? skew : 0;
      const startedAt = new Date(clientStart + fix);
      const endedAt = new Date(clientEnd + fix);

      const filePath = await saveChunkFile({ clientChunkId, dateFolder: localDate(startedAt), mimeType, buffer: req.body });
      const chunk = await prisma.audioChunk.create({
        data: {
          clientChunkId, deviceId, startedAt, endedAt, mimeType, sizeBytes: req.body.length, filePath,
          clientPeak, meterCoverage,
          status: silent ? 'transcribed' : 'uploaded', error: silent ? 'silent - not transcribed' : null,
        },
      });
      res.json({ ok: true, id: chunk.id });
    } catch (e) {
      console.error('[audio] upload failed', e.message);
      res.status(500).json({ error: 'Upload failed' });
    }
  });

  // ---------- Admin ----------

  r.post('/api/admin/login', async (req, res) => {
    const ip = clientIp(req);
    if (!process.env.ADMIN_PIN) return res.status(503).json({ error: 'ADMIN_PIN is not set on the server' });
    if (!loginAllowed(ip)) return res.status(429).json({ error: 'Too many tries. Wait 15 minutes.' });
    const name = String(req.body?.name || '').trim().slice(0, 40);
    if (!name) return res.status(400).json({ error: 'Enter your name' });
    if (!checkPin(String(req.body?.pin || ''))) {
      recordFailedLogin(ip);
      await prisma.audioAccessLog.create({ data: { who: name, action: 'login-failed', ip } }).catch(() => {});
      return res.status(401).json({ error: 'Wrong PIN' });
    }
    await prisma.audioAccessLog.create({ data: { who: name, action: 'login', ip } }).catch(() => {});
    res.json({ token: signToken(name), name });
  });

  r.use('/api/admin', requireAdmin);

  r.get('/api/admin/audio/settings', async (_req, res) => {
    const s = await getSettings(prisma);
    res.json({ ...s, scheduleJson: undefined, recorderKeySet: !!process.env.RECORDER_KEY, openaiKeySet: !!process.env.OPENAI_API_KEY, audioDirSet: !!process.env.AUDIO_DIR });
  });

  r.put('/api/admin/audio/settings', async (req, res) => {
    const b = req.body || {};
    const data = {};
    if (b.schedule) {
      const err = validateSchedule(b.schedule);
      if (err) return res.status(400).json({ error: err });
      data.scheduleJson = JSON.stringify(b.schedule);
    }
    if (b.mode) {
      if (!['auto', 'on', 'off'].includes(b.mode)) return res.status(400).json({ error: 'Bad mode' });
      data.mode = b.mode;
    }
    if (b.retentionDays != null) {
      const d = Number(b.retentionDays);
      if (!Number.isInteger(d) || d < 1 || d > 365) return res.status(400).json({ error: 'Retention must be 1-365 days' });
      data.retentionDays = d;
    }
    if (b.businessName != null) data.businessName = String(b.businessName).slice(0, 80);
    if (b.preferredMicLabel !== undefined) data.preferredMicLabel = b.preferredMicLabel ? String(b.preferredMicLabel).slice(0, 80) : null;
    for (const k of ['beforeSeconds', 'afterSeconds']) {
      if (b[k] != null) {
        const v = Number(b[k]);
        if (!Number.isInteger(v) || v < 0 || v > 1800) return res.status(400).json({ error: `${k} must be 0-1800` });
        data[k] = v;
      }
    }
    await getSettings(prisma);
    await prisma.audioSettings.update({ where: { id: 1 }, data });
    await logAccess(req, 'settings-changed', Object.keys(data).join(','));
    const s = await getSettings(prisma);
    res.json({ ...s, scheduleJson: undefined });
  });

  // Turns the tablet the admin is using into the recorder.
  r.get('/api/admin/recorder-key', async (req, res) => {
    if (!process.env.RECORDER_KEY) return res.status(503).json({ error: 'RECORDER_KEY is not set on the server' });
    await logAccess(req, 'enable-recorder-device');
    res.json({ key: process.env.RECORDER_KEY });
  });

  r.get('/api/admin/audio/status', async (_req, res) => {
    const today = dayRange(localDate(new Date()));
    const [byStatus, last] = await Promise.all([
      prisma.audioChunk.groupBy({ by: ['status'], _count: true, where: { startedAt: { gte: today.start } } }),
      prisma.audioChunk.findFirst({ orderBy: { startedAt: 'desc' }, select: { startedAt: true, endedAt: true, deviceId: true, createdAt: true } }),
    ]);
    res.json({ today: Object.fromEntries(byStatus.map((x) => [x.status, x._count])), lastChunk: last });
  });

  // Chunks and transcript for one day.
  r.get('/api/admin/audio/day', async (req, res) => {
    const date = isDate(req.query.date) ? req.query.date : localDate(new Date());
    const { start, end } = dayRange(date);
    const chunks = await prisma.audioChunk.findMany({
      where: { startedAt: { gte: start, lt: end } }, orderBy: { startedAt: 'asc' },
      include: { segments: { orderBy: { startAt: 'asc' }, include: { saleLinks: { select: { saleId: true } } } } },
    });
    await logAccess(req, 'view-transcripts', date);
    res.json(chunks.map((c) => ({ ...c, filePath: undefined, hasAudio: !!c.filePath })));
  });

  r.get('/api/admin/audio/chunks/:id/audio', async (req, res) => {
    const chunk = await prisma.audioChunk.findUnique({ where: { id: Number(req.params.id) } });
    if (!chunk) return res.status(404).json({ error: 'Not found' });
    if (!chunk.filePath) return res.status(410).json({ error: 'Audio was deleted (retention period)' });
    try {
      const buf = await readChunkFile(chunk.filePath);
      await logAccess(req, 'play-audio', chunk.id);
      res.setHeader('Content-Type', chunk.mimeType.split(';')[0]);
      res.setHeader('Cache-Control', 'no-store');
      res.send(buf);
    } catch { res.status(410).json({ error: 'Audio file missing on server' }); }
  });

  r.post('/api/admin/audio/chunks/:id/retry', async (req, res) => {
    await prisma.audioChunk.update({ where: { id: Number(req.params.id) }, data: { status: 'uploaded', attempts: 0, error: null } });
    await logAccess(req, 'retry-transcription', req.params.id);
    res.json({ ok: true });
  });

  // Sends every chunk of a day that was skipped as "silent" back for transcription.
  r.post('/api/admin/audio/day/retranscribe-silent', async (req, res) => {
    const date = isDate(req.body?.date) ? req.body.date : null;
    if (!date) return res.status(400).json({ error: 'date (YYYY-MM-DD) required' });
    const { start, end } = dayRange(date);
    const result = await prisma.audioChunk.updateMany({
      where: { startedAt: { gte: start, lt: end }, error: 'silent - not transcribed', filePath: { not: null } },
      data: { status: 'uploaded', attempts: 0, error: null },
    });
    await logAccess(req, 'retranscribe-silent', `${date} (${result.count})`);
    res.json({ ok: true, queued: result.count });
  });

  r.get('/api/admin/audio/sales/:saleId', async (req, res) => {
    const saleId = Number(req.params.saleId);
    const links = await prisma.saleConversationLink.findMany({ where: { saleId }, include: { segment: true } });
    await logAccess(req, 'view-sale-conversation', saleId);
    res.json(links.map((l) => l.segment).sort((a, b) => a.startAt - b.startAt));
  });

  r.get('/api/admin/audio/summary', async (req, res) => {
    const date = isDate(req.query.date) ? req.query.date : localDate(new Date());
    const row = await prisma.dailySummary.findUnique({ where: { date } });
    await logAccess(req, 'view-summary', date);
    res.json(row ? JSON.parse(row.json) : null);
  });

  r.post('/api/admin/audio/summary/generate', async (req, res) => {
    const date = isDate(req.body?.date) ? req.body.date : localDate(new Date());
    try {
      await matchRecent(prisma, 48);
      const summary = await buildSummary(prisma, date, await getSettings(prisma));
      await prisma.dailySummary.upsert({ where: { date }, create: { date, json: JSON.stringify(summary) }, update: { json: JSON.stringify(summary) } });
      await logAccess(req, 'generate-summary', date);
      res.json(summary);
    } catch (e) { res.status(500).json({ error: e.message }); }
  });

  r.get('/api/admin/audio/summary.csv', async (req, res) => {
    const date = isDate(req.query.date) ? req.query.date : localDate(new Date());
    const row = await prisma.dailySummary.findUnique({ where: { date } });
    if (!row) return res.status(404).json({ error: 'No summary for that day yet' });
    await logAccess(req, 'export-summary-csv', date);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="sales-summary-${date}.csv"`);
    res.send('﻿' + summaryToCsv(JSON.parse(row.json)));
  });

  r.get('/api/admin/audio/access-log', async (req, res) => {
    const rows = await prisma.audioAccessLog.findMany({ orderBy: { createdAt: 'desc' }, take: 300 });
    res.json(rows);
  });

  return r;
}
