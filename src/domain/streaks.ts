// Streak rules (v1: daily and weekdays). Pure, no DB, no UI.
// Spec section 4: open today does not break; skip/freeze neutral; best = max ever.
import { addDays } from './daybound';
import { isDue, type ScheduleLike } from './schedule';

export interface HabitLike extends ScheduleLike {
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

/** A row counts as done when it is active and reaches the habit's rule. */
export function isDoneCheckIn(h: Pick<HabitLike, 'type' | 'target'>, c: CheckLike | undefined): boolean {
  if (!c || c.deleted_at) return false;
  if (h.type === 'count') return h.target !== null && (c.value ?? 0) >= h.target;
  return c.status === 'done';
}

export function isExcused(c: CheckLike | undefined): boolean {
  return !!c && !c.deleted_at && (c.status === 'skip' || c.status === 'freeze');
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
): StreakResult {
  let run = 0;
  let best = 0;
  for (let d = h.start_date; d <= asOf; d = addDays(d, 1)) {
    if (!isDue(h, d)) continue;
    const c = checkins.get(d);
    if (isDoneCheckIn(h, c)) {
      run += 1;
    } else if (isExcused(c)) {
      // neutral
    } else if (d === today) {
      // day still open: neither adds nor breaks
    } else {
      run = 0;
    }
    if (run > best) best = run;
  }
  return { current: run, best };
}
