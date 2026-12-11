import { beforeEach, describe, expect, it } from 'vitest';
import { addDays, logicalDay } from '../../src/domain/daybound';
import { db } from '../../src/db/schema';
import {
  addTimerSeconds, createHabit, initRepo, setStatus, updateSettings, validateHabit, ValidationError, type HabitInput,
} from '../../src/db/repo';

const today = () => logicalDay(new Date(), 0);
const input = (over: Partial<HabitInput> = {}): HabitInput => ({
  name: 'Read', type: 'check', target: null, unit: null, schedule_type: 'daily', schedule_days: null,
  schedule_n: null, start_date: addDays(today(), -10), category_id: null, color: '#2f7d6d', icon: 'book', notes: null,
  ...over,
});
const ok = (over: Partial<HabitInput>) => expect(validateHabit(input(over))).toEqual({});

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()));
  await initRepo();
});

describe('v1.2 habit validation', () => {
  it('accepts quit, timer, per_week, per_month, every_n_days', () => {
    ok({ kind: 'quit' });
    ok({ type: 'timer', target: 600 });
    ok({ type: 'timer', target: null });
    ok({ schedule_type: 'per_week', schedule_n: 3 });
    ok({ schedule_type: 'per_month', schedule_n: 12 });
    ok({ schedule_type: 'every_n_days', schedule_n: 2 });
  });

  it('rejects out-of-range schedule counts', () => {
    expect(validateHabit(input({ schedule_type: 'per_week', schedule_n: 8 })).schedule_n).toBeTruthy();
    expect(validateHabit(input({ schedule_type: 'per_week', schedule_n: 0 })).schedule_n).toBeTruthy();
    expect(validateHabit(input({ schedule_type: 'per_month', schedule_n: 32 })).schedule_n).toBeTruthy();
    expect(validateHabit(input({ schedule_type: 'every_n_days', schedule_n: 0 })).schedule_n).toBeTruthy();
    expect(validateHabit(input({ schedule_type: 'every_n_days', schedule_n: null })).schedule_n).toBeTruthy();
  });

  it('quit habits are yes/no only; timer target must be whole seconds', () => {
    expect(validateHabit(input({ kind: 'quit', type: 'count', target: 3 })).type).toBeTruthy();
    expect(validateHabit(input({ type: 'timer', target: 1.5 })).target).toBeTruthy();
  });

  it('createHabit stores kind build by default and keeps N for period schedules', async () => {
    const h = await createHabit(input({ schedule_type: 'per_week', schedule_n: 2 }));
    expect(h.kind).toBe('build');
    expect(h.schedule_n).toBe(2);
    const q = await createHabit(input({ name: 'No sugar', kind: 'quit' }));
    expect(q.kind).toBe('quit');
    expect(q.schedule_n).toBeNull();
  });
});

describe('setStatus (skip, freeze, slip)', () => {
  it('skip is written, then cleared by null (soft delete, same row)', async () => {
    const h = await createHabit(input());
    await setStatus(h.id, today(), 'skip');
    expect((await db.check_ins.toArray())[0]).toMatchObject({ status: 'skip', deleted_at: null });
    await setStatus(h.id, today(), null);
    const rows = await db.check_ins.toArray();
    expect(rows).toHaveLength(1);
    expect(rows[0].deleted_at).not.toBeNull();
  });

  it('writes an outbox row for every status write', async () => {
    const h = await createHabit(input());
    await setStatus(h.id, today(), 'skip');
    const out = await db.outbox.where('table').equals('check_ins').toArray();
    expect(out).toHaveLength(1);
  });

  it('null never clears a done row', async () => {
    const h = await createHabit(input());
    await db.check_ins.put({
      id: 'x', habit_id: h.id, date: today(), status: 'done', value: null, note: null,
      created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-01T00:00:00.000Z', deleted_at: null, device_id: 'd',
    });
    await setStatus(h.id, today(), null);
    expect((await db.check_ins.get('x'))?.deleted_at).toBeNull();
  });

  it('slip only on quit habits', async () => {
    const build = await createHabit(input());
    await expect(setStatus(build.id, today(), 'slip')).rejects.toBeInstanceOf(ValidationError);
    const quit = await createHabit(input({ name: 'No sugar', kind: 'quit' }));
    await setStatus(quit.id, today(), 'slip', 'cake at work');
    expect(await db.check_ins.where('habit_id').equals(quit.id).first()).toMatchObject({ status: 'slip', note: 'cake at work' });
  });

  it('slip note over 280 chars is rejected', async () => {
    const quit = await createHabit(input({ kind: 'quit' }));
    await expect(setStatus(quit.id, today(), 'slip', 'x'.repeat(281))).rejects.toBeInstanceOf(ValidationError);
  });

  it('freeze allowance: default 2 per month across habits, then refused', async () => {
    const a = await createHabit(input({ name: 'A' }));
    const b = await createHabit(input({ name: 'B' }));
    const c = await createHabit(input({ name: 'C' }));
    await setStatus(a.id, today(), 'freeze');
    await setStatus(b.id, today(), 'freeze');
    await expect(setStatus(c.id, today(), 'freeze')).rejects.toBeInstanceOf(ValidationError);
    // Re-freezing an already frozen day costs nothing.
    await expect(setStatus(a.id, today(), 'freeze')).resolves.toBeUndefined();
  });

  it('freeze allowance setting is used (0 blocks all freezes)', async () => {
    const a = await createHabit(input({ name: 'A' }));
    await updateSettings({ freeze_allowance_per_month: 0 });
    await expect(setStatus(a.id, today(), 'freeze')).rejects.toBeInstanceOf(ValidationError);
    await expect(setStatus(a.id, today(), 'skip')).resolves.toBeUndefined();
  });

  it('freeze allowance setting is range-checked', async () => {
    await expect(updateSettings({ freeze_allowance_per_month: -1 })).rejects.toBeInstanceOf(ValidationError);
    await expect(updateSettings({ freeze_allowance_per_month: 32 })).rejects.toBeInstanceOf(ValidationError);
  });
});

describe('addTimerSeconds', () => {
  it('accumulates run seconds on one day row', async () => {
    const t = await createHabit(input({ name: 'Study', type: 'timer', target: 600 }));
    expect(await addTimerSeconds(t.id, today(), 300)).toBe(300);
    expect(await addTimerSeconds(t.id, today(), 360)).toBe(660);
    const rows = await db.check_ins.where('habit_id').equals(t.id).toArray();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: 'done', value: 660 });
  });

  it('rejects zero and non-timer habits', async () => {
    const t = await createHabit(input({ name: 'Study', type: 'timer', target: 600 }));
    await expect(addTimerSeconds(t.id, today(), 0)).rejects.toBeInstanceOf(ValidationError);
    const c = await createHabit(input({ name: 'Plain' }));
    await expect(addTimerSeconds(c.id, today(), 30)).rejects.toThrow('Not a timer habit.');
  });
});
