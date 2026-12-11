import { describe, expect, it } from 'vitest';
import { completion, dayStatus, dayTallies, heatLevel, monthlyTrend, weekdayBreakdown, weeklyTrend, yearGrid, type IdHabit } from '../../src/domain/stats';
import type { CheckLike, HabitLike } from '../../src/domain/streaks';
import { canSetFreeze, freezesRemaining, freezesUsedInMonth, type FreezeRow } from '../../src/domain/freeze';
import { elapsedSeconds, formatTimer, parseRunningTimer, timerReached } from '../../src/domain/timer';
import { buildCsvRows, checkInsToCsv, escapeCsvField, neutraliseFormula, type CsvSourceCheck, type CsvSourceHabit } from '../../src/domain/csv';

const TODAY = '2026-12-10';
const done = (): CheckLike => ({ status: 'done', value: null, deleted_at: null });
const st = (status: CheckLike['status']): CheckLike => ({ status, value: null, deleted_at: null });
const habit = (id: string, over: Partial<IdHabit> = {}): IdHabit => ({
  id, type: 'check', target: null, schedule_type: 'daily', schedule_days: null, schedule_n: null, start_date: '2026-12-01', ...over,
});

describe('completion', () => {
  it('excludes skip days from numerator and denominator', () => {
    const cs = new Map<string, CheckLike>([['2026-12-02', st('skip')]]);
    for (const d of [1, 3, 4]) cs.set(`2026-12-0${d}`, done());
    // 1,3,4 done; 2 skipped (excluded)
    expect(completion(habit('a'), cs, '2026-12-01', '2026-12-04')).toEqual({ done: 3, due: 3, pct: 100 });
  });

  it('X per week: units = min(done, X) over target per week touched', () => {
    const h = habit('w', { schedule_type: 'per_week', schedule_n: 2, start_date: '2026-11-21' });
    const cs = new Map<string, CheckLike>([
      ['2026-11-21', done()], ['2026-11-22', done()], ['2026-11-28', done()], ['2026-12-06', done()], ['2026-12-07', done()],
    ]);
    expect(completion(h, cs, '2026-11-21', TODAY, 'sat')).toEqual({ done: 5, due: 6, pct: 83 });
  });

  it('quit habit: clean days / due days, slips are misses', () => {
    const h = habit('q', { kind: 'quit' });
    const cs = new Map<string, CheckLike>([['2026-12-05', st('slip')]]);
    expect(completion(h, cs, '2026-12-01', TODAY)).toEqual({ done: 9, due: 10, pct: 90 });
  });

  it('empty range gives null pct', () => {
    expect(completion(habit('a'), new Map(), '2026-12-05', '2026-12-04').pct).toBeNull();
  });
});

describe('dayStatus for quit and period habits', () => {
  it('quit: slip shows missed, clean shows done', () => {
    const h: HabitLike = { ...habit('q'), kind: 'quit' };
    expect(dayStatus(h, st('slip'), '2026-12-05', TODAY)).toBe('missed');
    expect(dayStatus(h, undefined, '2026-12-06', TODAY)).toBe('done');
  });
  it('period habit: only done or excused show, rest is off', () => {
    const h: HabitLike = { ...habit('p'), schedule_type: 'per_week', schedule_n: 2 };
    expect(dayStatus(h, undefined, '2026-12-06', TODAY)).toBe('off');
    expect(dayStatus(h, done(), '2026-12-06', TODAY)).toBe('done');
  });
});

describe('heatmap and trends', () => {
  it('dayTallies: period habits count only done days', () => {
    const h = habit('p', { schedule_type: 'per_week', schedule_n: 3, start_date: '2026-12-01' });
    const m = new Map([['p', new Map<string, CheckLike>([['2026-12-02', done()]])]]);
    const t = dayTallies([h], m, '2026-12-01', TODAY);
    expect([...t.entries()]).toEqual([['2026-12-02', { done: 1, due: 1 }]]);
  });

  it('dayTallies: excused days are not counted', () => {
    const h = habit('a');
    const m = new Map([['a', new Map<string, CheckLike>([['2026-12-01', st('freeze')], ['2026-12-02', done()]])]]);
    const t = dayTallies([h], m, '2026-12-01', '2026-12-02');
    expect(t.get('2026-12-01')).toBeUndefined();
    expect(t.get('2026-12-02')).toEqual({ done: 1, due: 1 });
  });

  it('heatLevel maps ratios to 0-4 and null when nothing was due', () => {
    expect(heatLevel(undefined)).toBeNull();
    expect(heatLevel({ done: 0, due: 2 })).toBe(0);
    expect(heatLevel({ done: 1, due: 4 })).toBe(1);
    expect(heatLevel({ done: 2, due: 4 })).toBe(2);
    expect(heatLevel({ done: 3, due: 4 })).toBe(3);
    expect(heatLevel({ done: 4, due: 4 })).toBe(4);
  });

  it('yearGrid: Saturday start puts 1 Jan on row 5 (Thursday), hides days after today', () => {
    const cols = yearGrid(2026, TODAY, 'sat');
    expect(cols[0][5]).toBe('2026-01-01');
    expect(cols[0][0]).toBeNull(); // 27 Dec 2025 is outside the year
    const flat = cols.flat().filter((d): d is string => !!d);
    expect(flat[flat.length - 1]).toBe(TODAY);
    expect(flat.length).toBe(344); // 1 Jan .. 10 Dec 2026
  });

  it('weeklyTrend ends with the current week (ending today)', () => {
    const t = weeklyTrend([habit('a')], new Map(), TODAY, 3, 'sat');
    expect(t).toHaveLength(3);
    expect(t[2]).toEqual({ start: '2026-12-05', end: TODAY, pct: 0 });
  });

  it('monthlyTrend ends with the current month', () => {
    const t = monthlyTrend([habit('a')], new Map(), TODAY, 2, 'sat');
    expect(t[1]).toEqual({ start: '2026-12-01', end: TODAY, pct: 0 });
    expect(t[0].start).toBe('2026-11-01');
    expect(t[0].end).toBe('2026-11-30');
  });

  it('weekdayBreakdown sums due days per weekday (0 = Sunday)', () => {
    // 2026-12-01 is a Tuesday (dow 2). Done on that Tuesday only.
    const rows = weekdayBreakdown(habit('a'), new Map([['a', new Map([['2026-12-01', done()]])]]), '2026-12-01', '2026-12-08');
    expect(rows[2]).toEqual({ dow: 2, done: 1, due: 2, pct: 50 });
    expect(rows[3]).toEqual({ dow: 3, done: 0, due: 1, pct: 0 });
  });
});

describe('freeze allowance', () => {
  const row = (date: string, status: CheckLike['status'] = 'freeze', deleted_at: string | null = null): FreezeRow => ({
    date, status, value: null, deleted_at,
  });

  it('counts active freeze rows in the same calendar month across habits', () => {
    const rows = [row('2026-12-01'), row('2026-12-09'), row('2026-11-30'), row('2026-12-03', 'skip'), row('2026-12-04', 'freeze', '2026-12-04T00:00:00.000Z')];
    expect(freezesUsedInMonth(rows, TODAY)).toBe(2);
  });

  it('allowance resets on the 1st of the next month', () => {
    const rows = [row('2026-12-01'), row('2026-12-02')];
    expect(freezesRemaining(2, rows, TODAY)).toBe(0);
    expect(freezesRemaining(2, rows, '2027-01-01')).toBe(2);
  });

  it('button disabled when allowance is used up', () => {
    const rows = [row('2026-12-01'), row('2026-12-02')];
    expect(canSetFreeze(rows, '2026-12-05', 2, null)).toBe(false);
  });

  it('re-freezing a day that is already frozen costs nothing', () => {
    const rows = [row('2026-12-01'), row('2026-12-02')];
    expect(canSetFreeze(rows, '2026-12-02', 2, 'freeze')).toBe(true);
  });

  it('a lowered allowance never goes negative', () => {
    expect(freezesRemaining(0, [row('2026-12-01')], TODAY)).toBe(0);
  });
});

describe('timer habits', () => {
  it('elapsed seconds from the stored start, never negative', () => {
    expect(elapsedSeconds(1_000, 61_500)).toBe(60);
    expect(elapsedSeconds(5_000, 1_000)).toBe(0);
  });
  it('target reached at or above target seconds', () => {
    expect(timerReached(600, 599)).toBe(false);
    expect(timerReached(600, 600)).toBe(true);
    expect(timerReached(null, 9999)).toBe(false);
  });
  it('formats m:ss and h:mm:ss', () => {
    expect(formatTimer(65)).toBe('1:05');
    expect(formatTimer(3725)).toBe('1:02:05');
  });
  it('restores a running timer from storage and drops bad data', () => {
    expect(parseRunningTimer(JSON.stringify({ habitId: 'a', date: '2026-12-10', startedAt: 123 }))).toEqual({ habitId: 'a', date: '2026-12-10', startedAt: 123 });
    expect(parseRunningTimer('not json')).toBeNull();
    expect(parseRunningTimer(JSON.stringify({ habitId: 'a' }))).toBeNull();
    expect(parseRunningTimer(null)).toBeNull();
  });
});

describe('CSV export', () => {
  const H: CsvSourceHabit[] = [
    { id: 'h1', name: 'Read, daily', deleted_at: null },
    { id: 'h2', name: 'Water', deleted_at: null },
    { id: 'h3', name: 'Gone', deleted_at: '2026-12-02T00:00:00.000Z' },
  ];
  const C = (habit_id: string, date: string, status = 'done', value: number | null = null, note: string | null = null, deleted_at: string | null = null): CsvSourceCheck =>
    ({ habit_id, date, status, value, note, deleted_at });

  it('starts with a UTF-8 BOM and the header, CRLF endings', () => {
    const csv = checkInsToCsv(H, []);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv.slice(1)).toBe('date,habit,value,status,note\r\n');
  });

  it('one row per active check-in, sorted by date then habit', () => {
    const csv = checkInsToCsv(H, [C('h2', '2026-12-02'), C('h1', '2026-12-02', 'done', 12), C('h1', '2026-12-01')]);
    const lines = csv.slice(1).split('\r\n').filter(Boolean);
    expect(lines).toEqual([
      'date,habit,value,status,note',
      '2026-12-01,"Read, daily",,done,',
      '2026-12-02,"Read, daily",12,done,',
      '2026-12-02,Water,,done,',
    ]);
  });

  it('skips tombstones, deleted habits and orphan check-ins', () => {
    const rows = buildCsvRows(H, [
      C('h1', '2026-12-01', 'done', null, null, '2026-12-03T00:00:00.000Z'),
      C('h3', '2026-12-01'),
      C('nope', '2026-12-01'),
      C('h2', '2026-12-04', 'slip'),
    ]);
    expect(rows).toEqual([{ date: '2026-12-04', habit: 'Water', value: null, status: 'slip', note: null }]);
  });

  it('escapes quotes, commas and newlines', () => {
    expect(escapeCsvField('say "hi", now')).toBe('"say ""hi"", now"');
    expect(escapeCsvField('line1\nline2')).toBe('"line1\nline2"');
  });

  it('neutralises spreadsheet formulas in text fields', () => {
    expect(neutraliseFormula('=SUM(A1:A2)')).toBe("'=SUM(A1:A2)");
    expect(escapeCsvField('+1 call')).toBe("'+1 call");
    expect(escapeCsvField('normal')).toBe('normal');
  });

  it('numbers and null values', () => {
    expect(escapeCsvField(0)).toBe('0');
    expect(escapeCsvField(null)).toBe('');
  });
});
