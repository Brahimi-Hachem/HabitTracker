// Due-reminder logic for planner events: timezones, DST, recurrence, dedupe keys.
import { describe, expect, it } from 'vitest';
import { dueReminders, occurrenceStarts, reminderMessage, zonedToUtcMs, type PlannerRow } from '../../supabase/functions/send-reminders/due';

const ev = (over: Partial<PlannerRow> = {}): PlannerRow => ({
  id: 'e1', user_id: 'u1', title: 'Gym', start_at: '2026-12-10T10:00:00.000Z', end_at: null,
  timezone: 'UTC', all_day: false, recurrence: 'none', reminder_minutes_before: [15], deleted_at: null, ...over,
});
const at = (iso: string) => Date.parse(iso);

describe('one-off reminders', () => {
  it('fires lead minutes before start; inside the window only', () => {
    expect(dueReminders([ev()], at('2026-12-10T09:45:30Z'))).toHaveLength(1);
    expect(dueReminders([ev()], at('2026-12-10T09:40:00Z'))).toHaveLength(0); // too early
    expect(dueReminders([ev()], at('2026-12-10T09:50:00Z'))).toHaveLength(1); // 5 min lookback (cron jitter)
    expect(dueReminders([ev()], at('2026-12-10T09:51:00Z'))).toHaveLength(0); // too late, already sent or missed
  });

  it('deleted events and events without reminders never fire', () => {
    expect(dueReminders([ev({ deleted_at: '2026-12-09T00:00:00.000Z' })], at('2026-12-10T09:45:30Z'))).toHaveLength(0);
    expect(dueReminders([ev({ reminder_minutes_before: [] })], at('2026-12-10T09:45:30Z'))).toHaveLength(0);
  });

  it('several lead times give one reminder each; duplicate lead times give one', () => {
    const e = ev({ reminder_minutes_before: [60, 15, 15] });
    const r = dueReminders([e], at('2026-12-10T09:00:20Z'));
    expect(r.map((x) => x.fire_at)).toEqual(['2026-12-10T09:00:00.000Z']);
  });

  it('dedupe key is stable across runs and unique per occurrence', () => {
    const now = at('2026-12-10T09:45:30Z');
    const a = dueReminders([ev()], now)[0];
    const b = dueReminders([ev()], now)[0];
    expect(a.key).toBe(b.key);
    expect(a.key).toBe('e1|2026-12-10T09:45:00.000Z');
  });
});

describe('timezones', () => {
  it('converts wall time in an IANA zone (Algiers is UTC+1 all year)', () => {
    expect(new Date(zonedToUtcMs(2026, 12, 10, 9, 0, 'Africa/Algiers')).toISOString()).toBe('2026-12-10T08:00:00.000Z');
    expect(new Date(zonedToUtcMs(2026, 7, 10, 9, 0, 'Africa/Algiers')).toISOString()).toBe('2026-07-10T08:00:00.000Z');
  });

  it('daily recurrence keeps the local time; no reminder before the first occurrence', () => {
    const start = '2026-12-01T08:00:00.000Z'; // 09:00 Algiers
    const e = ev({ start_at: start, timezone: 'Africa/Algiers', recurrence: 'daily', reminder_minutes_before: [10] });
    const r = dueReminders([e], at('2026-12-10T07:52:00Z'));
    expect(r).toHaveLength(1);
    expect(r[0].occurrence_at).toBe('2026-12-10T08:00:00.000Z');
    expect(r[0].fire_at).toBe('2026-12-10T07:50:00.000Z');
    expect(dueReminders([{ ...e, start_at: '2026-12-10T08:00:00.000Z' }], at('2026-12-09T07:52:00Z'))).toHaveLength(0);
  });

  it('weekly reminder across US DST: 09:00 New York stays 09:00 local (13:00Z after DST starts)', () => {
    // 2027-03-14 is the Sunday DST starts in the US. 2027-03-07 09:00 EST = 14:00Z; 2027-03-14 09:00 EDT = 13:00Z.
    const e = ev({ start_at: '2027-03-07T14:00:00.000Z', timezone: 'America/New_York', recurrence: 'weekly', reminder_minutes_before: [0] });
    const r = dueReminders([e], at('2027-03-14T12:59:30Z'));
    expect(r).toHaveLength(1);
    expect(r[0].occurrence_at).toBe('2027-03-14T13:00:00.000Z');
    expect(dueReminders([e], at('2027-03-14T14:00:00Z'))).toHaveLength(0); // the naive 14:00Z is wrong
    expect(reminderMessage(r[0]).body).toBe('Starts at 09:00');
  });

  it('monthly on the 31st skips months that have no 31st', () => {
    const e = ev({ start_at: '2026-01-31T09:00:00.000Z', timezone: 'Africa/Algiers', recurrence: 'monthly', reminder_minutes_before: [0] });
    expect(occurrenceStarts(e, at('2026-02-28T10:00:00Z'))).not.toContain(zonedToUtcMs(2026, 2, 28, 10, 0, 'Africa/Algiers'));
    expect(dueReminders([e], at('2026-02-28T10:00:30Z'))).toHaveLength(0);
    const march = dueReminders([e], at('2026-03-31T09:00:30Z'));
    expect(march).toHaveLength(1);
    expect(march[0].occurrence_at).toBe('2026-03-31T09:00:00.000Z');
  });

  it('weekly: a later week fires again with its own key', () => {
    const e = ev({ start_at: '2026-12-03T10:00:00.000Z', recurrence: 'weekly', reminder_minutes_before: [5] });
    const w1 = dueReminders([e], at('2026-12-03T09:55:10Z'))[0];
    const w2 = dueReminders([e], at('2026-12-10T09:55:10Z'))[0];
    expect(w1.key).not.toBe(w2.key);
  });
});
