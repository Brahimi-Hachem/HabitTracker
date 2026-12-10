import { describe, expect, it } from 'vitest';
import { addDays, dayOfWeek, diffDays, logicalDay, monthStartOf, weekStartOf } from '../../src/domain/daybound';

describe('logicalDay (day-start hour)', () => {
  it('default 0 means local midnight', () => {
    expect(logicalDay(new Date(2026, 11, 10, 0, 0, 0), 0)).toBe('2026-12-10');
    expect(logicalDay(new Date(2026, 11, 9, 23, 59, 59), 0)).toBe('2026-12-09');
  });

  it('day_start_hour 4: 02:30 on 11 Dec belongs to 10 Dec', () => {
    expect(logicalDay(new Date(2026, 11, 11, 2, 30), 4)).toBe('2026-12-10');
  });

  it('day_start_hour 4: exactly 04:00 starts the new day', () => {
    expect(logicalDay(new Date(2026, 11, 11, 4, 0), 4)).toBe('2026-12-11');
  });

  it('crosses month and year boundaries', () => {
    expect(logicalDay(new Date(2027, 0, 1, 1, 0), 3)).toBe('2026-12-31');
  });
});

describe('calendar arithmetic (never +24 h)', () => {
  it('addDays crosses month and leap-year boundaries', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });

  it('diffDays is whole days across DST-change dates (Europe 2026-03-29, 2026-10-25)', () => {
    expect(diffDays('2026-03-28', '2026-03-30')).toBe(2);
    expect(diffDays('2026-10-24', '2026-10-26')).toBe(2);
  });

  it('dayOfWeek: 0=Sun..6=Sat', () => {
    expect(dayOfWeek('2026-12-13')).toBe(0); // Sunday
    expect(dayOfWeek('2026-12-12')).toBe(6); // Saturday
    expect(dayOfWeek('2026-12-10')).toBe(4); // Thursday
  });

  it('weekStartOf honours week_start (Saturday default, Sunday, Monday)', () => {
    // 2026-12-10 is a Thursday
    expect(weekStartOf('2026-12-10', 'sat')).toBe('2026-12-05');
    expect(weekStartOf('2026-12-05', 'sat')).toBe('2026-12-05');
    expect(weekStartOf('2026-12-04', 'sat')).toBe('2026-11-28');
    expect(weekStartOf('2026-12-10', 'sun')).toBe('2026-12-06');
    expect(weekStartOf('2026-12-06', 'sun')).toBe('2026-12-06');
    expect(weekStartOf('2026-12-10', 'mon')).toBe('2026-12-07');
    expect(weekStartOf('2026-12-13', 'mon')).toBe('2026-12-07');
  });

  it('monthStartOf', () => {
    expect(monthStartOf('2026-12-10')).toBe('2026-12-01');
  });
});
