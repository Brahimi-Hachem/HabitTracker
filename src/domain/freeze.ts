// Freeze allowance (setting freeze_allowance_per_month, default 2, resets on the 1st). Pure.
import type { CheckLike } from './streaks';

export interface FreezeRow extends CheckLike {
  date: string;
}

/** Active freeze rows in the calendar month that contains `day`, across all habits. */
export function freezesUsedInMonth(rows: Iterable<FreezeRow>, day: string): number {
  const month = day.slice(0, 7);
  let n = 0;
  for (const r of rows) {
    if (!r.deleted_at && r.status === 'freeze' && r.date.slice(0, 7) === month) n += 1;
  }
  return n;
}

export function freezesRemaining(allowance: number, rows: Iterable<FreezeRow>, day: string): number {
  return Math.max(0, allowance - freezesUsedInMonth(rows, day));
}

/**
 * Can a habit's day be set to freeze? Re-freezing an already frozen day costs nothing.
 * `currentStatus` is this habit's current status on that day (null if none).
 */
export function canSetFreeze(
  rows: Iterable<FreezeRow>,
  day: string,
  allowance: number,
  currentStatus: CheckLike['status'] | null,
): boolean {
  if (currentStatus === 'freeze') return true;
  return freezesRemaining(allowance, rows, day) > 0;
}
