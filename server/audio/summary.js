// Daily summary: sales totals and top items come straight from the database;
// customer requests, questions, prices quoted and complaints are pulled from the
// transcripts by an OpenAI model (OPENAI_SUMMARY_MODEL); missed sales come from timing.
import { dayRange, DEFAULT_TZ } from '../../shared/schedule.js';
import { findMissedSales } from '../../shared/matching.js';

const CHAT_URL = 'https://api.openai.com/v1/chat/completions';
const BATCH_CHARS = 60000;

export function summaryModel() {
  return process.env.OPENAI_SUMMARY_MODEL || 'gpt-5-mini';
}

const timeCT = (d) => new Date(d).toLocaleTimeString('en-US', { timeZone: DEFAULT_TZ, hour: '2-digit', minute: '2-digit' });

async function extractWithAI(segments) {
  const key = process.env.OPENAI_API_KEY;
  const empty = { customerRequests: [], questions: [], pricesQuoted: [], complaints: [], notes: [] };
  if (!key || segments.length === 0) return { ...empty, error: key ? null : 'OPENAI_API_KEY is not set' };

  const lines = segments.map((s) => `[${s.id}] ${timeCT(s.startAt)} ${s.speaker ? s.speaker + ': ' : ''}${s.text}`);
  const batches = [];
  let cur = '';
  for (const l of lines) {
    if (cur.length + l.length > BATCH_CHARS && cur) { batches.push(cur); cur = ''; }
    cur += l + '\n';
  }
  if (cur) batches.push(cur);

  const out = { ...empty, error: null };
  for (const batch of batches) {
    const res = await fetch(CHAT_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: summaryModel(),
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content:
            'You read transcripts recorded at a Mexican street-food kiosk (elotes, crepas, drinks, snacks). ' +
            'Conversations are in English and Spanish. Each line starts with [segment id], the time, and the speaker. ' +
            'Return JSON with arrays customerRequests, questions, pricesQuoted, complaints, notes. ' +
            'Each item is {"text": short English summary, "segmentIds": [ids it came from]}. ' +
            'customerRequests: items or things customers asked for, including things not on the menu. ' +
            'questions: what customers asked. pricesQuoted: prices said out loud, with the item. ' +
            'complaints: anything a customer was unhappy about. notes: anything else the owner should know. ' +
            'Only use what is in the transcript. Do not include personal details such as phone numbers or names.' },
          { role: 'user', content: batch },
        ],
      }),
    });
    const body = await res.text();
    if (!res.ok) { out.error = `OpenAI ${res.status}: ${body.slice(0, 200)}`; break; }
    try {
      const parsed = JSON.parse(JSON.parse(body).choices[0].message.content);
      for (const k of Object.keys(empty)) if (Array.isArray(parsed[k])) out[k].push(...parsed[k]);
    } catch (e) { out.error = 'Could not read AI response'; }
  }
  return out;
}

export async function buildSummary(prisma, dateStr, settings) {
  const { start, end } = dayRange(dateStr);
  const [sales, segments, chunks] = await Promise.all([
    prisma.sale.findMany({
      where: { createdAt: { gte: start, lt: end } },
      include: { items: { include: { item: true } }, conversationLinks: true },
      orderBy: { createdAt: 'asc' },
    }),
    prisma.transcriptSegment.findMany({ where: { startAt: { gte: start, lt: end } }, orderBy: { startAt: 'asc' } }),
    prisma.audioChunk.findMany({ where: { startedAt: { gte: start, lt: end } }, select: { status: true } }),
  ]);

  const totals = { sales: sales.length, totalCents: 0, cashCents: 0, creditCents: 0 };
  const items = new Map();
  for (const s of sales) {
    totals.totalCents += s.totalCents;
    if (s.paymentMethod === 'cash') totals.cashCents += s.totalCents; else totals.creditCents += s.totalCents;
    for (const si of s.items) {
      const cur = items.get(si.item.name) || { name: si.item.name, quantity: 0, revenueCents: 0 };
      cur.quantity += si.quantity; cur.revenueCents += si.lineTotalCents;
      items.set(si.item.name, cur);
    }
  }
  const topItems = [...items.values()].sort((a, b) => b.quantity - a.quantity).slice(0, 10);

  const segs = segments.map((s) => ({ id: s.id, chunkId: s.chunkId, startMs: s.startAt.getTime(), endMs: s.endAt.getTime(), text: s.text, speaker: s.speaker }));
  const missed = findMissedSales(segs, sales.map((s) => ({ id: s.id, createdAtMs: s.createdAt.getTime() })), {
    afterMs: (settings?.afterSeconds ?? 60) * 1000 + 2 * 60 * 1000,
  }).map((c) => ({
    start: new Date(c.startMs).toISOString(),
    end: new Date(c.endMs).toISOString(),
    segmentIds: c.segments.map((s) => s.id),
    preview: c.segments.map((s) => s.text).join(' ').slice(0, 240),
  }));

  const ai = await extractWithAI(segments);

  const chunkStatus = chunks.reduce((m, c) => { m[c.status] = (m[c.status] || 0) + 1; return m; }, {});

  return {
    date: dateStr,
    generatedAt: new Date().toISOString(),
    totals,
    topItems,
    salesWithConversation: sales.filter((s) => s.conversationLinks.length > 0).length,
    sales: sales.map((s) => ({
      id: s.id, at: s.createdAt.toISOString(), totalCents: s.totalCents, paymentMethod: s.paymentMethod,
      items: s.items.map((i) => `${i.quantity}× ${i.item.name}`).join(', '),
      segmentIds: s.conversationLinks.map((l) => l.segmentId),
    })),
    missedSales: missed,
    ...ai,
    aiError: ai.error,
    recordingStatus: chunkStatus,
    model: summaryModel(),
  };
}

const csvCell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;

export function summaryToCsv(summary) {
  const rows = [['Section', 'Time', 'Text', 'Amount', 'Segment IDs']];
  const t = summary.totals;
  rows.push(['Totals', summary.date, `${t.sales} sales (cash ${(t.cashCents / 100).toFixed(2)}, credit ${(t.creditCents / 100).toFixed(2)})`, (t.totalCents / 100).toFixed(2), '']);
  for (const i of summary.topItems) rows.push(['Top item', '', i.name + ' × ' + i.quantity, (i.revenueCents / 100).toFixed(2), '']);
  const sections = [['Customer request', 'customerRequests'], ['Question', 'questions'], ['Price quoted', 'pricesQuoted'], ['Complaint', 'complaints'], ['Note', 'notes']];
  for (const [label, key] of sections) for (const x of summary[key] || []) rows.push([label, '', x.text, '', (x.segmentIds || []).join(' ')]);
  for (const m of summary.missedSales) rows.push(['Possible missed sale', timeCT(m.start), m.preview, '', m.segmentIds.join(' ')]);
  for (const s of summary.sales) rows.push(['Sale #' + s.id, timeCT(s.at), s.items, (s.totalCents / 100).toFixed(2), s.segmentIds.join(' ')]);
  return rows.map((r) => r.map(csvCell).join(',')).join('\n');
}
