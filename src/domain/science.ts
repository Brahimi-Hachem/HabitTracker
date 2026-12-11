// Habit science maths: urge stats, time-of-day buckets, milestones and the weekly review. Pure.
import type { Habit, Urge } from '../db/schema';
import { addDays, type WeekStart } from './daybound';
import { isDue } from './schedule';
import { computeStreaks, dayOutcome, type CheckLike } from './streaks';
import { wallOf } from './planner';

export const MILESTONE_DAYS = [7, 30, 100] as const;

export type TimeOfDay = 'morning' | 'afternoon' | 'evening' | 'night';
export const TIME_OF_DAY: TimeOfDay[] = ['morning', 'afternoon', 'evening', 'night'];

/** 05-11 morning, 12-17 afternoon, 18-21 evening, 22-04 night (wall clock in `tz`). */
export function timeOfDay(ms: number, tz: string): TimeOfDay {
  const h = wallOf(ms, tz).h;
  if (h >= 5 && h <= 11) return 'morning';
  if (h >= 12 && h <= 17) return 'afternoon';
  if (h >= 18 && h <= 21) return 'evening';
  return 'night';
}

export const normalizeTrigger = (t: string | null | undefined): string => (t ?? '').trim().toLowerCase();

export interface TriggerCount {
  trigger: string; // lower-case key
  count: number;
}

export interface UrgeStats {
  total: number;
  resisted: number;
  slipped: number;
  topTriggers: TriggerCount[];
  /** Per time bucket: urge count, and the most common trigger in that bucket (null when none). */
  byTime: Record<TimeOfDay, { count: number; topTrigger: string | null }>;
}

/** Live urges with `at` in [fromMs, toMs), optionally for one habit. */
export function urgesInRange(urges: readonly Urge[], fromMs: number, toMs: number, habitId?: string): Urge[] {
  return urges.filter((u) => {
    if (u.deleted_at) return false;
    if (habitId && u.habit_id !== habitId) return false;
    const t = Date.parse(u.at);
    return t >= fromMs && t < toMs;
  });
}

function topOf(counts: Map<string, number>): TriggerCount[] {
  return [...counts.entries()]
    .filter(([k]) => k)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([trigger, count]) => ({ trigger, count }));
}

export function urgeStats(urges: readonly Urge[], tz: string, limit = 3): UrgeStats {
  const all = new Map<string, number>();
  const perBucket = new Map<TimeOfDay, Map<string, number>>(TIME_OF_DAY.map((b) => [b, new Map()]));
  const counts: Record<TimeOfDay, number> = { morning: 0, afternoon: 0, evening: 0, night: 0 };
  let resisted = 0;
  for (const u of urges) {
    if (u.outcome === 'resisted') resisted += 1;
    const key = normalizeTrigger(u.trigger);
    all.set(key, (all.get(key) ?? 0) + 1);
    const bucket = timeOfDay(Date.parse(u.at), tz);
    counts[bucket] += 1;
    if (key) {
      const m = perBucket.get(bucket)!;
      m.set(key, (m.get(key) ?? 0) + 1);
    }
  }
  const byTime = {} as UrgeStats['byTime'];
  for (const b of TIME_OF_DAY) byTime[b] = { count: counts[b], topTrigger: topOf(perBucket.get(b)!)[0]?.trigger ?? null };
  return {
    total: urges.length,
    resisted,
    slipped: urges.length - resisted,
    topTriggers: topOf(all).slice(0, limit),
    byTime,
  };
}

export interface Milestone {
  days: number;
  earned: boolean;
  toGo: number;
}

/** Earned once the best or current streak reaches the mark. */
export function milestones(best: number, current: number): Milestone[] {
  const top = Math.max(best, current, 0);
  return MILESTONE_DAYS.map((d) => ({ days: d, earned: top >= d, toGo: Math.max(0, d - top) }));
}

export interface WeekRow {
  habitId: string;
  name: string;
  due: number; // scheduled days that were not skipped or frozen
  done: number;
}

/** Last 7 days (today included) for each live habit. Excused days leave the denominator. */
export function weeklyReview(
  habits: readonly Habit[],
  checksByHabit: ReadonlyMap<string, ReadonlyMap<string, CheckLike>>,
  today: string,
): WeekRow[] {
  const days = Array.from({ length: 7 }, (_, i) => addDays(today, i - 6));
  return habits
    .filter((h) => !h.deleted_at && !h.archived_at)
    .sort((a, b) => a.position - b.position)
    .map((h) => {
      const checks = checksByHabit.get(h.id) ?? new Map<string, CheckLike>();
      let due = 0;
      let done = 0;
      for (const d of days) {
        if (!isDue(h, d)) continue;
        const outcome = dayOutcome(h, checks.get(d));
        if (outcome === 'excused') continue;
        due += 1;
        if (outcome === 'done') done += 1;
      }
      return { habitId: h.id, name: h.name, due, done };
    });
}

/** Current and best streak for one habit, as the Today screen computes them. */
export function habitStreaks(h: Habit, checks: ReadonlyMap<string, CheckLike>, today: string, weekStart: WeekStart) {
  return computeStreaks(h, checks, today, today, weekStart);
}

/**
 * The cue is shown as "After I <cue>". Strips a leading "after I" or "after" (any case)
 * so typing the prefix does not double it. Applied on save and on display.
 */
export function cleanCue(cue: string): string {
  return cue.trim().replace(/^after(?:\s+i(?=\s|$)|\s+)\s*/i, '').trim();
}
