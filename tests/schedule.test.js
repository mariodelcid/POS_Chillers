import { describe, it, expect } from 'vitest';
import { isWithinSchedule, shouldRecord, defaultSchedule, validateSchedule, localDate } from '../shared/schedule.js';

// Central Time in December is UTC-6.
const ct = (iso) => new Date(iso + '-06:00');

describe('recording schedule', () => {
  const schedule = defaultSchedule(); // 11:00-21:00 every day

  it('records inside the window', () => {
    expect(isWithinSchedule(schedule, ct('2026-12-15T11:00:00'))).toBe(true);
    expect(isWithinSchedule(schedule, ct('2026-12-15T15:30:00'))).toBe(true);
    expect(isWithinSchedule(schedule, ct('2026-12-15T20:59:00'))).toBe(true);
  });

  it('does not record outside the window (end is exclusive)', () => {
    expect(isWithinSchedule(schedule, ct('2026-12-15T10:59:00'))).toBe(false);
    expect(isWithinSchedule(schedule, ct('2026-12-15T21:00:00'))).toBe(false);
    expect(isWithinSchedule(schedule, ct('2026-12-15T23:30:00'))).toBe(false);
  });

  it('uses Central Time, not UTC', () => {
    // 02:00 UTC on Dec 16 = 20:00 CT on Dec 15 -> inside
    expect(isWithinSchedule(schedule, new Date('2026-12-16T02:00:00Z'))).toBe(true);
    // 16:00 UTC = 10:00 CT -> outside
    expect(isWithinSchedule(schedule, new Date('2026-12-15T16:00:00Z'))).toBe(false);
  });

  it('respects per-day settings and disabled days', () => {
    const s = defaultSchedule();
    s.tue = { enabled: false, start: '11:00', end: '21:00' }; // Dec 15 2026 is a Tuesday
    s.sat = { enabled: true, start: '10:00', end: '22:00' };
    expect(isWithinSchedule(s, ct('2026-12-15T15:00:00'))).toBe(false);
    expect(isWithinSchedule(s, ct('2026-12-19T10:30:00'))).toBe(true);
    expect(isWithinSchedule(s, ct('2026-12-19T21:30:00'))).toBe(true);
  });

  it('handles windows that cross midnight', () => {
    const s = defaultSchedule();
    s.fri = { enabled: true, start: '18:00', end: '02:00' }; // Fri Dec 18
    expect(isWithinSchedule(s, ct('2026-12-18T23:00:00'))).toBe(true);
    expect(isWithinSchedule(s, ct('2026-12-19T01:30:00'))).toBe(true); // Sat early morning, Friday's tail
    expect(isWithinSchedule(s, ct('2026-12-19T02:00:00'))).toBe(false);
  });

  it('manual override beats the schedule', () => {
    const night = ct('2026-12-15T23:00:00');
    const noon = ct('2026-12-15T12:00:00');
    expect(shouldRecord({ mode: 'on', schedule }, night)).toBe(true);
    expect(shouldRecord({ mode: 'off', schedule }, noon)).toBe(false);
    expect(shouldRecord({ mode: 'auto', schedule }, noon)).toBe(true);
    expect(shouldRecord({ mode: 'auto', schedule }, night)).toBe(false);
  });

  it('validates admin input', () => {
    expect(validateSchedule(defaultSchedule())).toBeNull();
    const bad = defaultSchedule(); bad.mon.start = '25:99';
    expect(validateSchedule(bad)).toMatch(/mon/);
    const same = defaultSchedule(); same.wed.end = same.wed.start;
    expect(validateSchedule(same)).toMatch(/wed/);
  });

  it('gives the local calendar date', () => {
    expect(localDate(new Date('2026-12-16T03:00:00Z'))).toBe('2026-12-15');
  });
});

import { dayRange, closingTime, localTimeToDate } from '../shared/schedule.js';

describe('business-day helpers', () => {
  it('day range is Central midnight to midnight', () => {
    const { start, end } = dayRange('2026-12-15');
    expect(start.toISOString()).toBe('2026-12-15T06:00:00.000Z');
    expect(end.toISOString()).toBe('2026-12-16T06:00:00.000Z');
  });
  it('handles daylight saving change days (23 and 25 hour days)', () => {
    const spring = dayRange('2027-03-14');
    expect((spring.end - spring.start) / 3600000).toBe(23);
    const fall = dayRange('2027-11-07');
    expect((fall.end - fall.start) / 3600000).toBe(25);
  });
  it('closing time follows the schedule', () => {
    const s = defaultSchedule();
    expect(closingTime(s, '2026-12-15').toISOString()).toBe('2026-12-16T03:00:00.000Z'); // 21:00 CT
    s.tue.enabled = false;
    expect(closingTime(s, '2026-12-15')).toBeNull();
  });
  it('converts local time in summer (CDT, UTC-5)', () => {
    expect(localTimeToDate('2027-07-01', '11:00').toISOString()).toBe('2027-07-01T16:00:00.000Z');
  });
});
