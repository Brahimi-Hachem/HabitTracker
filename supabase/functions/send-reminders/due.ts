// Pure reminder logic for planner events: which reminders are due now, in the event's own timezone.
// No I/O, no imports, so it runs in Deno (Edge Function) and in the Node unit tests.

/** A reminder counts as due if it fired up to this long ago (cron jitter) or fires within the next minute. */
export const LOOKBACK_MS = 5 * 60_000;
export const LOOKAHEAD_MS = 60_000;
const DAY_MS = 86_400_000;

export interface PlannerRow {
  id: string;
  user_id: string;
  title: string;
  start_at: string;
  end_at: string | null;
  timezone: string;
  all_day: boolean;
  recurrence: 'none' | 'daily' | 'weekly' | 'monthly';
  reminder_minutes_before: number[];
  deleted_at: string | null;
}

export interface DueReminder {
  user_id: string;
  kind: 'planner' | 'habit';
  event_id: string;
  title: string;
  timezone: string;
  /** ISO start of the occurrence this reminder belongs to. */
  occurrence_at: string;
  /** ISO instant the reminder fires. Part of the dedupe key with event_id. */
  fire_at: string;
  /** `${event_id}|${fire_at}`: stable across runs, used in notification_log. */
  key: string;
}

interface Wall { y: number; mo: number; d: number; h: number; mi: number; s: number }

const formatters = new Map<string, Intl.DateTimeFormat>();
function formatter(tz: string): Intl.DateTimeFormat {
  let f = formatters.get(tz);
  if (!f) {
    const opts: Intl.DateTimeFormatOptions = {
      hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric',
      hour: 'numeric', minute: 'numeric', second: 'numeric',
    };
    // A client-writable bad timezone must not crash the whole run for every user: fall back to UTC.
    try { f = new Intl.DateTimeFormat('en-US', { ...opts, timeZone: tz }); }
    catch { f = new Intl.DateTimeFormat('en-US', { ...opts, timeZone: 'UTC' }); }
    formatters.set(tz, f);
  }
  return f;
}

/** Wall-clock components of an instant in an IANA timezone. */
export function wallParts(ms: number, tz: string): Wall {
  const get = (type: string) => Number(formatter(tz).formatToParts(ms).find((p) => p.type === type)?.value);
  return { y: get('year'), mo: get('month'), d: get('day'), h: get('hour'), mi: get('minute'), s: get('second') };
}

function offsetMs(ms: number, tz: string): number {
  const w = wallParts(ms, tz);
  return Date.UTC(w.y, w.mo - 1, w.d, w.h, w.mi, w.s) - Math.floor(ms / 1000) * 1000;
}

/** UTC instant of a wall-clock time in a timezone (DST-aware, two passes). */
export function zonedToUtcMs(y: number, mo: number, d: number, h: number, mi: number, tz: string): number {
  const guess = Date.UTC(y, mo - 1, d, h, mi, 0);
  const off1 = offsetMs(guess, tz);
  let t = guess - off1;
  const off2 = offsetMs(t, tz);
  if (off2 !== off1) t = guess - off2;
  return t;
}

const dayNum = (y: number, mo: number, d: number): number => Math.floor(Date.UTC(y, mo - 1, d) / DAY_MS);
function fromDayNum(n: number): { y: number; mo: number; d: number } {
  const dt = new Date(n * DAY_MS);
  return { y: dt.getUTCFullYear(), mo: dt.getUTCMonth() + 1, d: dt.getUTCDate() };
}
const daysInMonth = (y: number, mo: number): number => new Date(Date.UTC(y, mo, 0)).getUTCDate();

/** Occurrence start instants near `nowMs` for one event (recurrence in the event's timezone, wall time kept). */
export function occurrenceStarts(ev: PlannerRow, nowMs: number): number[] {
  const startMs = Date.parse(ev.start_at);
  if (ev.recurrence === 'none') return [startMs];
  const tz = ev.timezone;
  const s = wallParts(startMs, tz);
  const n = wallParts(nowMs, tz);
  const out: number[] = [];
  const PAD = 2;
  if (ev.recurrence === 'daily' || ev.recurrence === 'weekly') {
    const step = ev.recurrence === 'daily' ? 1 : 7;
    const k0 = Math.floor((dayNum(n.y, n.mo, n.d) - dayNum(s.y, s.mo, s.d)) / step);
    for (let k = Math.max(0, k0 - PAD); k <= k0 + PAD; k++) {
      const day = fromDayNum(dayNum(s.y, s.mo, s.d) + k * step);
      out.push(zonedToUtcMs(day.y, day.mo, day.d, s.h, s.mi, tz));
    }
  } else {
    // monthly: same day of month; months without that day (e.g. 31st in February) are skipped.
    const mStart = s.y * 12 + s.mo - 1;
    const k0 = n.y * 12 + n.mo - 1 - mStart;
    for (let k = Math.max(0, k0 - PAD); k <= k0 + PAD; k++) {
      const idx = mStart + k;
      const y = Math.floor(idx / 12);
      const mo = (idx % 12) + 1;
      if (s.d > daysInMonth(y, mo)) continue;
      out.push(zonedToUtcMs(y, mo, s.d, s.h, s.mi, tz));
    }
  }
  return out;
}

/** Reminders whose fire time falls in [now - LOOKBACK, now + LOOKAHEAD]. Deleted events never fire. */
export function dueReminders(events: PlannerRow[], nowMs: number): DueReminder[] {
  const out: DueReminder[] = [];
  const seen = new Set<string>();
  for (const ev of events) {
    if (ev.deleted_at || !ev.reminder_minutes_before?.length) continue;
    for (const occ of occurrenceStarts(ev, nowMs)) {
      for (const m of ev.reminder_minutes_before) {
        const fire = occ - m * 60_000;
        if (fire < nowMs - LOOKBACK_MS || fire > nowMs + LOOKAHEAD_MS) continue;
        const fireIso = new Date(fire).toISOString();
        const key = `${ev.id}|${fireIso}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({
          user_id: ev.user_id, kind: 'planner', event_id: ev.id, title: ev.title, timezone: ev.timezone,
          occurrence_at: new Date(occ).toISOString(), fire_at: fireIso, key,
        });
      }
    }
  }
  return out;
}

/** Push text. Times are shown in the event's timezone, so the phone shows the time the user chose. */
export function reminderMessage(r: DueReminder): { title: string; body: string; tag: string; url: string } {
  const w = wallParts(Date.parse(r.occurrence_at), r.timezone);
  const hh = String(w.h).padStart(2, '0');
  const mm = String(w.mi).padStart(2, '0');
  const body = r.kind === 'habit' ? `Habit reminder at ${hh}:${mm}` : `Starts at ${hh}:${mm}`;
  return { title: r.title, body, tag: r.key, url: './' };
}

// ---- habit reminders ----------------------------------------------------------

export interface HabitRow {
  id: string;
  user_id: string;
  name: string;
  schedule_type: string;
  schedule_days: number[] | null;
  schedule_n: number | null;
  start_date: string; // YYYY-MM-DD
  reminder_time: string | null; // HH:MM, user's local time
  archived_at: string | null;
  deleted_at: string | null;
}

export interface CheckRow {
  habit_id: string;
  date: string; // YYYY-MM-DD (logical day)
  status: string;
  deleted_at: string | null;
}

export interface UserPrefs {
  user_id: string;
  timezone: string | null; // IANA; null = UTC
  day_start_hour: number;
}

const dayStr = (y: number, mo: number, d: number): string =>
  `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

/** Logical day (YYYY-MM-DD) of an instant: the wall clock shifted back by day_start_hour, as in the app. */
export function logicalDayOf(ms: number, tz: string, dayStartHour: number): string {
  const w = wallParts(ms - dayStartHour * 3600_000, tz);
  return dayStr(w.y, w.mo, w.d);
}

/** Habit scheduled on this logical day. Mirrors src/domain/schedule.ts for the types we remind on. */
export function scheduledOn(h: HabitRow, day: string): boolean {
  if (day < h.start_date) return false;
  const dow = new Date(`${day}T00:00:00Z`).getUTCDay();
  switch (h.schedule_type) {
    case 'daily':
      return true;
    case 'weekdays':
      return (h.schedule_days ?? []).includes(dow);
    case 'every_n_days': {
      const n = h.schedule_n ?? 0;
      const diff = Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${h.start_date}T00:00:00Z`)) / DAY_MS);
      return n > 0 && diff % n === 0;
    }
    default:
      return false; // per_week / per_month: no fixed day, so no reminder (would nag every day)
  }
}

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

/**
 * Habit reminders due now. Calendar days -1..+1 around now are tried, so the user's local reminder time is found
 * in any timezone. Skipped when: habit archived/deleted, not scheduled that logical day, or already done/skipped/frozen.
 */
export function dueHabitReminders(habits: HabitRow[], checks: CheckRow[], prefs: UserPrefs[], nowMs: number): DueReminder[] {
  const prefOf = new Map(prefs.map((p) => [p.user_id, p]));
  const handled = new Set(checks.filter((c) => !c.deleted_at && ['done', 'skip', 'freeze'].includes(c.status))
    .map((c) => `${c.habit_id}|${c.date}`));
  const out: DueReminder[] = [];
  const seen = new Set<string>();
  for (const h of habits) {
    if (h.deleted_at || h.archived_at || !h.reminder_time) continue;
    const m = TIME_RE.exec(h.reminder_time);
    if (!m) continue;
    const pref = prefOf.get(h.user_id);
    const tz = pref?.timezone || 'UTC';
    const dayStart = pref?.day_start_hour ?? 0;
    const now = wallParts(nowMs, tz);
    const today = dayNum(now.y, now.mo, now.d);
    for (let dd = -1; dd <= 1; dd++) {
      const cal = fromDayNum(today + dd);
      const fire = zonedToUtcMs(cal.y, cal.mo, cal.d, Number(m[1]), Number(m[2]), tz);
      if (fire < nowMs - LOOKBACK_MS || fire > nowMs + LOOKAHEAD_MS) continue;
      const logical = logicalDayOf(fire, tz, dayStart);
      if (!scheduledOn(h, logical) || handled.has(`${h.id}|${logical}`)) continue;
      const fireIso = new Date(fire).toISOString();
      const key = `${h.id}|${fireIso}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        user_id: h.user_id, kind: 'habit', event_id: h.id, title: h.name, timezone: tz,
        occurrence_at: fireIso, fire_at: fireIso, key,
      });
    }
  }
  return out;
}
