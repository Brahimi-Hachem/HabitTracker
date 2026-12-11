// Habit reminder logic: local reminder time per user timezone, schedule, done/skip suppression, archive, DST.
import { describe, expect, it } from 'vitest';
import { dueHabitReminders, reminderMessage, type CheckRow, type HabitRow, type UserPrefs } from '../../supabase/functions/send-reminders/due';

const habit = (over: Partial<HabitRow> = {}): HabitRow => ({
  id: 'h1', user_id: 'u1', name: 'Read', schedule_type: 'daily', schedule_days: null, schedule_n: null,
  start_date: '2026-12-01', reminder_time: '07:30', archived_at: null, deleted_at: null, ...over,
});
const prefs = (over: Partial<UserPrefs> = {}): UserPrefs => ({ user_id: 'u1', timezone: 'Africa/Algiers', day_start_hour: 0, ...over });
const check = (over: Partial<CheckRow> = {}): CheckRow => ({ habit_id: 'h1', date: '2026-12-10', status: 'done', deleted_at: null, ...over });
const at = (iso: string) => Date.parse(iso);

describe('habit reminders', () => {
  it('fires at the user local time (Algiers 07:30 = 06:30Z) in the window', () => {
    const r = dueHabitReminders([habit()], [], [prefs()], at('2026-12-10T06:30:20Z'));
    expect(r).toHaveLength(1);
    expect(r[0].kind).toBe('habit');
    expect(r[0].fire_at).toBe('2026-12-10T06:30:00.000Z');
    expect(r[0].key).toBe('h1|2026-12-10T06:30:00.000Z');
    expect(reminderMessage(r[0]).body).toBe('Habit reminder at 07:30');
    expect(dueHabitReminders([habit()], [], [prefs()], at('2026-12-10T06:20:00Z'))).toHaveLength(0);
  });

  it('no timezone set means UTC', () => {
    const r = dueHabitReminders([habit({ reminder_time: '09:00' })], [], [prefs({ timezone: null })], at('2026-12-10T09:00:10Z'));
    expect(r).toHaveLength(1);
  });

  it('a done, skipped or frozen check for that day suppresses it; a deleted check does not', () => {
    const now = at('2026-12-10T06:30:20Z');
    for (const status of ['done', 'skip', 'freeze']) {
      expect(dueHabitReminders([habit()], [check({ status })], [prefs()], now)).toHaveLength(0);
    }
    expect(dueHabitReminders([habit()], [check({ deleted_at: '2026-12-10T07:00:00.000Z' })], [prefs()], now)).toHaveLength(1);
  });

  it('weekdays: only on the listed days (0 = Sunday, so 1,3,5 = Mon, Wed, Fri)', () => {
    const h = habit({ schedule_type: 'weekdays', schedule_days: [1, 3, 5] });
    // 2026-12-10 is a Thursday: not scheduled. 2026-12-11 is a Friday: scheduled.
    expect(dueHabitReminders([h], [], [prefs()], at('2026-12-10T06:30:20Z'))).toHaveLength(0);
    expect(dueHabitReminders([h], [], [prefs()], at('2026-12-11T06:30:20Z'))).toHaveLength(1);
  });

  it('every_n_days counts from start_date', () => {
    const h = habit({ schedule_type: 'every_n_days', schedule_n: 3, start_date: '2026-12-01' });
    // 2026-12-10 is 9 days after start (divisible by 3); 2026-12-11 is 10 days after (not).
    expect(dueHabitReminders([h], [], [prefs()], at('2026-12-10T06:30:20Z'))).toHaveLength(1);
    expect(dueHabitReminders([h], [], [prefs()], at('2026-12-11T06:30:20Z'))).toHaveLength(0);
  });

  it('per_week and per_month get no reminder (no fixed day)', () => {
    expect(dueHabitReminders([habit({ schedule_type: 'per_week', schedule_days: null })], [], [prefs()], at('2026-12-10T06:30:20Z'))).toHaveLength(0);
  });

  it('not before start_date', () => {
    expect(dueHabitReminders([habit({ start_date: '2026-12-20' })], [], [prefs()], at('2026-12-10T06:30:20Z'))).toHaveLength(0);
  });

  it('archived, deleted or badly formatted reminder time never fires', () => {
    const now = at('2026-12-10T06:30:20Z');
    expect(dueHabitReminders([habit({ archived_at: '2026-12-01T00:00:00.000Z' })], [], [prefs()], now)).toHaveLength(0);
    expect(dueHabitReminders([habit({ deleted_at: '2026-12-01T00:00:00.000Z' })], [], [prefs()], now)).toHaveLength(0);
    expect(dueHabitReminders([habit({ reminder_time: '7:30am' })], [], [prefs()], now)).toHaveLength(0);
  });

  it('day start hour: a 02:00 reminder belongs to the previous logical day, so a done check there suppresses it', () => {
    const h = habit({ reminder_time: '02:00' });
    const p = prefs({ timezone: 'UTC', day_start_hour: 4 });
    const now = at('2026-12-11T02:00:20Z');
    expect(dueHabitReminders([h], [], [p], now)).toHaveLength(1);
    expect(dueHabitReminders([h], [check({ date: '2026-12-10' })], [p], now)).toHaveLength(0);
  });

  it('DST: 08:00 New York is 12:00Z in summer time', () => {
    const h = habit({ reminder_time: '08:00', schedule_type: 'daily' });
    const p = prefs({ timezone: 'America/New_York' });
    const r = dueHabitReminders([h], [], [p], at('2027-03-14T11:59:50Z'));
    expect(r).toHaveLength(1);
    expect(r[0].fire_at).toBe('2027-03-14T12:00:00.000Z');
  });
});
