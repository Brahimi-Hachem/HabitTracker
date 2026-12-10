// Which days a habit is due. Pure, no DB, no UI.
import { addDays, dayOfWeek, diffDays } from './daybound';

export interface ScheduleLike {
  start_date: string;
  schedule_type: 'daily' | 'weekdays' | 'per_week' | 'per_month' | 'every_n_days';
  schedule_days: number[] | null;
  schedule_n: number | null;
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
    // per_week / per_month: every day is an opportunity (v1.2 rules in streaks).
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
