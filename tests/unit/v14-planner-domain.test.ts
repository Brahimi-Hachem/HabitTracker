import { describe, expect, it } from 'vitest';
import type { PlannerEvent } from '../../src/db/schema';
import {
  dayOf, dayWindow, expandEvent, expandRange, gridSpan, HOUR_MS, layoutOverlaps, wallOf, zonedToUtcMs,
} from '../../src/domain/planner';

const PARIS = 'Europe/Paris';
const ALGIERS = 'Africa/Algiers';
const iso = (ms: number) => new Date(ms).toISOString();

function ev(over: Partial<PlannerEvent> & Pick<PlannerEvent, 'start_at'>): PlannerEvent {
  return {
    id: 'e1', created_at: iso(0), updated_at: iso(0), deleted_at: null, device_id: 'd',
    title: 'Test', end_at: null, timezone: PARIS, all_day: false, recurrence: 'none',
    reminder_minutes_before: [], location: null, notes: null, color: '#2f7d6d',
    ...over,
  };
}

describe('timezone conversion', () => {
  it('uses the offset in force on that date (CEST vs CET)', () => {
    expect(iso(zonedToUtcMs(2026, 6, 10, 14, 0, PARIS))).toBe('2026-06-10T12:00:00.000Z');
    expect(iso(zonedToUtcMs(2026, 1, 10, 14, 0, PARIS))).toBe('2026-01-10T13:00:00.000Z');
  });

  it('has no DST for Algiers (UTC+1 all year)', () => {
    expect(iso(zonedToUtcMs(2026, 6, 10, 14, 0, ALGIERS))).toBe('2026-06-10T13:00:00.000Z');
    expect(iso(zonedToUtcMs(2026, 12, 10, 14, 0, ALGIERS))).toBe('2026-12-10T13:00:00.000Z');
  });

  it('round-trips wall clock fields', () => {
    const ms = zonedToUtcMs(2026, 10, 25, 2, 30, PARIS);
    const w = wallOf(ms, PARIS);
    expect([w.y, w.m, w.d, w.h, w.mi]).toEqual([2026, 10, 25, 2, 30]);
    expect(dayOf(ms, PARIS)).toBe('2026-10-25');
  });

  it('day windows are 23h on spring-forward and 25h on fall-back', () => {
    const [s1, e1] = dayWindow('2026-03-29', PARIS);
    expect(e1 - s1).toBe(23 * HOUR_MS);
    const [s2, e2] = dayWindow('2026-10-25', PARIS);
    expect(e2 - s2).toBe(25 * HOUR_MS);
  });
});

describe('recurrence expansion', () => {
  const week = dayWindow('2026-12-07', ALGIERS); // Mon 7 .. Sun 13 Dec 2026 is 7 days
  const weekEnd = dayWindow('2026-12-13', ALGIERS)[1];

  it('none: one occurrence only inside its window', () => {
    const e = ev({ start_at: iso(zonedToUtcMs(2026, 12, 9, 10, 0, ALGIERS)), end_at: null, timezone: ALGIERS });
    expect(expandEvent(e, week[0], weekEnd)).toHaveLength(1);
    expect(expandEvent(e, dayWindow('2026-12-20', ALGIERS)[0], dayWindow('2026-12-21', ALGIERS)[1])).toHaveLength(0);
  });

  it('daily: one per day in a 7-day window, far from the start', () => {
    const e = ev({ start_at: iso(zonedToUtcMs(2026, 1, 1, 9, 0, ALGIERS)), timezone: ALGIERS, recurrence: 'daily' });
    const occ = expandEvent(e, week[0], weekEnd);
    expect(occ.map((o) => o.day)).toEqual(['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13']);
  });

  it('weekly: keeps the weekday', () => {
    const e = ev({ start_at: iso(zonedToUtcMs(2026, 12, 3, 18, 0, ALGIERS)), timezone: ALGIERS, recurrence: 'weekly' });
    const occ = expandRange([e], week[0], dayWindow('2026-12-31', ALGIERS)[1]);
    expect(occ.map((o) => o.day)).toEqual(['2026-12-10', '2026-12-17', '2026-12-24', '2026-12-31']);
  });

  it('monthly: same day of month, months without that day are skipped', () => {
    const e = ev({ start_at: iso(zonedToUtcMs(2026, 1, 31, 10, 0, ALGIERS)), timezone: ALGIERS, recurrence: 'monthly' });
    const occ = expandRange([e], dayWindow('2026-01-01', ALGIERS)[0], dayWindow('2026-04-30', ALGIERS)[1]);
    expect(occ.map((o) => o.day)).toEqual(['2026-01-31', '2026-03-31']);
  });

  it('daily 09:00 Paris keeps 09:00 wall time across the spring DST change', () => {
    const e = ev({ start_at: iso(zonedToUtcMs(2026, 3, 27, 9, 0, PARIS)), recurrence: 'daily' });
    const [from, to] = [dayWindow('2026-03-28', PARIS)[0], dayWindow('2026-03-29', PARIS)[1]];
    const occ = expandEvent(e, from, to);
    expect(occ.map((o) => iso(o.startMs))).toEqual(['2026-03-28T08:00:00.000Z', '2026-03-29T07:00:00.000Z']);
    expect(wallOf(occ[1].startMs, PARIS).h).toBe(9);
  });

  it('overlap with the window counts when the occurrence started before it', () => {
    const e = ev({ start_at: iso(zonedToUtcMs(2026, 12, 6, 23, 30, ALGIERS)), end_at: iso(zonedToUtcMs(2026, 12, 7, 0, 30, ALGIERS)), timezone: ALGIERS });
    expect(expandEvent(e, week[0], weekEnd)).toHaveLength(1);
  });

  it('all-day events span whole local days and keep their dates', () => {
    const start = zonedToUtcMs(2026, 12, 8, 0, 0, ALGIERS);
    const end = zonedToUtcMs(2026, 12, 10, 0, 0, ALGIERS); // two days: 8 and 9
    const e = ev({ start_at: iso(start), end_at: iso(end), all_day: true, timezone: ALGIERS, recurrence: 'daily' });
    const occ = expandEvent(e, week[0], weekEnd);
    expect(occ[0].day).toBe('2026-12-08');
    expect(occ[0].endMs - occ[0].startMs).toBe(2 * 24 * HOUR_MS);
  });

  it('soft-deleted events expand to nothing', () => {
    const e = ev({ start_at: iso(zonedToUtcMs(2026, 12, 9, 10, 0, ALGIERS)), timezone: ALGIERS, deleted_at: iso(0) });
    expect(expandEvent(e, week[0], weekEnd)).toHaveLength(0);
  });
});

describe('overlap layout', () => {
  it('puts overlapping events side by side and lets touching ones share a lane', () => {
    const m = layoutOverlaps([
      { id: 'a', start: 0, end: 60 },
      { id: 'b', start: 30, end: 90 },
      { id: 'c', start: 60, end: 120 },
      { id: 'd', start: 300, end: 360 },
    ]);
    expect(m.get('a')).toEqual({ col: 0, cols: 2 });
    expect(m.get('b')).toEqual({ col: 1, cols: 2 });
    expect(m.get('c')).toEqual({ col: 0, cols: 2 });
    expect(m.get('d')).toEqual({ col: 0, cols: 1 });
  });

  it('handles three-way overlap', () => {
    const m = layoutOverlaps([{ id: 'x', start: 0, end: 100 }, { id: 'y', start: 10, end: 90 }, { id: 'z', start: 20, end: 80 }]);
    expect(new Set([...m.values()].map((c) => c.col)).size).toBe(3);
    expect([...m.values()].every((c) => c.cols === 3)).toBe(true);
  });
});

describe('grid span', () => {
  it('clips to the 06:00-24:00 grid and drops events outside it', () => {
    const day = dayWindow('2026-12-10', ALGIERS)[0];
    expect(gridSpan(day + 5 * 60_000 * 60, day + 7 * 60 * 60_000, day)).toEqual({ start: 360, end: 420 });
    expect(gridSpan(day + 2 * HOUR_MS, day + 4 * HOUR_MS, day)).toBeNull();
  });
});
