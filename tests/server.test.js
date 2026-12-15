import { describe, it, expect, beforeAll } from 'vitest';
import { parseTranscription } from '../server/audio/transcribe.js';
import { summaryToCsv } from '../server/audio/summary.js';
import { signToken, verifyToken, checkPin } from '../server/audio/auth.js';

describe('OpenAI transcript parsing', () => {
  it('reads speaker segments (diarized_json)', () => {
    const out = parseTranscription({ segments: [
      { start: 1.2, end: 3.4, speaker: 'A', text: ' Hola, ¿cuánto cuesta el elote grande? ' },
      { start: 3.5, end: 4.0, speaker: 'B', text: 'Seven dollars.' },
      { start: 4.1, end: 4.2, speaker: 'A', text: '  ' },
    ] }, 300);
    expect(out).toEqual([
      { startSec: 1.2, endSec: 3.4, speaker: 'A', text: 'Hola, ¿cuánto cuesta el elote grande?' },
      { startSec: 3.5, endSec: 4.0, speaker: 'B', text: 'Seven dollars.' },
    ]);
  });
  it('falls back to one segment when the model has no speaker labels', () => {
    expect(parseTranscription({ text: 'two elotes please' }, 300)).toEqual([{ startSec: 0, endSec: 300, speaker: null, text: 'two elotes please' }]);
    expect(parseTranscription({ text: '' }, 300)).toEqual([]);
  });
});

describe('admin auth', () => {
  beforeAll(() => { process.env.ADMIN_PIN = '4321'; delete process.env.ADMIN_SECRET; });
  it('checks the PIN', () => {
    expect(checkPin('4321')).toBe(true);
    expect(checkPin('1234')).toBe(false);
  });
  it('accepts its own tokens and rejects tampered ones', () => {
    const t = signToken('Mario');
    expect(verifyToken(t).name).toBe('Mario');
    const [p, s] = t.split('.');
    const fake = Buffer.from(JSON.stringify({ name: 'X', exp: Date.now() + 1e9 })).toString('base64url');
    expect(verifyToken(`${fake}.${s}`)).toBeNull();
    expect(verifyToken(signToken('Mario', -1))).toBeNull(); // expired
  });
});

describe('CSV export', () => {
  it('includes totals, sections and segment links, and escapes quotes', () => {
    const csv = summaryToCsv({
      date: '2026-12-15', totals: { sales: 2, totalCents: 1400, cashCents: 700, creditCents: 700 },
      topItems: [{ name: 'Elote Grande', quantity: 2, revenueCents: 1400 }],
      customerRequests: [{ text: 'Asked for "flamin hot" elote', segmentIds: [5, 6] }],
      questions: [], pricesQuoted: [], complaints: [], notes: [],
      missedSales: [{ start: '2026-12-15T20:00:00Z', end: '2026-12-15T20:02:00Z', preview: 'just looking', segmentIds: [9] }],
      sales: [{ id: 12, at: '2026-12-15T19:00:00Z', items: '2× Elote Grande', totalCents: 1400, segmentIds: [5] }],
    });
    expect(csv).toContain('"Top item","","Elote Grande × 2","14.00",""');
    expect(csv).toContain('"Asked for ""flamin hot"" elote"');
    expect(csv).toContain('"Possible missed sale"');
    expect(csv).toContain('"Sale #12"');
  });
});
