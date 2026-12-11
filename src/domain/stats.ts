// Completion, trends, heatmap and weekday stats (v1.2). Pure, no DB, no UI.
import { addDays, addMonthsStart, dayOfWeek, monthEndOf, monthStartOf, weekStartOf, type WeekStart } from './daybound';
import { dueDaysBetween, isDue, isPeriodSchedule } from './schedule';
import { dayOutcome, isDoneCheckIn, isExcused, isSlip, periodTallies, type CheckLike, type HabitLike } from './streaks';

export interface Completion {
  done: number;
  due: number;
  pct: number | null;
}

export type Checks = ReadonlyMap<string, CheckLike>;
export type ChecksByHabit = ReadonlyMap<string, Checks>;
export type IdHabit = HabitLike & { id: string };

const toCompletion = (done: number, due: number): Completion => ({
  done,
  due,
  pct: due ? Math.round((done / due) * 100) : null,
});

/**
 * Completion over [from, to]. Skip/freeze days are excluded from numerator and denominator.
 * Period habits (X/week, X/month): units = min(done, target) over target per period touched.
 */
export function completion(h: HabitLike, checkins: Checks, from: string, to: string, weekStart: WeekStart = 'sat'): Completion {
  if (isPeriodSchedule(h.schedule_type) && h.kind !== 'quit') {
    let done = 0;
    let due = 0;
    for (const t of periodTallies(h, checkins, from, to, weekStart)) {
      due += t.target;
      done += Math.min(t.done, t.target);
    }
    return toCompletion(done, due);
  }
  let done = 0;
  let due = 0;
  for (const d of dueDaysBetween(h, from, to)) {
    const o = dayOutcome(h, checkins.get(d));
    if (o === 'excused') continue;
    due += 1;
    if (o === 'done') done += 1;
  }
  return toCompletion(done, due);
}

/** Completion for the last `days` days ending at `today`. */
export function lastNDays(h: HabitLike, checkins: Checks, today: string, days: number, weekStart: WeekStart = 'sat'): Completion {
  return completion(h, checkins, addDays(today, -(days - 1)), today, weekStart);
}

export type DayStatus = 'done' | 'missed' | 'excused' | 'open' | 'off';

/** Visual state of one day for the 30-day strip. */
export function dayStatus(h: HabitLike, c: CheckLike | undefined, day: string, today: string): DayStatus {
  if (h.kind === 'quit') {
    if (!isDue(h, day)) return 'off';
    if (isSlip(c)) return 'missed';
    return isExcused(c) ? 'excused' : 'done';
  }
  // A recorded check-in always shows, even if the schedule changed since (spec 2).
  if (isDoneCheckIn(h, c)) return 'done';
  if (isExcused(c)) return 'excused';
  if (!isDue(h, day) || isPeriodSchedule(h.schedule_type)) return 'off';
  return day === today ? 'open' : 'missed';
}

// ---- day tallies (heatmap, weekday breakdown) -------------------------------

export interface DayTally {
  done: number;
  due: number;
}

/**
 * Per-day done/due across habits. Period habits only count a day when it is done
 * (so unlogged days do not punish a 3x/week habit). Excused days are not counted.
 */
export function dayTallies(habits: readonly IdHabit[], checksByHabit: ChecksByHabit, from: string, to: string): Map<string, DayTally> {
  const out = new Map<string, DayTally>();
  for (const h of habits) {
    const cs = checksByHabit.get(h.id) ?? new Map<string, CheckLike>();
    const period = isPeriodSchedule(h.schedule_type) && h.kind !== 'quit';
    const start = from < h.start_date ? h.start_date : from;
    for (let d = start; d <= to; d = addDays(d, 1)) {
      if (!isDue(h, d)) continue;
      const o = dayOutcome(h, cs.get(d));
      if (o === 'excused') continue;
      if (period && o !== 'done') continue;
      const t = out.get(d) ?? { done: 0, due: 0 };
      t.due += 1;
      if (o === 'done') t.done += 1;
      out.set(d, t);
    }
  }
  return out;
}

/** Heat level 0-4 for a day; null = nothing was due. */
export function heatLevel(t: DayTally | undefined): 0 | 1 | 2 | 3 | 4 | null {
  if (!t || t.due === 0) return null;
  const r = t.done / t.due;
  if (r === 0) return 0;
  if (r === 1) return 4;
  if (r >= 0.75) return 3;
  if (r >= 0.5) return 2;
  return 1;
}

/** Row order for a 7-row week column: day-of-week numbers (0 = Sunday), starting at the week start. */
export function weekRowOrder(weekStart: WeekStart): number[] {
  const first = { sun: 0, mon: 1, sat: 6 }[weekStart];
  return Array.from({ length: 7 }, (_, i) => (first + i) % 7);
}

/**
 * Year calendar as columns of weeks (each column = 7 rows, row 0 = week start).
 * Cells outside the year or after `today` are null.
 */
export function yearGrid(year: number, today: string, weekStart: WeekStart): (string | null)[][] {
  const jan1 = `${year}-01-01`;
  const dec31 = `${year}-12-31`;
  const cols: (string | null)[][] = [];
  for (let wk = weekStartOf(jan1, weekStart); wk <= dec31; wk = addDays(wk, 7)) {
    const col: (string | null)[] = [];
    for (let r = 0; r < 7; r += 1) {
      const d = addDays(wk, r);
      col.push(d >= jan1 && d <= dec31 && d <= today ? d : null);
    }
    cols.push(col);
  }
  return cols;
}

// ---- trends -----------------------------------------------------------------

export interface TrendPoint {
  start: string;
  end: string;
  pct: number | null;
}

/** Aggregate completion over several habits for [from, to]. */
export function aggregateCompletion(habits: readonly IdHabit[], checksByHabit: ChecksByHabit, from: string, to: string, weekStart: WeekStart): Completion {
  let done = 0;
  let due = 0;
  for (const h of habits) {
    const c = completion(h, checksByHabit.get(h.id) ?? new Map(), from, to, weekStart);
    done += c.done;
    due += c.due;
  }
  return toCompletion(done, due);
}

/** Last `count` weeks ending with the week of `today`. The current week ends at today. */
export function weeklyTrend(habits: readonly IdHabit[], checksByHabit: ChecksByHabit, today: string, count: number, weekStart: WeekStart): TrendPoint[] {
  const out: TrendPoint[] = [];
  for (let i = count - 1; i >= 0; i -= 1) {
    const start = weekStartOf(addDays(today, -7 * i), weekStart);
    const weekEnd = addDays(start, 6);
    const end = weekEnd > today ? today : weekEnd;
    out.push({ start, end, pct: aggregateCompletion(habits, checksByHabit, start, end, weekStart).pct });
  }
  return out;
}

/** Last `count` calendar months ending with the month of `today`. */
export function monthlyTrend(habits: readonly IdHabit[], checksByHabit: ChecksByHabit, today: string, count: number, weekStart: WeekStart): TrendPoint[] {
  const out: TrendPoint[] = [];
  const thisMonth = monthStartOf(today);
  for (let i = count - 1; i >= 0; i -= 1) {
    const start = addMonthsStart(thisMonth, -i);
    const mEnd = monthEndOf(start);
    const end = mEnd > today ? today : mEnd;
    out.push({ start, end, pct: aggregateCompletion(habits, checksByHabit, start, end, weekStart).pct });
  }
  return out;
}

export interface WeekdayStat {
  dow: number;
  done: number;
  due: number;
  pct: number | null;
}

/** Completion per weekday (0 = Sunday) for one habit over [from, to]. */
export function weekdayBreakdown(h: IdHabit, checksByHabit: ChecksByHabit, from: string, to: string): WeekdayStat[] {
  const tallies = dayTallies([h], checksByHabit, from, to);
  const rows: WeekdayStat[] = Array.from({ length: 7 }, (_, dow) => ({ dow, done: 0, due: 0, pct: null }));
  for (const [day, t] of tallies) {
    const r = rows[dayOfWeek(day)];
    r.done += t.done;
    r.due += t.due;
  }
  for (const r of rows) r.pct = r.due ? Math.round((r.done / r.due) * 100) : null;
  return rows;
}
