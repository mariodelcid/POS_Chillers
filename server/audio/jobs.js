// Background jobs. They run on timers inside the server process, separate from requests,
// so checkout never waits on them. Every job catches its own errors.
import { readChunkFile, deleteChunkFile } from './storage.js';
import { transcribeBuffer } from './transcribe.js';
import { getSettings } from './settings.js';
import { buildSummary } from './summary.js';
import { matchSegmentsToSales } from '../../shared/matching.js';
import { localDate, closingTime } from '../../shared/schedule.js';

const MAX_ATTEMPTS = 5;

function guard(name, fn) {
  let running = false;
  return async () => {
    if (running) return;
    running = true;
    try { await fn(); } catch (e) { console.error(`[audio:${name}]`, e.message); } finally { running = false; }
  };
}

// 1. Transcribe uploaded chunks, one at a time.
export async function transcribeNext(prisma) {
  const chunk = await prisma.audioChunk.findFirst({
    where: { status: 'uploaded', filePath: { not: null }, attempts: { lt: MAX_ATTEMPTS } },
    orderBy: { startedAt: 'asc' },
  });
  if (!chunk) return false;
  await prisma.audioChunk.update({ where: { id: chunk.id }, data: { status: 'transcribing', attempts: { increment: 1 } } });
  try {
    const buffer = await readChunkFile(chunk.filePath);
    const durationSec = (chunk.endedAt - chunk.startedAt) / 1000;
    const parts = await transcribeBuffer(buffer, chunk.mimeType, durationSec);
    const base = chunk.startedAt.getTime();
    await prisma.$transaction([
      prisma.transcriptSegment.deleteMany({ where: { chunkId: chunk.id } }),
      prisma.transcriptSegment.createMany({
        data: parts.map((p) => ({
          chunkId: chunk.id,
          startAt: new Date(base + Math.min(p.startSec, durationSec) * 1000),
          endAt: new Date(base + Math.min(Math.max(p.endSec, p.startSec), durationSec) * 1000),
          speaker: p.speaker, text: p.text,
        })),
      }),
      prisma.audioChunk.update({ where: { id: chunk.id }, data: { status: 'transcribed', error: null } }),
    ]);
  } catch (e) {
    const giveUp = e.permanent || chunk.attempts + 1 >= MAX_ATTEMPTS;
    await prisma.audioChunk.update({ where: { id: chunk.id }, data: { status: giveUp ? 'failed' : 'uploaded', error: e.message.slice(0, 500) } });
  }
  return true;
}

// 2. Link recent sales to transcript segments.
export async function matchRecent(prisma, hours = 6) {
  const settings = await getSettings(prisma);
  const beforeMs = settings.beforeSeconds * 1000;
  const afterMs = settings.afterSeconds * 1000;
  const since = new Date(Date.now() - hours * 3600 * 1000);
  const sales = await prisma.sale.findMany({ where: { createdAt: { gte: since } }, select: { id: true, createdAt: true } });
  if (!sales.length) return 0;
  const times = sales.map((s) => s.createdAt.getTime());
  const segments = await prisma.transcriptSegment.findMany({
    where: { startAt: { lte: new Date(Math.max(...times) + afterMs) }, endAt: { gte: new Date(Math.min(...times) - beforeMs) } },
    select: { id: true, startAt: true, endAt: true },
  });
  const links = matchSegmentsToSales(
    segments.map((s) => ({ id: s.id, startMs: s.startAt.getTime(), endMs: s.endAt.getTime() })),
    sales.map((s) => ({ id: s.id, createdAtMs: s.createdAt.getTime() })),
    { beforeMs, afterMs },
  );
  if (links.length) await prisma.saleConversationLink.createMany({ data: links, skipDuplicates: true });
  return links.length;
}

// 3. Delete audio older than the retention period. Transcripts are kept.
export async function deleteOldAudio(prisma) {
  const { retentionDays } = await getSettings(prisma);
  const cutoff = new Date(Date.now() - retentionDays * 24 * 3600 * 1000);
  const old = await prisma.audioChunk.findMany({ where: { startedAt: { lt: cutoff }, filePath: { not: null } }, take: 500 });
  for (const c of old) {
    await deleteChunkFile(c.filePath);
    await prisma.audioChunk.update({ where: { id: c.id }, data: { filePath: null, audioDeletedAt: new Date() } });
  }
  return old.length;
}

// 4. Make the daily summary 20 minutes after closing (or later, once transcription has caught up).
export async function summarizeIfClosed(prisma) {
  const settings = await getSettings(prisma);
  const now = new Date();
  for (const back of [0, 1]) {
    const dateStr = localDate(new Date(now.getTime() - back * 24 * 3600 * 1000));
    const close = closingTime(settings.schedule, dateStr);
    if (!close || now < new Date(close.getTime() + 20 * 60 * 1000)) continue;
    const exists = await prisma.dailySummary.findUnique({ where: { date: dateStr } });
    if (exists) continue;
    const pending = await prisma.audioChunk.count({ where: { status: { in: ['uploaded', 'transcribing'] }, startedAt: { lt: close } } });
    const waitedLongEnough = now > new Date(close.getTime() + 2 * 3600 * 1000);
    if (pending > 0 && !waitedLongEnough) continue;
    await matchRecent(prisma, 30);
    const summary = await buildSummary(prisma, dateStr, settings);
    await prisma.dailySummary.upsert({ where: { date: dateStr }, create: { date: dateStr, json: JSON.stringify(summary) }, update: { json: JSON.stringify(summary) } });
    console.log(`[audio] daily summary saved for ${dateStr}`);
  }
}

export function startAudioJobs(prisma) {
  const transcribe = guard('transcribe', async () => { while (await transcribeNext(prisma)) { /* drain queue */ } });
  const match = guard('match', () => matchRecent(prisma));
  const retention = guard('retention', () => deleteOldAudio(prisma));
  const summary = guard('summary', () => summarizeIfClosed(prisma));
  // A chunk stuck in "transcribing" after a restart goes back in the queue.
  prisma.audioChunk.updateMany({ where: { status: 'transcribing' }, data: { status: 'uploaded' } }).catch(() => {});
  setInterval(transcribe, 20 * 1000);
  setInterval(match, 5 * 60 * 1000);
  setInterval(retention, 60 * 60 * 1000);
  setInterval(summary, 5 * 60 * 1000);
  setTimeout(retention, 60 * 1000);
}
