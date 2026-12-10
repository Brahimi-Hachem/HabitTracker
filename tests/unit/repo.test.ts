import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addDays, logicalDay } from '../../src/domain/daybound';
import { db } from '../../src/db/schema';
import { trashDaysLeft } from '../../src/domain/trash';
import {
  checkInId, createCategory, createHabit, deleteCategory, deleteHabit, emptyTrash, initRepo, reorderHabits, restoreHabit, setCheck, setCount, setNote,
  setHabitArchived, updateHabit, updateSettings, ValidationError, type HabitInput,
} from '../../src/db/repo';

const today = () => logicalDay(new Date(), 0);
const input = (over: Partial<HabitInput> = {}): HabitInput => ({
  name: 'Read', type: 'check', target: null, unit: null, schedule_type: 'daily', schedule_days: null,
  schedule_n: null, start_date: addDays(today(), -10), category_id: null, color: '#2f7d6d', icon: 'book', notes: null,
  ...over,
});

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()));
  await initRepo();
});

describe('habit validation', () => {
  it('empty name is rejected and nothing is saved', async () => {
    await expect(createHabit(input({ name: '   ' }))).rejects.toBeInstanceOf(ValidationError);
    expect(await db.habits.count()).toBe(0);
  });

  it('count habit with target 0 or negative is rejected', async () => {
    await expect(createHabit(input({ type: 'count', target: 0, unit: 'pages' }))).rejects.toMatchObject({ fields: { target: expect.any(String) } });
    await expect(createHabit(input({ type: 'count', target: -3 }))).rejects.toBeInstanceOf(ValidationError);
    expect(await db.habits.count()).toBe(0);
  });

  it('name longer than 60 chars is rejected', async () => {
    await expect(createHabit(input({ name: 'x'.repeat(61) }))).rejects.toBeInstanceOf(ValidationError);
  });
});

describe('repo writes stamp fields and write outbox rows', () => {
  it('createHabit stamps created/updated/device and writes one outbox row', async () => {
    const h = await createHabit(input());
    const stored = await db.habits.get(h.id);
    expect(stored?.device_id).toMatch(/^[0-9a-f-]{36}$/);
    expect(stored?.updated_at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    const rows = await db.outbox.filter((r) => r.record_id === h.id).toArray();
    expect(rows).toHaveLength(1);
    expect(rows[0].table).toBe('habits');
  });

  it('repeated writes to one record keep a single outbox row (upsert)', async () => {
    const h = await createHabit(input());
    await updateHabit(h.id, { name: 'Read more' });
    await setHabitArchived(h.id, true);
    expect(await db.outbox.where('[table+record_id]').equals(['habits', h.id]).count()).toBe(1);
  });

  it('check-in: one row per (habit, date) with deterministic id, undo soft-deletes, re-check reuses row', async () => {
    const h = await createHabit(input());
    await setCheck(h.id, today(), true);
    await setCheck(h.id, today(), false);
    await setCheck(h.id, today(), true);
    const rows = await db.check_ins.where('[habit_id+date]').equals([h.id, today()]).toArray();
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe(checkInId(h.id, today()));
    expect(rows[0].deleted_at).toBeNull();
    expect(rows[0].status).toBe('done');
    expect(await db.outbox.where('[table+record_id]').equals(['check_ins', rows[0].id]).count()).toBe(1);
  });

  it('count value cannot go below 0; value above target is allowed', async () => {
    const h = await createHabit(input({ type: 'count', target: 8, unit: 'glasses' }));
    await expect(setCount(h.id, today(), -1)).rejects.toBeInstanceOf(ValidationError);
    await setCount(h.id, today(), 12);
    expect((await db.check_ins.get(checkInId(h.id, today())))?.value).toBe(12);
  });

  it('check-in before start date is rejected; future date is rejected', async () => {
    const h = await createHabit(input({ start_date: addDays(today(), -2) }));
    await expect(setCheck(h.id, addDays(today(), -3), true)).rejects.toBeInstanceOf(ValidationError);
    await expect(setCheck(h.id, addDays(today(), 1), true)).rejects.toBeInstanceOf(ValidationError);
    expect(await db.check_ins.count()).toBe(0);
  });

  it('note max 280 chars; note on an unchecked day is kept when checked later', async () => {
    const h = await createHabit(input());
    await expect(setNote(h.id, today(), 'a'.repeat(281))).rejects.toBeInstanceOf(ValidationError);
    await setNote(h.id, today(), 'slow start');
    await setCheck(h.id, today(), true);
    expect((await db.check_ins.get(checkInId(h.id, today())))?.note).toBe('slow start');
  });

  it('archive hides nothing in storage but flags archived_at; restore clears it', async () => {
    const h = await createHabit(input());
    await setHabitArchived(h.id, true);
    expect((await db.habits.get(h.id))?.archived_at).not.toBeNull();
    await setHabitArchived(h.id, false);
    expect((await db.habits.get(h.id))?.archived_at).toBeNull();
  });

  it('reorderHabits persists order', async () => {
    const a = await createHabit(input({ name: 'A' }));
    const b = await createHabit(input({ name: 'B' }));
    await reorderHabits([b.id, a.id]);
    expect((await db.habits.get(b.id))?.position).toBe(1);
    expect((await db.habits.get(a.id))?.position).toBe(2);
  });

  it('deleting a category moves its habits to None and keeps them', async () => {
    const c = await createCategory('Health', '#3f8f5b');
    const h = await createHabit(input({ category_id: c.id }));
    await deleteCategory(c.id);
    expect((await db.categories.get(c.id))?.deleted_at).not.toBeNull();
    expect((await db.habits.get(h.id))?.category_id).toBeNull();
    expect(await db.habits.count()).toBe(1);
  });

  it('default week_start is saturday; sun and mon accepted', async () => {
    expect((await db.settings.get('singleton'))?.week_start).toBe('sat');
    expect((await updateSettings({ week_start: 'mon' })).week_start).toBe('mon');
    expect((await updateSettings({ week_start: 'sun' })).week_start).toBe('sun');
    await expect(updateSettings({ week_start: 'tue' as never })).rejects.toBeInstanceOf(ValidationError);
  });

  it('settings: day_start_hour must be 0-6', async () => {
    await expect(updateSettings({ day_start_hour: 7 })).rejects.toBeInstanceOf(ValidationError);
    const s = await updateSettings({ day_start_hour: 4 });
    expect(s.day_start_hour).toBe(4);
    expect(s.trash_days).toBe(30);
    expect(s.freeze_allowance_per_month).toBe(2);
  });
});

describe('schedule change keeps past check-ins (BUG-02)', () => {
  it('daily -> weekdays: past Saturday check-in is kept, not deleted', async () => {
    const start = addDays(today(), -10);
    const h = await createHabit(input({ start_date: start }));
    const sat = addDays(today(), -5);
    await setCheck(h.id, sat, true);
    // Weekdays that exclude the day of "sat" so it is no longer scheduled.
    const dow = new Date(`${sat}T00:00:00Z`).getUTCDay();
    await updateHabit(h.id, { schedule_type: 'weekdays', schedule_days: [(dow + 1) % 7] });
    const row = await db.check_ins.get(checkInId(h.id, sat));
    expect(row?.deleted_at).toBeNull();
    expect(row?.status).toBe('done');
  });
});

describe('delete, restore and trash (spec 4)', () => {
  it('delete tombstones the habit and its active check-ins; restore brings back those only', async () => {
    const h = await createHabit(input());
    await setCheck(h.id, addDays(today(), -1), true);
    await setCheck(h.id, today(), true);
    await setCheck(h.id, addDays(today(), -1), false); // undone earlier, stays undone
    await deleteHabit(h.id);
    expect((await db.habits.get(h.id))?.deleted_at).not.toBeNull();
    expect((await db.check_ins.get(checkInId(h.id, today())))?.deleted_at).not.toBeNull();
    await restoreHabit(h.id);
    expect((await db.habits.get(h.id))?.deleted_at).toBeNull();
    expect((await db.check_ins.get(checkInId(h.id, today())))?.deleted_at).toBeNull();
    expect((await db.check_ins.get(checkInId(h.id, addDays(today(), -1))))?.deleted_at).not.toBeNull();
  });

  it('restore is refused for a habit that is not in Trash', async () => {
    const h = await createHabit(input());
    await expect(restoreHabit(h.id)).rejects.toThrow(/not in the Trash/);
  });

  it('empty trash drops items off the list but keeps the tombstone', async () => {
    const h = await createHabit(input());
    await deleteHabit(h.id);
    expect(await emptyTrash()).toBe(1);
    const row = await db.habits.get(h.id);
    expect(row?.deleted_at).not.toBeNull();
    expect(trashDaysLeft(row?.deleted_at ?? null, 30, Date.now())).toBeNull();
  });
});

describe('delete/restore with identical clock readings (regression)', () => {
  afterEach(() => vi.useRealTimers());

  it('an earlier undo stays undone even when delete and undo share a millisecond', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-10T18:00:00.000Z'));
    const h = await createHabit(input());
    await setCheck(h.id, addDays(today(), -1), true);
    await setCheck(h.id, addDays(today(), -1), false);
    await deleteHabit(h.id); // same frozen clock as the undo above
    await restoreHabit(h.id);
    expect((await db.check_ins.get(checkInId(h.id, addDays(today(), -1))))?.deleted_at).not.toBeNull();
  });
});
