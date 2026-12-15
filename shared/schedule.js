// Recording schedule helpers, shared by the browser recorder and the server.
// A schedule is one entry per weekday (Central Time by default):
//   { sun: { enabled: true, start: '11:00', end: '21:00' }, mon: {...}, ... }

export const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
export const DEFAULT_TZ = 'America/Chicago';

export function defaultSchedule() {
  const s = {};
  for (const d of DAYS) s[d] = { enabled: true, start: '11:00', end: '21:00' };
  return s;
}

function toMinutes(hhmm) {
  if (typeof hhmm !== 'string' || !/^\d{1,2}:\d{2}$/.test(hhmm)) return null;
  const [h, m] = hhmm.split(':').map(Number);
  if (h > 24 || m > 59) return null;
  return h * 60 + m;
}

// Weekday key and minutes-since-midnight for `date` in time zone `tz`.
export function localParts(date, tz = DEFAULT_TZ) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(date);
  const get = (t) => parts.find((p) => p.type === t)?.value;
  const day = get('weekday').slice(0, 3).toLowerCase();
  const minutes = Number(get('hour')) * 60 + Number(get('minute'));
  return { day, minutes };
}

// Local calendar date YYYY-MM-DD in `tz`.
export function localDate(date, tz = DEFAULT_TZ) {
  return new Date(date).toLocaleDateString('en-CA', { timeZone: tz });
}

// True when `date` falls inside that weekday's window. End is exclusive.
// A window whose end is earlier than its start runs past midnight (e.g. 18:00-02:00).
export function isWithinSchedule(schedule, date = new Date(), tz = DEFAULT_TZ) {
  if (!schedule) return false;
  const { day, minutes } = localParts(date, tz);
  const inWindow = (cfg, mins, part) => {
    if (!cfg || !cfg.enabled) return false;
    const start = toMinutes(cfg.start);
    const end = toMinutes(cfg.end);
    if (start === null || end === null || start === end) return false;
    if (end > start) return part === 'same' && mins >= start && mins < end;
    // overnight window
    if (part === 'same') return mins >= start;
    return mins < end; // early-morning tail of yesterday's window
  };
  if (inWindow(schedule[day], minutes, 'same')) return true;
  const yesterday = DAYS[(DAYS.indexOf(day) + 6) % 7];
  return inWindow(schedule[yesterday], minutes, 'tail');
}

// Final decision for the recorder. mode: 'auto' follows the schedule, 'on' / 'off' are the admin's manual override.
export function shouldRecord({ mode = 'auto', schedule }, date = new Date(), tz = DEFAULT_TZ) {
  if (mode === 'on') return true;
  if (mode === 'off') return false;
  return isWithinSchedule(schedule, date, tz);
}

// Validate a schedule from the admin form. Returns an error string or null.
export function validateSchedule(schedule) {
  if (!schedule || typeof schedule !== 'object') return 'Schedule missing';
  for (const d of DAYS) {
    const cfg = schedule[d];
    if (!cfg) return `Missing ${d}`;
    if (!cfg.enabled) continue;
    if (toMinutes(cfg.start) === null || toMinutes(cfg.end) === null) return `Invalid time on ${d}`;
    if (cfg.start === cfg.end) return `Start and end are the same on ${d}`;
  }
  return null;
}

// Offset (ms) between local wall-clock time in `tz` and UTC at instant `date`.
function tzOffsetMs(date, tz) {
  const p = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(date);
  const g = (t) => Number(p.find((x) => x.type === t).value);
  return Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute'), g('second')) - Math.floor(date.getTime() / 1000) * 1000;
}

// The UTC instant of local wall-clock `YYYY-MM-DD` + `HH:MM` in `tz`.
export function localTimeToDate(dateStr, hhmm = '00:00', tz = DEFAULT_TZ) {
  const guess = new Date(`${dateStr}T${hhmm.padStart(5, '0')}:00Z`);
  const first = new Date(guess.getTime() - tzOffsetMs(guess, tz));
  return new Date(guess.getTime() - tzOffsetMs(first, tz));
}

// Start (inclusive) and end (exclusive) of a local calendar day.
export function dayRange(dateStr, tz = DEFAULT_TZ) {
  const start = localTimeToDate(dateStr, '00:00', tz);
  const next = new Date(start.getTime() + 36 * 3600 * 1000);
  const end = localTimeToDate(localDate(next, tz), '00:00', tz);
  return { start, end };
}

// When recording ends for business day `dateStr` (null if the day is off).
export function closingTime(schedule, dateStr, tz = DEFAULT_TZ) {
  const day = localParts(localTimeToDate(dateStr, '12:00', tz), tz).day;
  const cfg = schedule?.[day];
  if (!cfg || !cfg.enabled) return null;
  const close = localTimeToDate(dateStr, cfg.end, tz);
  if (toMinutes(cfg.end) <= toMinutes(cfg.start)) return new Date(close.getTime() + 24 * 3600 * 1000);
  return close;
}
