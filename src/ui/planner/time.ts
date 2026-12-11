// Small UI helpers for the planner. Pure formatting on top of domain/planner.ts.
import { wallOf } from '../../domain/planner';

const pad = (n: number) => String(n).padStart(2, '0');

/** 'HH:MM' wall clock of an instant in `tz`. */
export function clockOf(ms: number, tz: string): string {
  const w = wallOf(ms, tz);
  return `${pad(w.h)}:${pad(w.mi)}`;
}

/** Hour (0-23) of an instant in `tz`. */
export function hourOf(ms: number, tz: string): number {
  return wallOf(ms, tz).h;
}

/** Minutes after midnight in `tz`. */
export function minuteOfDay(ms: number, tz: string): number {
  const w = wallOf(ms, tz);
  return w.h * 60 + w.mi;
}

/** 'Tue 8 Dec' for a YYYY-MM-DD key (UTC formatting: no tz shift on a calendar date). */
export function shortDay(day: string): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
}

export function monthYear(day: string): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}

export function weekdayShort(day: string): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'UTC' });
}

export const REMINDER_LABELS: Record<number, string> = {
  5: '5 min before',
  10: '10 min before',
  30: '30 min before',
  60: '1 hour before',
  1440: '1 day before',
};

export const COLOR_NAMES = ['Green (default)', 'Blue', 'Amber', 'Rose', 'Violet', 'Slate'];
export const REPEAT_LABELS: Record<string, string> = {
  none: 'Does not repeat',
  daily: 'Every day',
  weekly: 'Every week',
  monthly: 'Every month',
};
