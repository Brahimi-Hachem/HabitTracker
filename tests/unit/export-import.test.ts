import { beforeEach, describe, expect, it } from 'vitest';
import { addDays, logicalDay } from '../../src/domain/daybound';
import { buildExport, EXPORT_FORMAT, ImportError, parseExport } from '../../src/db/export-import';
import { db } from '../../src/db/schema';
import { createCategory, createHabit, importBundle, initRepo, setCheck, setCount, updateSettings } from '../../src/db/repo';

const today = () => logicalDay(new Date(), 0);

async function seed() {
  const cat = await createCategory('Health', '#3f8f5b');
  const h1 = await createHabit({
    name: 'Walk', type: 'check', target: null, unit: null, schedule_type: 'weekdays', schedule_days: [1, 3, 5],
    schedule_n: null, start_date: addDays(today(), -5), category_id: cat.id, color: '#2f7d6d', icon: 'run', notes: 'Outside',
  });
  const h2 = await createHabit({
    name: 'Water', type: 'count', target: 8, unit: 'glasses', schedule_type: 'daily', schedule_days: null,
    schedule_n: null, start_date: addDays(today(), -5), category_id: null, color: '#3b7ea1', icon: 'drop', notes: null,
  });
  await setCheck(h1.id, addDays(today(), -1), true);
  await setCount(h2.id, today(), 5);
  await updateSettings({ day_start_hour: 2, week_start: 'mon', theme: 'dark' });
}

async function snapshot() {
  const strip = <T extends { device_id?: string }>(rows: T[]) => rows.map(({ device_id: _d, ...r }) => r);
  return {
    habits: strip(await db.habits.orderBy('id').toArray()),
    check_ins: strip(await db.check_ins.orderBy('id').toArray()),
    categories: strip(await db.categories.orderBy('id').toArray()),
    settings: strip(await db.settings.toArray()),
  };
}

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()));
  await initRepo();
});

describe('JSON export -> import round trip', () => {
  it('export then import into a clean profile gives identical habits, check-ins, categories, settings', async () => {
    await seed();
    const before = await snapshot();
    const text = JSON.stringify(await buildExport());

    await Promise.all(db.tables.map((t) => t.clear()));
    const counts = await importBundle(parseExport(text));
    expect(counts.kept_existing).toBe(0);
    expect(await snapshot()).toEqual(before);
  });

  it('export file carries format and schema_version', async () => {
    const file = await buildExport();
    expect(file.format).toBe(EXPORT_FORMAT);
    expect(file.schema_version).toBe(1);
  });

  it('import writes outbox rows for changed records', async () => {
    await seed();
    const text = JSON.stringify(await buildExport());
    await Promise.all(db.tables.map((t) => t.clear()));
    await initRepo();
    await importBundle(parseExport(text));
    expect(await db.outbox.filter((r) => r.table === 'habits').count()).toBeGreaterThan(0);
  });

  it('same id: the record with the newer updated_at wins; import never deletes', async () => {
    await seed();
    const exported = await buildExport();
    const habit = exported.data.habits[0];
    const older = { ...habit, name: 'Old name', updated_at: '2000-01-01T00:00:00.000Z' };
    const newer = { ...habit, name: 'Newer name', updated_at: '2999-01-01T00:00:00.000Z' };
    await importBundle({ ...exported.data, habits: [older] });
    expect((await db.habits.get(habit.id))?.name).toBe(habit.name);
    await importBundle({ ...exported.data, habits: [newer] });
    expect((await db.habits.get(habit.id))?.name).toBe('Newer name');
    expect(await db.habits.count()).toBe(2);
  });
});

describe('import validation', () => {
  it('unknown schema version shows an error and changes nothing', async () => {
    await seed();
    const file = await buildExport();
    const bad = JSON.stringify({ ...file, schema_version: 99 });
    expect(() => parseExport(bad)).toThrow(ImportError);
    expect(() => parseExport(bad)).toThrow(/Unknown schema version 99/);
  });

  it('rejects non-JSON and foreign files', () => {
    expect(() => parseExport('not json')).toThrow(ImportError);
    expect(() => parseExport(JSON.stringify({ format: 'other', schema_version: 1 }))).toThrow(ImportError);
  });
});

describe('clean-profile import restores settings (BUG-03)', () => {
  it('theme set in profile A is restored in a fresh profile B', async () => {
    await updateSettings({ theme: 'dark', day_start_hour: 3 });
    const text = JSON.stringify(await buildExport());
    await Promise.all(db.tables.map((t) => t.clear()));
    await initRepo(); // profile B: untouched defaults
    expect((await db.settings.get('singleton'))?.theme).toBe('system');
    await importBundle(parseExport(text));
    const s = await db.settings.get('singleton');
    expect(s?.theme).toBe('dark');
    expect(s?.day_start_hour).toBe(3);
  });
});
