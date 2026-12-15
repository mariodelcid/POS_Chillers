// Links transcript segments to sales by time, and finds conversations with no sale.
// All times are milliseconds since epoch (server clock).

export const DEFAULT_WINDOW = { beforeMs: 3 * 60 * 1000, afterMs: 60 * 1000 };

// segments: [{ id, startMs, endMs }], sales: [{ id, createdAtMs }]
// A segment belongs to a sale when it overlaps [sale - before, sale + after].
// Returns [{ saleId, segmentId }].
export function matchSegmentsToSales(segments, sales, { beforeMs, afterMs } = DEFAULT_WINDOW) {
  const links = [];
  const sortedSeg = [...segments].sort((a, b) => a.startMs - b.startMs);
  for (const sale of sales) {
    const from = sale.createdAtMs - beforeMs;
    const to = sale.createdAtMs + afterMs;
    for (const seg of sortedSeg) {
      if (seg.startMs > to) break;
      if (seg.endMs >= from && seg.startMs <= to) links.push({ saleId: sale.id, segmentId: seg.id });
    }
  }
  return links;
}

// Groups segments into conversations: a silence longer than gapMs starts a new one.
export function groupConversations(segments, gapMs = 60 * 1000) {
  const sorted = [...segments].sort((a, b) => a.startMs - b.startMs);
  const convs = [];
  for (const seg of sorted) {
    const last = convs[convs.length - 1];
    if (last && seg.startMs - last.endMs <= gapMs) {
      last.segments.push(seg);
      last.endMs = Math.max(last.endMs, seg.endMs);
    } else {
      convs.push({ startMs: seg.startMs, endMs: seg.endMs, segments: [seg] });
    }
  }
  return convs;
}

// A conversation is a possible missed sale when no sale happened during it
// or within `afterMs` after it ended. Very short conversations (minSegments) are ignored.
export function findMissedSales(segments, sales, { gapMs = 60 * 1000, afterMs = 3 * 60 * 1000, minSegments = 2 } = {}) {
  const saleTimes = sales.map((s) => s.createdAtMs).sort((a, b) => a - b);
  return groupConversations(segments, gapMs)
    .filter((c) => c.segments.length >= minSegments)
    .filter((c) => !saleTimes.some((t) => t >= c.startMs && t <= c.endMs + afterMs));
}
