// Completion stats. Pure, no DB, no UI.
import { addDays } from './daybound';
import { dueDaysBetween, isDue } from './schedule';
import { isDoneCheckIn, isExcused, type CheckLike, type HabitLike } from './streaks';

export interface Completion {
  done: number;
  due: number;
  pct: number | null;
}

/** Skip/freeze days are excluded from both numerator and denominator. */
export function completion(
  h: HabitLike,
  checkins: ReadonlyMap<string, CheckLike>,
  from: string,
  to: string,
): Completion {
  let done = 0;
  let due = 0;
  for (const d of dueDaysBetween(h, from, to)) {
    const c = checkins.get(d);
    if (isExcused(c)) continue;
    due += 1;
    if (isDoneCheckIn(h, c)) done += 1;
  }
  return { done, due, pct: due ? Math.round((done / due) * 100) : null };
}

/** Completion for the last `days` days ending at `today`. */
export function lastNDays(
  h: HabitLike,
  checkins: ReadonlyMap<string, CheckLike>,
  today: string,
  days: number,
): Completion {
  return completion(h, checkins, addDays(today, -(days - 1)), today);
}

export type DayStatus = 'done' | 'missed' | 'excused' | 'open' | 'off';

/** Visual state of one day for the 30-day strip. */
export function dayStatus(h: HabitLike, c: CheckLike | undefined, day: string, today: string): DayStatus {
  // A recorded check-in always shows, even if the schedule changed since (spec 2).
  if (isDoneCheckIn(h, c)) return 'done';
  if (isExcused(c)) return 'excused';
  if (!isDue(h, day)) return 'off';
  return day === today ? 'open' : 'missed';
}
