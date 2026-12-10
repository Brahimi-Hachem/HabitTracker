import { describe, expect, it } from 'vitest';
import { lastNDays, completion, dayStatus } from '../../src/domain/stats';
import { computeStreaks, type CheckLike, type HabitLike } from '../../src/domain/streaks';

const daily = (start = '2026-12-01'): HabitLike => ({
  type: 'check', target: null, schedule_type: 'daily', schedule_days: null, schedule_n: null, start_date: start,
});
const weekdays = (start = '2026-12-01'): HabitLike => ({
  ...daily(start), schedule_type: 'weekdays', schedule_days: [1, 2, 3, 4, 5], // Mon-Fri
});
const done = (): CheckLike => ({ status: 'done', value: null, deleted_at: null });
const excused = (status: 'skip' | 'freeze'): CheckLike => ({ status, value: null, deleted_at: null });
const map = (entries: [string, CheckLike][]) => new Map(entries);

describe('daily streak', () => {
  it('counts consecutive done days up to today', () => {
    const cs = map([['2026-12-08', done()], ['2026-12-09', done()], ['2026-12-10', done()]]);
    expect(computeStreaks(daily(), cs, '2026-12-10', '2026-12-10')).toEqual({ current: 3, best: 3 });
  });

  it('open today does not break the streak until the day ends', () => {
    const cs = map([['2026-12-08', done()], ['2026-12-09', done()]]);
    expect(computeStreaks(daily(), cs, '2026-12-10', '2026-12-10')).toEqual({ current: 2, best: 2 });
  });

  it('a missed past day resets current but keeps best', () => {
    const cs = map([['2026-12-01', done()], ['2026-12-02', done()], ['2026-12-03', done()], ['2026-12-05', done()]]);
    expect(computeStreaks(daily(), cs, '2026-12-05', '2026-12-05')).toEqual({ current: 1, best: 3 });
  });

  it('skip and freeze neither add nor break', () => {
    const cs = map([
      ['2026-12-01', done()], ['2026-12-02', excused('skip')], ['2026-12-03', done()], ['2026-12-04', excused('freeze')], ['2026-12-05', done()],
    ]);
    expect(computeStreaks(daily(), cs, '2026-12-05', '2026-12-05')).toEqual({ current: 3, best: 3 });
  });

  it('soft-deleted (undone) check-in does not count', () => {
    const cs = map([['2026-12-09', done()], ['2026-12-10', { ...done(), deleted_at: '2026-12-10T08:00:00.000Z' }]]);
    expect(computeStreaks(daily(), cs, '2026-12-10', '2026-12-10')).toEqual({ current: 1, best: 1 });
  });

  it('editing a past day recalculates later streaks', () => {
    const before = map([['2026-12-08', done()], ['2026-12-10', done()]]);
    expect(computeStreaks(daily(), before, '2026-12-10', '2026-12-10').current).toBe(1);
    before.set('2026-12-09', done());
    expect(computeStreaks(daily(), before, '2026-12-10', '2026-12-10')).toEqual({ current: 3, best: 3 });
  });

  it('archived habit: streak stops at the archive day (asOf)', () => {
    const cs = map([['2026-12-08', done()], ['2026-12-09', done()], ['2026-12-10', done()]]);
    expect(computeStreaks(daily(), cs, '2026-12-09', '2026-12-20').current).toBe(2);
  });
});

describe('weekdays streak', () => {
  it('ignores non-scheduled days (weekend does not break)', () => {
    // Mon 7 Dec .. Mon 14 Dec 2026, weekdays done
    const cs = map([
      ['2026-12-07', done()], ['2026-12-08', done()], ['2026-12-09', done()], ['2026-12-10', done()],
      ['2026-12-11', done()], ['2026-12-14', done()],
    ]);
    expect(computeStreaks(weekdays(), cs, '2026-12-14', '2026-12-14')).toEqual({ current: 6, best: 6 });
  });

  it('a missed scheduled weekday breaks it', () => {
    const cs = map([['2026-12-07', done()], ['2026-12-09', done()], ['2026-12-10', done()]]);
    expect(computeStreaks(weekdays(), cs, '2026-12-10', '2026-12-10')).toEqual({ current: 2, best: 2 });
  });

  it('does not count check-ins on unscheduled days as breaks', () => {
    expect(computeStreaks(weekdays('2026-12-12'), map([]), '2026-12-13', '2026-12-13')).toEqual({ current: 0, best: 0 });
  });
});

describe('count habit done rule', () => {
  const count: HabitLike = { ...daily(), type: 'count', target: 8 };
  it('done when value >= target; above target is still done', () => {
    const cs = map([['2026-12-09', { status: 'done', value: 8, deleted_at: null }], ['2026-12-10', { status: 'done', value: 12, deleted_at: null }]]);
    expect(computeStreaks(count, cs, '2026-12-10', '2026-12-10')).toEqual({ current: 2, best: 2 });
  });
  it('below target is not done', () => {
    const cs = map([['2026-12-10', { status: 'done', value: 7, deleted_at: null }]]);
    expect(computeStreaks(count, cs, '2026-12-10', '2026-12-10').current).toBe(0);
  });
});

describe('stats', () => {
  it('7 and 30 day completion exclude skip days from the denominator', () => {
    const cs = map([['2026-12-04', done()], ['2026-12-05', excused('skip')], ['2026-12-06', done()]]);
    expect(lastNDays(daily(), cs, '2026-12-10', 7)).toEqual({ done: 2, due: 6, pct: 33 });
    expect(completion(daily(), cs, '2026-12-04', '2026-12-06')).toEqual({ done: 2, due: 2, pct: 100 });
  });

  it('days before start_date are not due', () => {
    expect(lastNDays(daily('2026-12-09'), map([]), '2026-12-10', 30)).toEqual({ done: 0, due: 2, pct: 0 });
  });

  it('dayStatus for the strip', () => {
    const cs = map([['2026-12-09', done()]]);
    expect(dayStatus(daily(), cs.get('2026-12-09'), '2026-12-09', '2026-12-10')).toBe('done');
    expect(dayStatus(daily(), undefined, '2026-12-08', '2026-12-10')).toBe('missed');
    expect(dayStatus(daily(), undefined, '2026-12-10', '2026-12-10')).toBe('open');
    expect(dayStatus(weekdays(), undefined, '2026-12-12', '2026-12-13')).toBe('off');
  });
});

describe('past check-ins survive a schedule change (BUG-02)', () => {
  it('a done Saturday still shows as done after daily -> weekdays', () => {
    // 2026-12-05 is a Saturday
    const sat = '2026-12-05';
    const cs = map([[sat, done()]]);
    expect(dayStatus(weekdays('2026-11-28'), cs.get(sat), sat, '2026-12-10')).toBe('done');
  });
  it('unscheduled days with no check-in stay off', () => {
    expect(dayStatus(weekdays('2026-11-28'), undefined, '2026-12-05', '2026-12-10')).toBe('off');
  });
});
