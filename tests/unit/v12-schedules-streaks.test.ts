import { describe, expect, it } from 'vitest';
import { isDone } from './helpers';
import { periodBounds, isDue, isPeriodSchedule } from '../../src/domain/schedule';
import { computeStreaks, isDoneCheckIn, periodTallies, dayOutcome, type CheckLike, type HabitLike } from '../../src/domain/streaks';
import { monthEndOf, addMonthsStart } from '../../src/domain/daybound';

const TODAY = '2026-12-10'; // Thursday
const base = (over: Partial<HabitLike>): HabitLike => ({
  type: 'check', target: null, schedule_type: 'daily', schedule_days: null, schedule_n: null, start_date: '2026-11-01', ...over,
});
const done = (): CheckLike => ({ status: 'done', value: null, deleted_at: null });
const st = (status: CheckLike['status']): CheckLike => ({ status, value: null, deleted_at: null });
const map = (entries: [string, CheckLike][]) => new Map(entries);

describe('period bounds (X/week, X/month)', () => {
  it('week starts on Saturday by default setting', () => {
    expect(periodBounds(TODAY, 'per_week', 'sat')).toEqual({ key: '2026-12-05', start: '2026-12-05', end: '2026-12-11' });
  });
  it('week can start on Sunday or Monday', () => {
    expect(periodBounds(TODAY, 'per_week', 'sun').start).toBe('2026-12-06');
    expect(periodBounds(TODAY, 'per_week', 'mon').start).toBe('2026-12-07');
  });
  it('month spans the calendar month, leap February included', () => {
    expect(periodBounds(TODAY, 'per_month', 'sat')).toEqual({ key: '2026-12-01', start: '2026-12-01', end: '2026-12-31' });
    expect(monthEndOf('2028-02-10')).toBe('2028-02-29');
    expect(monthEndOf('2026-02-10')).toBe('2026-02-28');
  });
  it('period schedules are opportunities every day', () => {
    expect(isPeriodSchedule('per_week')).toBe(true);
    expect(isDue(base({ schedule_type: 'per_week', schedule_n: 2 }), TODAY)).toBe(true);
  });
});

describe('every N days', () => {
  it('is due on start + k*N only', () => {
    const h = base({ schedule_type: 'every_n_days', schedule_n: 3, start_date: '2026-12-01' });
    expect(isDue(h, '2026-12-04')).toBe(true);
    expect(isDue(h, '2026-12-05')).toBe(false);
    expect(isDue(h, '2026-11-28')).toBe(false);
  });
  it('a done due day extends, a missed due day breaks', () => {
    const h = base({ schedule_type: 'every_n_days', schedule_n: 3, start_date: '2026-12-01' });
    const all = map([['2026-12-01', done()], ['2026-12-04', done()], ['2026-12-07', done()], ['2026-12-10', done()]]);
    expect(computeStreaks(h, all, TODAY, TODAY)).toEqual({ current: 4, best: 4 });
    const miss = map([['2026-12-01', done()], ['2026-12-07', done()]]);
    expect(computeStreaks(h, miss, TODAY, TODAY)).toEqual({ current: 1, best: 1 });
  });
  it('a skipped due day is neutral', () => {
    const h = base({ schedule_type: 'every_n_days', schedule_n: 3, start_date: '2026-12-01' });
    const cs = map([['2026-12-01', done()], ['2026-12-04', st('skip')], ['2026-12-07', done()]]);
    expect(computeStreaks(h, cs, '2026-12-07', TODAY)).toEqual({ current: 2, best: 2 });
  });
});

describe('X per week streak', () => {
  // Weeks start Saturday: W1 11-21..11-27, W2 11-28..12-04, W3 12-05..12-11 (current)
  const h = base({ schedule_type: 'per_week', schedule_n: 2, start_date: '2026-11-21' });
  it('counts consecutive met weeks; current unfinished week does not break', () => {
    const cs = map([
      ['2026-11-21', done()], ['2026-11-22', done()], // W1 2/2
      ['2026-11-28', done()], ['2026-11-29', done()], // W2 2/2
      ['2026-12-06', done()],                         // W3 1/2 open
    ]);
    expect(computeStreaks(h, cs, TODAY, TODAY, 'sat')).toEqual({ current: 2, best: 2 });
  });
  it('a closed week below X breaks the streak', () => {
    const cs = map([
      ['2026-11-21', done()], ['2026-11-22', done()], // W1 met
      ['2026-11-28', done()],                         // W2 1/2 closed
      ['2026-12-06', done()], ['2026-12-07', done()], // W3 met
    ]);
    expect(computeStreaks(h, cs, TODAY, TODAY, 'sat')).toEqual({ current: 1, best: 1 });
  });
  it('a freeze lowers the week target instead of breaking it', () => {
    const h3 = base({ schedule_type: 'per_week', schedule_n: 3, start_date: '2026-11-21' });
    const cs = map([
      ['2026-11-21', done()], ['2026-11-22', done()], ['2026-11-23', st('freeze')], // target 2, met
      ['2026-11-28', done()], ['2026-11-29', done()], ['2026-11-30', done()],        // met
    ]);
    expect(computeStreaks(h3, cs, '2026-11-30', '2026-12-10', 'sat')).toEqual({ current: 2, best: 2 });
  });
  it('a fully excused week is neutral (does not add or break)', () => {
    const h1 = base({ schedule_type: 'per_week', schedule_n: 1, start_date: '2026-11-21' });
    const cs = map([['2026-11-21', done()], ['2026-11-28', st('skip')], ['2026-12-06', done()]]);
    expect(computeStreaks(h1, cs, TODAY, TODAY, 'sat')).toEqual({ current: 2, best: 2 });
  });
  it('week start setting moves the period boundary', () => {
    // With Sunday start, 2026-12-05 (Sat) belongs to the week starting 11-29.
    const cs = map([['2026-11-29', done()], ['2026-11-30', done()], ['2026-12-05', done()]]);
    const r = periodTallies(h, cs, '2026-11-21', '2026-12-05', 'sun');
    expect(r.map((t) => [t.start, t.done, t.target])).toEqual([
      ['2026-11-15', 0, 2], ['2026-11-22', 0, 2], ['2026-11-29', 3, 2],
    ]);
  });
});

describe('X per month streak', () => {
  it('a met closed month counts, open current month is neutral', () => {
    const h = base({ schedule_type: 'per_month', schedule_n: 5, start_date: '2026-11-01' });
    const cs = map([['2026-11-01', done()], ['2026-11-02', done()], ['2026-11-03', done()], ['2026-11-04', done()], ['2026-11-05', done()]]);
    expect(computeStreaks(h, cs, TODAY, TODAY)).toEqual({ current: 1, best: 1 });
  });
  it('an unmet closed month breaks', () => {
    const h = base({ schedule_type: 'per_month', schedule_n: 2, start_date: '2026-10-01' });
    const cs = map([['2026-10-01', done()], ['2026-10-02', done()], ['2026-11-01', done()]]);
    expect(computeStreaks(h, cs, TODAY, TODAY)).toEqual({ current: 0, best: 1 });
  });
  it('addMonthsStart steps whole months', () => {
    expect(addMonthsStart('2026-12-01', -1)).toBe('2026-11-01');
    expect(addMonthsStart('2026-01-01', -1)).toBe('2025-12-01');
  });
});

describe('quit habits', () => {
  const quit = base({ kind: 'quit', start_date: '2026-12-01' });
  it('a slip resets current to 0 and keeps best', () => {
    const cs = map([['2026-12-05', st('slip')]]);
    expect(computeStreaks(quit, cs, TODAY, TODAY)).toEqual({ current: 5, best: 5 });
  });
  it('a slip today makes current 0, best keeps the earlier run', () => {
    const cs = map([['2026-12-10', st('slip')]]);
    expect(computeStreaks(quit, cs, TODAY, TODAY)).toEqual({ current: 0, best: 9 });
  });
  it('no slips: whole run is current', () => {
    expect(computeStreaks(quit, new Map(), TODAY, TODAY)).toEqual({ current: 10, best: 10 });
  });
  it('skip is neutral for a quit habit', () => {
    const cs = map([['2026-12-03', st('skip')]]);
    expect(computeStreaks(quit, cs, TODAY, TODAY)).toEqual({ current: 9, best: 9 });
  });
  it('a slip is a miss in dayOutcome; clean day is done', () => {
    expect(dayOutcome(quit, st('slip'))).toBe('miss');
    expect(dayOutcome(quit, undefined)).toBe('done');
  });
});

describe('done rules for timer and count', () => {
  it('timer with target is done at or above target seconds', () => {
    const t = base({ type: 'timer', target: 600 });
    expect(isDoneCheckIn(t, { status: 'done', value: 600, deleted_at: null })).toBe(true);
    expect(isDoneCheckIn(t, { status: 'done', value: 599, deleted_at: null })).toBe(false);
  });
  it('timer without target is done when status done', () => {
    expect(isDoneCheckIn(base({ type: 'timer', target: null }), done())).toBe(true);
  });
  it('a skip/freeze/slip row with a value is never done', () => {
    expect(isDoneCheckIn(base({ type: 'count', target: 3 }), { status: 'skip', value: 5, deleted_at: null })).toBe(false);
    expect(isDone(base({ type: 'count', target: 3 }), { status: 'done', value: 3, deleted_at: null })).toBe(true);
  });
});
