// Export/import round trip for the v1.4+ tables. Built-in foods and push subscriptions never leave the device.
import { beforeEach, describe, expect, it } from 'vitest';
import { buildExport, parseExport } from '../../src/db/export-import';
import { db } from '../../src/db/schema';
import { importBundle, initRepo } from '../../src/db/repo';

const TS = '2026-12-10T10:00:00.000Z';
const base = { created_at: TS, updated_at: TS, deleted_at: null, device_id: 'phone' };
const F = '10000000-0000-4000-8000-000000000001';
const SEED = 'seed-chorba';

async function wipe() {
  await Promise.all(db.tables.map((t) => t.clear()));
}

async function seedModules() {
  await db.foods.bulkPut([
    { ...base, id: F, name: 'Chorba bowl', kcal_per_serving: 250, serving_label: 'bowl', protein_g: 12, carbs_g: null, fat_g: null, is_builtin: false, favorite: true, last_used_at: null },
    { ...base, id: SEED, device_id: 'seed', name: 'Chorba', kcal_per_serving: 250, serving_label: 'bowl', protein_g: null, carbs_g: null, fat_g: null, is_builtin: true, favorite: false, last_used_at: null },
  ]);
  await db.food_entries.put({ ...base, id: '20000000-0000-4000-8000-000000000001', date: '2026-12-10', meal: 'lunch', food_id: F, name: 'Chorba bowl', servings: 1, kcal: 250, protein_g: 12, carbs_g: null, fat_g: null, source: 'manual' });
  await db.workouts.put({ ...base, id: '30000000-0000-4000-8000-000000000001', date: '2026-12-10', type: 'walk', duration_min: 30, kcal: null, notes: null });
  await db.weights.put({ ...base, id: '40000000-0000-4000-8000-000000000001', date: '2026-12-10', kg: 82.4 });
  await db.notes.put({ ...base, id: '50000000-0000-4000-8000-000000000001', title: 'Why', body: '**calm**', date: null, habit_id: null, pinned: true });
  await db.urges.put({ ...base, id: '60000000-0000-4000-8000-000000000001', habit_id: '70000000-0000-4000-8000-000000000001', at: TS, outcome: 'resisted', trigger: 'stress', intensity: 3, note: null });
  await db.planner_events.put({ ...base, id: '80000000-0000-4000-8000-000000000001', title: 'Gym', start_at: TS, end_at: null, timezone: 'Africa/Algiers', all_day: false, recurrence: 'weekly', reminder_minutes_before: [15], location: null, notes: null, color: '#2f7d6d' });
  await db.push_subscriptions.put({ ...base, id: '90000000-0000-4000-8000-000000000001', endpoint: 'https://push.example.test/x', p256dh: 'k', auth: 'a', device_label: 'phone' });
}

beforeEach(async () => {
  await wipe();
  await initRepo();
});

describe('export/import of v1.4+ modules', () => {
  it('exports custom foods and all user module rows, but not built-ins or push subscriptions', async () => {
    await seedModules();
    const file = await buildExport();
    expect(file.schema_version).toBe(2);
    expect(file.data.foods?.map((f) => f.id)).toEqual([F]);
    expect(file.data.food_entries).toHaveLength(1);
    expect(file.data.workouts).toHaveLength(1);
    expect(file.data.weights).toHaveLength(1);
    expect(file.data.notes).toHaveLength(1);
    expect(file.data.urges).toHaveLength(1);
    expect(file.data.planner_events).toHaveLength(1);
    expect(JSON.stringify(file)).not.toContain('push.example.test');
  });

  it('round trip into a clean profile restores every module row', async () => {
    await seedModules();
    const text = JSON.stringify(await buildExport());
    await wipe();
    await initRepo();
    const counts = await importBundle(parseExport(text));
    expect(counts.applied).toBeGreaterThan(0);
    expect(await db.foods.get(F)).toMatchObject({ name: 'Chorba bowl', favorite: true });
    expect(await db.food_entries.count()).toBe(1);
    expect(await db.notes.get('50000000-0000-4000-8000-000000000001')).toMatchObject({ title: 'Why', pinned: true });
    expect(await db.planner_events.get('80000000-0000-4000-8000-000000000001')).toMatchObject({ recurrence: 'weekly', reminder_minutes_before: [15] });
    expect(await db.urges.count()).toBe(1);
    expect(await db.weights.count()).toBe(1);
    expect(await db.workouts.count()).toBe(1);
  });

  it('imported module rows are queued for sync', async () => {
    await seedModules();
    const text = JSON.stringify(await buildExport());
    await wipe();
    await initRepo();
    await importBundle(parseExport(text));
    expect(await db.outbox.where('table').equals('planner_events').count()).toBe(1);
    expect(await db.outbox.where('table').equals('foods').count()).toBe(1);
  });

  it('a schema v1 file (no module sections) still imports', () => {
    const v1 = JSON.stringify({ format: 'habit-tracker-export', schema_version: 1, exported_at: TS, data: { habits: [], check_ins: [], categories: [], settings: [] } });
    const b = parseExport(v1);
    expect(b.planner_events).toEqual([]);
    expect(b.foods).toEqual([]);
  });

  it('a built-in food inside a file is skipped on import', async () => {
    await seedModules();
    const file = await buildExport();
    file.data.foods = [...(file.data.foods ?? []), { ...base, id: SEED, name: 'Chorba', kcal_per_serving: 1, serving_label: 'x', protein_g: null, carbs_g: null, fat_g: null, is_builtin: true, favorite: false, last_used_at: null }];
    await wipe();
    await initRepo();
    await importBundle(parseExport(JSON.stringify(file)));
    expect(await db.foods.get(SEED)).toBeUndefined();
  });
});
