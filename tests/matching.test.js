import { describe, it, expect } from 'vitest';
import { matchSegmentsToSales, findMissedSales, groupConversations } from '../shared/matching.js';

const MIN = 60 * 1000;
const T0 = Date.parse('2026-12-15T18:00:00Z');
const seg = (id, startMin, endMin) => ({ id, startMs: T0 + startMin * MIN, endMs: T0 + endMin * MIN });
const sale = (id, atMin) => ({ id, createdAtMs: T0 + atMin * MIN });

describe('sale matching', () => {
  it('links segments from 3 minutes before to 1 minute after a sale', () => {
    const segments = [
      seg(1, 0, 0.5),   // 10 min before sale -> no
      seg(2, 7, 7.5),   // 3 min before -> yes
      seg(3, 9, 9.8),   // just before -> yes
      seg(4, 10.5, 11), // after, inside 1 min -> yes
      seg(5, 11.5, 12), // 1.5 min after -> no
    ];
    const links = matchSegmentsToSales(segments, [sale('A', 10)]);
    expect(links.map((l) => l.segmentId)).toEqual([2, 3, 4]);
  });

  it('includes a segment that overlaps the window edge', () => {
    const links = matchSegmentsToSales([seg(1, 6, 7.2)], [sale('A', 10)]);
    expect(links).toEqual([{ saleId: 'A', segmentId: 1 }]);
  });

  it('a segment can belong to two close sales', () => {
    const links = matchSegmentsToSales([seg(1, 9, 9.5)], [sale('A', 10), sale('B', 11)]);
    expect(links).toHaveLength(2);
  });

  it('window size is configurable', () => {
    const links = matchSegmentsToSales([seg(1, 4, 4.5)], [sale('A', 10)], { beforeMs: 6 * MIN, afterMs: 0 });
    expect(links).toHaveLength(1);
  });

  it('groups segments into conversations split by silence', () => {
    const convs = groupConversations([seg(1, 0, 1), seg(2, 1.5, 2), seg(3, 10, 11)]);
    expect(convs.map((c) => c.segments.length)).toEqual([2, 1]);
  });

  it('flags a conversation with no sale after it as a possible missed sale', () => {
    const segments = [seg(1, 0, 1), seg(2, 1.2, 2), /* gap */ seg(3, 20, 21), seg(4, 21.2, 22)];
    const missed = findMissedSales(segments, [sale('A', 23)]);
    expect(missed).toHaveLength(1);
    expect(missed[0].segments.map((s) => s.id)).toEqual([1, 2]);
  });

  it('does not flag one-line remarks', () => {
    expect(findMissedSales([seg(1, 0, 0.2)], [])).toHaveLength(0);
  });
});
