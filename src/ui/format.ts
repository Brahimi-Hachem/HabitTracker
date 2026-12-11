import { addDays } from '../domain/daybound';

/** 'Today', 'Yesterday' or 'Tue, 8 Dec'. Uses UTC so no timezone shifts the day. */
export function dayLabel(day: string, today: string): string {
  if (day === today) return 'Today';
  if (day === addDays(today, -1)) return 'Yesterday';
  return new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', {
    weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC',
  });
}

export function longDay(day: string): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
  });
}

export function scheduleLabel(h: { schedule_type: string; schedule_days: number[] | null; schedule_n?: number | null; kind?: string }): string {
  const quit = h.kind === 'quit' ? 'Quit · ' : '';
  if (h.schedule_type === 'daily') return `${quit}Every day`;
  if (h.schedule_type === 'weekdays') {
    const names = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const days = [...(h.schedule_days ?? [])].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
    return quit + (days.map((d) => names[d]).join(', ') || 'No days');
  }
  const n = h.schedule_n ?? 0;
  if (h.schedule_type === 'per_week') return `${quit}${n} ${n === 1 ? 'time' : 'times'} a week`;
  if (h.schedule_type === 'per_month') return `${quit}${n} ${n === 1 ? 'time' : 'times'} a month`;
  if (h.schedule_type === 'every_n_days') return `${quit}Every ${n} days`;
  return quit + h.schedule_type;
}

export function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

export function dayOfMonth(day: string): number {
  return Number(day.slice(8, 10));
}
