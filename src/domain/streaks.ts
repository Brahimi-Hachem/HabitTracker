// Streak rules (v1.2: daily, weekdays, every N days, X/week, X/month, quit). Pure, no DB, no UI.
// Spec section 4: open today does not break; skip/freeze neutral; best = max ever.
import { addDays, type WeekStart } from './daybound';
import { isDue, isPeriodSchedule, periodBounds, type ScheduleLike } from './schedule';

export interface HabitLike extends ScheduleLike {
  /** Missing means 'build' (v1 habits). */
  kind?: 'build' | 'quit';
  type: 'check' | 'count' | 'timer';
  target: number | null;
}

export interface CheckLike {
  status: 'done' | 'skip' | 'freeze' | 'slip';
  value: number | null;
  deleted_at: string | null;
}

export interface StreakResult {
  current: number;
  best: number;
}

export type DayOutcome = 'done' | 'miss' | 'excused';

/**
 * A row counts as done when it is active, status 'done', and reaches the habit's rule.
 * Count and timer habits with a target: value >= target. Timer without target: status only.
 */
export function isDoneCheckIn(h: Pick<HabitLike, 'type' | 'target'>, c: CheckLike | undefined): boolean {
  if (!c || c.deleted_at || c.status !== 'done') return false;
  if ((h.type === 'count' || h.type === 'timer') && h.target !== null) return (c.value ?? 0) >= h.target;
  return h.type !== 'count';
}

export function isExcused(c: CheckLike | undefined): boolean {
  return !!c && !c.deleted_at && (c.status === 'skip' || c.status === 'freeze');
}

/** Quit habits: an active slip makes the day unclean. */
export function isSlip(c: CheckLike | undefined): boolean {
  return !!c && !c.deleted_at && c.status === 'slip';
}

/** Outcome of one due day for build and quit habits (period habits use periodTallies). */
export function dayOutcome(h: HabitLike, c: CheckLike | undefined): DayOutcome {
  if (h.kind === 'quit') {
    if (isSlip(c)) return 'miss';
    return isExcused(c) ? 'excused' : 'done';
  }
  if (isDoneCheckIn(h, c)) return 'done';
  return isExcused(c) ? 'excused' : 'miss';
}

export interface PeriodTally {
  key: string;
  start: string;
  end: string;
  /** X minus excused days in the period (never below 0). Skip/freeze lowers the target. */
  target: number;
  done: number;
}

/**
 * Per X/week or X/month period touched by [from, to], clipped to start_date.
 * target = max(0, X - excused days). A period with target 0 is fully excused.
 */
export function periodTallies(
  h: HabitLike,
  checks: ReadonlyMap<string, CheckLike>,
  from: string,
  to: string,
  weekStart: WeekStart,
): PeriodTally[] {
  const x = h.schedule_n ?? 0;
  const acc = new Map<string, PeriodTally & { excused: number }>();
  const first = from < h.start_date ? h.start_date : from;
  for (let d = first; d <= to; d = addDays(d, 1)) {
    const b = periodBounds(d, h.schedule_type, weekStart);
    let t = acc.get(b.key);
    if (!t) acc.set(b.key, (t = { ...b, target: x, done: 0, excused: 0 }));
    const c = checks.get(d);
    if (isDoneCheckIn(h, c)) t.done += 1;
    else if (isExcused(c)) t.excused += 1;
  }
  return [...acc.values()].map(({ excused, ...t }) => ({ ...t, target: Math.max(0, x - excused) }));
}

/**
 * Walks due days from start_date to `asOf` (inclusive).
 * `asOf` is today for live habits, or the archive day for archived ones.
 */
export function computeStreaks(
  h: HabitLike,
  checkins: ReadonlyMap<string, CheckLike>,
  asOf: string,
  today: string,
  weekStart: WeekStart = 'sat',
): StreakResult {
  if (h.kind === 'quit') return quitStreak(h, checkins, asOf);
  if (isPeriodSchedule(h.schedule_type)) return periodStreak(h, checkins, asOf, today, weekStart);
  return dayStreak(h, checkins, asOf, today);
}

function dayStreak(h: HabitLike, checkins: ReadonlyMap<string, CheckLike>, asOf: string, today: string): StreakResult {
  let run = 0;
  let best = 0;
  for (let d = h.start_date; d <= asOf; d = addDays(d, 1)) {
    if (!isDue(h, d)) continue;
    const o = dayOutcome(h, checkins.get(d));
    if (o === 'done') run += 1;
    else if (o === 'miss' && d !== today) run = 0; // open today neither adds nor breaks
    if (run > best) best = run;
  }
  return { current: run, best };
}

/** Consecutive periods meeting X. Current, unfinished period never breaks the streak. */
function periodStreak(h: HabitLike, checkins: ReadonlyMap<string, CheckLike>, asOf: string, today: string, weekStart: WeekStart): StreakResult {
  if (!h.schedule_n || h.schedule_n <= 0) return { current: 0, best: 0 };
  let run = 0;
  let best = 0;
  for (const p of periodTallies(h, checkins, h.start_date, asOf, weekStart)) {
    if (p.target === 0) continue; // fully excused: neutral
    if (p.done >= p.target) run += 1;
    else if (p.end < today && p.end <= asOf) run = 0; // closed period not met
    if (run > best) best = run;
  }
  return { current: run, best };
}

/** Quit: consecutive due days without a slip. A slip resets current to 0. */
function quitStreak(h: HabitLike, checkins: ReadonlyMap<string, CheckLike>, asOf: string): StreakResult {
  let run = 0;
  let best = 0;
  for (let d = h.start_date; d <= asOf; d = addDays(d, 1)) {
    if (!isDue(h, d)) continue;
    const c = checkins.get(d);
    if (isSlip(c)) run = 0;
    else if (!isExcused(c)) run += 1;
    if (run > best) best = run;
  }
  return { current: run, best };
}
