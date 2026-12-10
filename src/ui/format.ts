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

export function scheduleLabel(h: { schedule_type: string; schedule_days: number[] | null }): string {
  if (h.schedule_type === 'daily') return 'Every day';
  if (h.schedule_type === 'weekdays') {
    const names = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const days = [...(h.schedule_days ?? [])].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
    return days.map((d) => names[d]).join(', ') || 'No days';
  }
  return h.schedule_type;
}

export function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

export function dayOfMonth(day: string): number {
  return Number(day.slice(8, 10));
}
