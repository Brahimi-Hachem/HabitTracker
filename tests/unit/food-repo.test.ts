import { beforeEach, describe, expect, it } from 'vitest';
import { BUILTIN_FOODS, builtinFoodId } from '../../src/data/builtin-foods';
import { db } from '../../src/db/schema';
import {
  createFood, deleteFood, deleteFoodEntry, deleteWeight, deleteWorkout, foodMatchPool, initRepo, listFavoriteFoods, listFoodEntriesForDay,
  listFoods, listRecentFoods, listWeights, listWorkoutsForDay, logFoodEntry, logWorkout, seedBuiltinFoods, setFoodFavorite, setWeight,
  updateFood, updateFoodEntry, updateWorkout, ValidationError,
} from '../../src/db/repo';

const DAY = '2026-12-10';

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()));
  await initRepo();
});

const outboxFor = (table: string, id: string) =>
  db.outbox.where('[table+record_id]').equals([table, id]).count();
const outboxRowsFor = async (table: string) => (await db.outbox.toArray()).filter((r) => r.table === table).length;

describe('built-in seed rows', () => {
  it('seeds every built-in once, with deterministic ids and no outbox rows', async () => {
    const added = await seedBuiltinFoods();
    expect(added).toBe(BUILTIN_FOODS.length);
    expect(await seedBuiltinFoods()).toBe(0);
    const seeded = await db.foods.filter((f) => f.is_builtin).toArray();
    expect(seeded).toHaveLength(BUILTIN_FOODS.length);
    expect(await outboxRowsFor('foods')).toBe(0);
  });

  it('listFoods includes built-ins and sorts by name; includeBuiltin:false hides them', async () => {
    const all = await listFoods();
    expect(all.length).toBe(BUILTIN_FOODS.length);
    expect(all.map((f) => f.name)).toEqual([...all.map((f) => f.name)].sort((a, b) => a.localeCompare(b)));
    expect(await listFoods({ includeBuiltin: false })).toEqual([]);
  });

  it('built-in foods cannot be edited or deleted', async () => {
    const id = builtinFoodId('harira');
    await expect(updateFood(id, { name: 'x' })).rejects.toThrow(/Built-in/);
    await expect(deleteFood(id)).rejects.toThrow(/Built-in/);
  });

  it('favourite on a built-in stays local (no outbox row)', async () => {
    await listFoods();
    const f = await setFoodFavorite(builtinFoodId('kesra'), true);
    expect(f.favorite).toBe(true);
    expect(await outboxRowsFor('foods')).toBe(0);
    expect((await listFavoriteFoods()).map((x) => x.id)).toEqual([builtinFoodId('kesra')]);
  });
});

describe('custom foods', () => {
  it('createFood validates and writes one outbox row', async () => {
    const f = await createFood({ name: '  Mom pizza ', kcal_per_serving: 300, serving_label: '1 slice', protein_g: 12 });
    expect(f).toMatchObject({ name: 'Mom pizza', is_builtin: false, favorite: false, protein_g: 12, carbs_g: null });
    expect(await outboxFor('foods', f.id)).toBe(1);
  });

  it('createFood rejects bad input and saves nothing', async () => {
    await expect(createFood({ name: '', kcal_per_serving: 100, serving_label: '1' })).rejects.toBeInstanceOf(ValidationError);
    await expect(createFood({ name: 'x', kcal_per_serving: -1, serving_label: '1' })).rejects.toBeInstanceOf(ValidationError);
    await expect(createFood({ name: 'x', kcal_per_serving: 10, serving_label: '' })).rejects.toBeInstanceOf(ValidationError);
    expect(await db.foods.filter((f) => !f.is_builtin).count()).toBe(0);
  });

  it('updateFood keeps untouched fields and upserts the outbox row', async () => {
    const f = await createFood({ name: 'Soup', kcal_per_serving: 100, serving_label: '1 bowl', carbs_g: 10 });
    const u = await updateFood(f.id, { kcal_per_serving: 120 });
    expect(u).toMatchObject({ name: 'Soup', kcal_per_serving: 120, carbs_g: 10 });
    expect(await outboxFor('foods', f.id)).toBe(1);
  });

  it('soft delete keeps the row (tombstone) and hides it from lists', async () => {
    const f = await createFood({ name: 'Gone', kcal_per_serving: 1, serving_label: '1' });
    await deleteFood(f.id);
    const row = await db.foods.get(f.id);
    expect(row?.deleted_at).toBeTruthy();
    expect((await listFoods({ includeBuiltin: false })).map((x) => x.id)).not.toContain(f.id);
  });

  it('foodMatchPool carries built-in aliases and live foods only', async () => {
    const f = await createFood({ name: 'Protein shake', kcal_per_serving: 150, serving_label: '1 glass' });
    const pool = await foodMatchPool();
    const kesra = pool.find((p) => p.id === builtinFoodId('kesra'));
    expect(kesra?.aliases).toContain('galette');
    expect(pool.find((p) => p.id === f.id)?.aliases).toEqual([]);
    await deleteFood(f.id);
    expect((await foodMatchPool()).some((p) => p.id === f.id)).toBe(false);
  });
});

describe('food entries', () => {
  it('logs from a food: kcal and macros scale by servings, food moves to recents, one outbox row each', async () => {
    const eggId = builtinFoodId('egg');
    const e = await logFoodEntry({ date: DAY, meal: 'breakfast', foodId: eggId, servings: 2, source: 'voice' });
    expect(e).toMatchObject({ food_id: eggId, name: 'Egg, boiled (1 large)', servings: 2, kcal: 144, source: 'voice', meal: 'breakfast' });
    expect(e.protein_g).toBeCloseTo(12.6, 1);
    expect(await outboxFor('food_entries', e.id)).toBe(1);
    expect((await listRecentFoods()).map((f) => f.id)).toEqual([eggId]);
    expect(await db.outbox.where('[table+record_id]').equals(['foods', eggId]).count()).toBe(0); // built-in never queued
  });

  it('a custom food used in an entry gets an outbox row for its last_used_at', async () => {
    const f = await createFood({ name: 'Mom soup', kcal_per_serving: 200, serving_label: '1 bowl' });
    await logFoodEntry({ date: DAY, meal: 'lunch', foodId: f.id });
    expect(await outboxFor('foods', f.id)).toBe(1);
    expect((await db.foods.get(f.id))?.last_used_at).toBeTruthy();
  });

  it('free-text entry needs kcal and a name; kcal stored at log time', async () => {
    const e = await logFoodEntry({ date: DAY, meal: 'snack', name: 'Mystery bar', kcal: 250 });
    expect(e).toMatchObject({ food_id: null, kcal: 250, servings: 1, source: 'manual' });
    await expect(logFoodEntry({ date: DAY, meal: 'snack', name: '', kcal: 1 })).rejects.toBeInstanceOf(ValidationError);
    await expect(logFoodEntry({ date: '2026-13-40', meal: 'snack', name: 'x', kcal: 1 })).rejects.toBeInstanceOf(ValidationError);
    await expect(logFoodEntry({ date: DAY, meal: 'brunch' as never, name: 'x', kcal: 1 })).rejects.toBeInstanceOf(ValidationError);
    await expect(logFoodEntry({ date: DAY, meal: 'snack', name: 'x', kcal: 1, servings: 0 })).rejects.toBeInstanceOf(ValidationError);
  });

  it('editing the food does not rewrite a logged entry', async () => {
    const f = await createFood({ name: 'Bar', kcal_per_serving: 100, serving_label: '1' });
    const e = await logFoodEntry({ date: DAY, meal: 'snack', foodId: f.id, servings: 1 });
    await updateFood(f.id, { kcal_per_serving: 500 });
    expect((await db.food_entries.get(e.id))?.kcal).toBe(100);
  });

  it('changing servings rescales kcal from the entry itself', async () => {
    const e = await logFoodEntry({ date: DAY, meal: 'lunch', name: 'Rice', kcal: 200, servings: 1 });
    const u = await updateFoodEntry(e.id, { servings: 2.5 });
    expect(u.kcal).toBe(500);
    expect(await outboxFor('food_entries', e.id)).toBe(1);
  });

  it('lists a day in meal order, and soft delete hides an entry', async () => {
    const d = await logFoodEntry({ date: DAY, meal: 'dinner', name: 'Dinner item', kcal: 1 });
    const b = await logFoodEntry({ date: DAY, meal: 'breakfast', name: 'Breakfast item', kcal: 1 });
    expect((await listFoodEntriesForDay(DAY)).map((x) => x.id)).toEqual([b.id, d.id]);
    await deleteFoodEntry(b.id);
    expect((await listFoodEntriesForDay(DAY)).map((x) => x.id)).toEqual([d.id]);
  });
});

describe('workouts', () => {
  it('estimates kcal from MET and the latest weigh-in when kcal is not given', async () => {
    await setWeight('2026-12-01', 70);
    await setWeight('2026-12-09', 80); // latest is 80 kg
    const w = await logWorkout({ date: DAY, type: 'running', duration_min: 30 });
    expect(w.kcal).toBe(Math.round(9.8 * 80 * 0.5));
    expect(await outboxFor('workouts', w.id)).toBe(1);
  });

  it('no weigh-in means kcal stays null; an explicit kcal is kept as given', async () => {
    const a = await logWorkout({ date: DAY, type: 'yoga', duration_min: 20 });
    expect(a.kcal).toBeNull();
    const b = await logWorkout({ date: DAY, type: 'yoga', duration_min: 20, kcal: 75 });
    expect(b.kcal).toBe(75);
  });

  it('validates type and duration', async () => {
    await expect(logWorkout({ date: DAY, type: '  ', duration_min: 10 })).rejects.toBeInstanceOf(ValidationError);
    await expect(logWorkout({ date: DAY, type: 'run', duration_min: 1441 })).rejects.toBeInstanceOf(ValidationError);
    await expect(logWorkout({ date: DAY, type: 'run', duration_min: -1 })).rejects.toBeInstanceOf(ValidationError);
    expect(await db.workouts.count()).toBe(0);
  });

  it('update, list and soft delete', async () => {
    const w = await logWorkout({ date: DAY, type: 'walking-brisk', duration_min: 40, kcal: 100 });
    const u = await updateWorkout(w.id, { duration_min: 50, notes: '  evening walk ' });
    expect(u).toMatchObject({ duration_min: 50, notes: 'evening walk', kcal: 100 });
    expect((await listWorkoutsForDay(DAY)).length).toBe(1);
    await deleteWorkout(w.id);
    expect(await listWorkoutsForDay(DAY)).toEqual([]);
  });
});

describe('weights', () => {
  it('one weigh-in per day: a second set on the same day updates the row', async () => {
    const a = await setWeight(DAY, 82.4);
    const b = await setWeight(DAY, 82.0);
    expect(b.id).toBe(a.id);
    expect((await listWeights()).map((w) => w.kg)).toEqual([82]);
    expect(await outboxFor('weights', a.id)).toBe(1);
  });

  it('validates range and day, and lists within a range oldest first', async () => {
    await expect(setWeight(DAY, 5)).rejects.toBeInstanceOf(ValidationError);
    await expect(setWeight('not-a-day', 70)).rejects.toBeInstanceOf(ValidationError);
    await setWeight('2026-12-03', 81);
    await setWeight('2026-12-01', 83);
    await setWeight('2026-12-09', 80);
    expect((await listWeights({ from: '2026-12-02', to: '2026-12-09' })).map((w) => w.date)).toEqual(['2026-12-03', '2026-12-09']);
  });

  it('soft delete hides the weigh-in', async () => {
    const w = await setWeight(DAY, 79);
    await deleteWeight(w.id);
    expect(await listWeights()).toEqual([]);
  });
});
