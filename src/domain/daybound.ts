// Logical-day and calendar arithmetic. Pure, no DB, no UI.
// Dates are 'YYYY-MM-DD' strings. Arithmetic is done in UTC on calendar parts,
// so DST changes never shift a day (never add 24 h).

/** Week start. App default is Saturday (CEO, 2026-12-10). */
export type WeekStart = 'sat' | 'sun' | 'mon';

const WEEK_START_DOW: Record<WeekStart, number> = { sun: 0, mon: 1, sat: 6 };

const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isValidDay(day: string): boolean {
  const m = DAY_RE.exec(day);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

function format(y: number, mo: number, d: number): string {
  return `${String(y).padStart(4, '0')}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** Local calendar date of a Date object (ignores the day-start hour). */
export function localDateOf(now: Date): string {
  return format(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

/** Logical day: local date of (now - dayStartHour). Default 0 = local midnight. */
export function logicalDay(now: Date, dayStartHour: number): string {
  const base = localDateOf(now);
  return now.getHours() < dayStartHour ? addDays(base, -1) : base;
}

export function addDays(day: string, n: number): string {
  const m = DAY_RE.exec(day);
  if (!m) throw new Error(`Invalid day: ${day}`);
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + n));
  return format(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

/** b - a in whole days. */
export function diffDays(a: string, b: string): number {
  const ta = Date.parse(`${a}T00:00:00Z`);
  const tb = Date.parse(`${b}T00:00:00Z`);
  return Math.round((tb - ta) / 86_400_000);
}

/** 0 = Sunday .. 6 = Saturday. */
export function dayOfWeek(day: string): number {
  return new Date(`${day}T00:00:00Z`).getUTCDay();
}

export function weekStartOf(day: string, weekStart: WeekStart): string {
  const dow = dayOfWeek(day);
  const offset = (dow - WEEK_START_DOW[weekStart] + 7) % 7;
  return addDays(day, -offset);
}

export function monthStartOf(day: string): string {
  return `${day.slice(0, 8)}01`;
}

/** Last calendar day of the month that contains `day`. */
export function monthEndOf(day: string): string {
  const y = Number(day.slice(0, 4));
  const m = Number(day.slice(5, 7));
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return format(y, m, last);
}

/** Shifts a day by whole calendar months, clamped to the 1st (for month trends). */
export function addMonthsStart(day: string, n: number): string {
  const y = Number(day.slice(0, 4));
  const m = Number(day.slice(5, 7)) - 1 + n;
  const dt = new Date(Date.UTC(y, m, 1));
  return format(dt.getUTCFullYear(), dt.getUTCMonth() + 1, 1);
}
