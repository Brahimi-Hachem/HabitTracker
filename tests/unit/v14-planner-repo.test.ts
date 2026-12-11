import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../../src/db/schema';
import {
  createPlannerEvent, deletePlannerEvent, initRepo, updatePlannerEvent, ValidationError, type PlannerEventInput,
} from '../../src/db/repo';

const base = (over: Partial<PlannerEventInput> = {}): PlannerEventInput => ({
  title: '  Dentist  ', start_at: '2026-12-10T13:00:00.000Z', end_at: '2026-12-10T14:00:00.000Z',
  timezone: 'Africa/Algiers', all_day: false, recurrence: 'none', reminder_minutes_before: [60, 10, 10],
  location: '  Clinic ', notes: '  ', color: '#3b6fb5', ...over,
});

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()));
  await initRepo();
});

describe('planner events repo', () => {
  it('creates a trimmed, de-duplicated event and queues it for sync', async () => {
    const ev = await createPlannerEvent(base());
    expect(ev.title).toBe('Dentist');
    expect(ev.location).toBe('Clinic');
    expect(ev.notes).toBeNull();
    expect(ev.reminder_minutes_before).toEqual([10, 60]);
    expect((await db.outbox.toArray()).some((o) => o.table === 'planner_events' && o.record_id === ev.id)).toBe(true);
  });

  it('rejects bad input with field errors', async () => {
    await expect(createPlannerEvent(base({ title: ' ' }))).rejects.toMatchObject({ fields: { title: expect.any(String) } });
    await expect(createPlannerEvent(base({ end_at: '2026-12-10T12:00:00.000Z' }))).rejects.toBeInstanceOf(ValidationError);
    await expect(createPlannerEvent(base({ reminder_minutes_before: [-1] }))).rejects.toMatchObject({ fields: { reminder_minutes_before: expect.any(String) } });
    await expect(createPlannerEvent(base({ color: 'red' }))).rejects.toMatchObject({ fields: { color: expect.any(String) } });
    await expect(createPlannerEvent(base({ recurrence: 'yearly' as never }))).rejects.toMatchObject({ fields: { recurrence: expect.any(String) } });
  });

  it('updates keep untouched fields and soft delete keeps the row', async () => {
    const ev = await createPlannerEvent(base());
    const upd = await updatePlannerEvent(ev.id, { recurrence: 'weekly' });
    expect(upd.recurrence).toBe('weekly');
    expect(upd.title).toBe('Dentist');
    const del = await deletePlannerEvent(ev.id);
    expect(del.deleted_at).not.toBeNull();
    expect(await db.planner_events.get(ev.id)).toBeDefined();
    await expect(updatePlannerEvent(ev.id, { title: 'x' })).rejects.toThrow('Event not found.');
  });
});
