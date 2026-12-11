// Which days a habit is due, and period (X/week, X/month) bounds. Pure, no DB, no UI.
import { addDays, dayOfWeek, diffDays, monthEndOf, monthStartOf, weekStartOf, type WeekStart } from './daybound';

export interface ScheduleLike {
  start_date: string;
  schedule_type: 'daily' | 'weekdays' | 'per_week' | 'per_month' | 'every_n_days';
  schedule_days: number[] | null;
  schedule_n: number | null;
}

export function isPeriodSchedule(t: ScheduleLike['schedule_type']): boolean {
  return t === 'per_week' || t === 'per_month';
}

export function isDue(h: ScheduleLike, day: string): boolean {
  if (day < h.start_date) return false;
  switch (h.schedule_type) {
    case 'daily':
      return true;
    case 'weekdays':
      return (h.schedule_days ?? []).includes(dayOfWeek(day));
    case 'every_n_days': {
      const n = h.schedule_n ?? 0;
      return n > 0 && diffDays(h.start_date, day) % n === 0;
    }
    // per_week / per_month: every day is an opportunity; the period rule decides (streaks.ts).
    case 'per_week':
    case 'per_month':
      return true;
  }
}

/** Scheduled days in [from, to] inclusive. */
export function dueDaysBetween(h: ScheduleLike, from: string, to: string): string[] {
  const out: string[] = [];
  const start = from < h.start_date ? h.start_date : from;
  for (let d = start; d <= to; d = addDays(d, 1)) {
    if (isDue(h, d)) out.push(d);
  }
  return out;
}

export interface PeriodBounds {
  /** Stable key: week start day (per_week), month start day (per_month), else the day itself. */
  key: string;
  start: string;
  end: string;
}

/** The X/week or X/month period that contains `day`. Week start follows the user setting. */
export function periodBounds(day: string, scheduleType: ScheduleLike['schedule_type'], weekStart: WeekStart): PeriodBounds {
  if (scheduleType === 'per_week') {
    const s = weekStartOf(day, weekStart);
    return { key: s, start: s, end: addDays(s, 6) };
  }
  if (scheduleType === 'per_month') {
    const s = monthStartOf(day);
    return { key: s, start: s, end: monthEndOf(day) };
  }
  return { key: day, start: day, end: day };
}
