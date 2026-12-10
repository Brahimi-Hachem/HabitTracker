// The ONLY place that writes to Dexie. Every write stamps updated_at/device_id
// and upserts one outbox row per (table, record_id), in the same transaction.
import { v4 as uuidv4, v5 as uuidv5 } from 'uuid';
import { isValidDay, logicalDay } from '../domain/daybound';
import {
  db,
  type Category,
  type CheckIn,
  type Common,
  type Habit,
  type HabitType,
  type Iso,
  type ScheduleType,
  type Settings,
  type SyncTable,
} from './schema';

export const SCHEMA_VERSION = 1;
/** Fixed forever: changing it would change every check-in id. */
export const CHECKIN_NAMESPACE = '3c9f6a2e-8d1b-5e4a-9f07-b2c6d8e1a470';
const SETTINGS_ID = 'singleton';

export const nowIso = (): Iso => new Date().toISOString();
/** Marks defaults and emptied trash. Older than any real write, so imports win over untouched defaults. */
export const EPOCH_ISO: Iso = '1970-01-01T00:00:00.000Z';

/** Deterministic check-in id: one row per (habit, date) on every device. */
export function checkInId(habitId: string, date: string): string {
  return uuidv5(`${habitId}:${date}`, CHECKIN_NAMESPACE);
}

export type FieldErrors = Record<string, string>;

export class ValidationError extends Error {
  readonly fields: FieldErrors;
  constructor(fields: FieldErrors) {
    super(Object.values(fields)[0] ?? 'Invalid input');
    this.name = 'ValidationError';
    this.fields = fields;
  }
}

export interface HabitInput {
  name: string;
  type: HabitType;
  target: number | null;
  unit: string | null;
  schedule_type: ScheduleType;
  schedule_days: number[] | null;
  schedule_n: number | null;
  start_date: string;
  category_id: string | null;
  color: string;
  icon: string;
  notes: string | null;
}

export function habitToInput(h: Habit): HabitInput {
  return {
    name: h.name,
    type: h.type,
    target: h.target,
    unit: h.unit,
    schedule_type: h.schedule_type,
    schedule_days: h.schedule_days,
    schedule_n: h.schedule_n,
    start_date: h.start_date,
    category_id: h.category_id,
    color: h.color,
    icon: h.icon,
    notes: h.notes,
  };
}

function normalizeHabit(i: HabitInput): HabitInput {
  const isCheck = i.type === 'check';
  const isWeekdays = i.schedule_type === 'weekdays';
  return {
    ...i,
    name: i.name.trim(),
    target: isCheck ? null : i.target,
    unit: isCheck ? null : i.unit?.trim() || null,
    schedule_days: isWeekdays ? [...new Set(i.schedule_days ?? [])].sort((a, b) => a - b) : null,
    schedule_n: null,
    category_id: i.category_id || null,
    notes: i.notes?.trim() ? i.notes.trim() : null,
  };
}

/** v1 accepts check/count and daily/weekdays only. */
export function validateHabit(i: HabitInput): FieldErrors {
  const e: FieldErrors = {};
  const name = i.name.trim();
  if (!name) e.name = 'Name is required.';
  else if (name.length > 60) e.name = 'Name must be 60 characters or fewer.';

  if (i.type !== 'check' && i.type !== 'count') e.type = 'Unsupported habit type.';
  if (i.type === 'count') {
    if (i.target === null || !Number.isInteger(i.target) || i.target <= 0) {
      e.target = 'Target must be a whole number greater than 0.';
    }
    if (i.unit && i.unit.trim().length > 20) e.unit = 'Unit must be 20 characters or fewer.';
  }

  if (i.schedule_type !== 'daily' && i.schedule_type !== 'weekdays') e.schedule = 'Unsupported schedule.';
  if (i.schedule_type === 'weekdays') {
    const days = i.schedule_days ?? [];
    if (days.length === 0 || days.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) {
      e.schedule_days = 'Pick at least one day.';
    }
  }

  if (!isValidDay(i.start_date)) e.start_date = 'Enter a valid start date.';
  if (!/^#[0-9a-fA-F]{6}$/.test(i.color)) e.color = 'Pick a colour.';
  if (!i.icon) e.icon = 'Pick an icon.';
  if (i.notes && i.notes.length > 2000) e.notes = 'Notes must be 2000 characters or fewer.';
  return e;
}

function validateCategory(name: string, color: string): FieldErrors {
  const e: FieldErrors = {};
  const n = name.trim();
  if (!n) e.name = 'Name is required.';
  else if (n.length > 30) e.name = 'Name must be 30 characters or fewer.';
  if (!/^#[0-9a-fA-F]{6}$/.test(color)) e.color = 'Pick a colour.';
  return e;
}

function throwIfInvalid(e: FieldErrors): void {
  if (Object.keys(e).length) throw new ValidationError(e);
}

// ---- transaction + stamping helpers ---------------------------------------

function tx<T>(fn: () => Promise<T>): Promise<T> {
  return db.transaction(
    'rw',
    [db.habits, db.check_ins, db.categories, db.settings, db.outbox, db.meta, db.devices],
    fn,
  );
}

async function getDevice(): Promise<string> {
  const row = await db.meta.get('device_id');
  if (row && typeof row.value === 'string') return row.value;
  const id = uuidv4();
  const ts = nowIso();
  await db.meta.put({ key: 'device_id', value: id });
  await db.devices.put({
    id,
    name: 'This device',
    last_seen_at: ts,
    push_endpoint: null,
    push_keys: null,
    created_at: ts,
    updated_at: ts,
    deleted_at: null,
    device_id: id,
  });
  return id;
}

async function upsertOutbox(table: SyncTable, recordId: string, ts: Iso): Promise<void> {
  const existing = await db.outbox.where('[table+record_id]').equals([table, recordId]).first();
  if (existing?.id !== undefined) {
    await db.outbox.update(existing.id, { created_at: ts, attempts: 0 });
  } else {
    await db.outbox.add({ table, record_id: recordId, created_at: ts, attempts: 0 });
  }
}

async function save<T extends Common>(table: SyncTable, rec: T, device: string, ts: Iso): Promise<T> {
  rec.updated_at = ts;
  rec.device_id = device;
  await (db[table] as unknown as { put(r: T): Promise<unknown> }).put(rec);
  await upsertOutbox(table, rec.id, ts);
  return rec;
}

function baseFields(device: string, ts: Iso) {
  return { created_at: ts, updated_at: ts, deleted_at: null, device_id: device };
}

// ---- init ------------------------------------------------------------------

async function ensureSettings(device: string, ts: Iso): Promise<void> {
  if (await db.settings.get(SETTINGS_ID)) return;
  const s: Settings = {
    id: SETTINGS_ID,
    ...baseFields(device, ts),
    day_start_hour: 0,
    week_start: 'sat',
    theme: 'system',
    freeze_allowance_per_month: 2,
    trash_days: 30,
    backup_reminder_last_export: null,
    reminder_time_default: null,
    daily_digest_time: null,
  };
  await save('settings', s, device, ts);
}

/** Call once at app start (and in tests). Idempotent. */
export async function initRepo(): Promise<void> {
  await tx(async () => {
    const device = await getDevice();
    await db.meta.put({ key: 'schema_version', value: SCHEMA_VERSION });
    await ensureSettings(device, EPOCH_ISO);
  });
}

// ---- habits -----------------------------------------------------------------

export async function createHabit(input: HabitInput): Promise<Habit> {
  const norm = normalizeHabit(input);
  throwIfInvalid(validateHabit(norm));
  return tx(async () => {
    const ts = nowIso();
    const device = await getDevice();
    const all = await db.habits.toArray();
    const position = all.reduce((m, h) => Math.max(m, h.position), 0) + 1;
    const habit: Habit = {
      id: uuidv4(),
      ...baseFields(device, ts),
      kind: 'build',
      ...norm,
      position,
      archived_at: null,
      reminder_time: null,
    };
    return save('habits', habit, device, ts);
  });
}

export async function updateHabit(id: string, patch: Partial<HabitInput>): Promise<Habit> {
  return tx(async () => {
    const cur = await db.habits.get(id);
    if (!cur || cur.deleted_at) throw new Error('Habit not found.');
    const norm = normalizeHabit({ ...habitToInput(cur), ...patch });
    throwIfInvalid(validateHabit(norm));
    const device = await getDevice();
    return save('habits', { ...cur, ...norm }, device, nowIso());
  });
}

export async function setHabitArchived(id: string, archived: boolean): Promise<Habit> {
  return tx(async () => {
    const cur = await db.habits.get(id);
    if (!cur || cur.deleted_at) throw new Error('Habit not found.');
    const ts = nowIso();
    const device = await getDevice();
    return save('habits', { ...cur, archived_at: archived ? ts : null }, device, ts);
  });
}

/** orderedIds = every active habit id in the new order. */
export async function reorderHabits(orderedIds: string[]): Promise<void> {
  await tx(async () => {
    const ts = nowIso();
    const device = await getDevice();
    for (let i = 0; i < orderedIds.length; i++) {
      const cur = await db.habits.get(orderedIds[i]);
      if (!cur || cur.position === i + 1) continue;
      await save('habits', { ...cur, position: i + 1 }, device, ts);
    }
  });
}

/** Soft delete: habit and its active check-ins get the same deleted_at (tombstones). */
export async function deleteHabit(id: string): Promise<Habit> {
  return tx(async () => {
    const cur = await db.habits.get(id);
    if (!cur || cur.deleted_at) throw new Error('Habit not found.');
    let ts = nowIso();
    const device = await getDevice();
    const all = await db.check_ins.filter((c) => c.habit_id === id).toArray();
    // restoreHabit matches check-ins by deleted_at, so this stamp must not equal an earlier undo's stamp.
    const taken = new Set(all.map((c) => c.deleted_at).filter((d): d is string => d !== null));
    while (taken.has(ts)) ts = new Date(Date.parse(ts) + 1).toISOString();
    const checks = all.filter((c) => !c.deleted_at);
    for (const c of checks) await save('check_ins', { ...c, deleted_at: ts }, device, ts);
    return save('habits', { ...cur, deleted_at: ts }, device, ts);
  });
}

/** Restores the habit and the check-ins that were deleted with it (same deleted_at). */
export async function restoreHabit(id: string): Promise<Habit> {
  return tx(async () => {
    const cur = await db.habits.get(id);
    if (!cur || !cur.deleted_at) throw new Error('Habit is not in the Trash.');
    const ts = nowIso();
    const device = await getDevice();
    const mark = cur.deleted_at;
    const checks = await db.check_ins.filter((c) => c.habit_id === id && c.deleted_at === mark).toArray();
    for (const c of checks) await save('check_ins', { ...c, deleted_at: null }, device, ts);
    return save('habits', { ...cur, deleted_at: null }, device, ts);
  });
}

/** Drops every trashed habit off the Trash list. The tombstone stays (sync needs it). */
export async function emptyTrash(): Promise<number> {
  return tx(async () => {
    const ts = nowIso();
    const device = await getDevice();
    const trashed = (await db.habits.toArray()).filter((h) => h.deleted_at && Date.parse(h.deleted_at) > 0);
    for (const h of trashed) await save('habits', { ...h, deleted_at: EPOCH_ISO }, device, ts);
    return trashed.length;
  });
}

// ---- check-ins --------------------------------------------------------------

async function prepareCheck(habitId: string, date: string): Promise<Habit> {
  if (!isValidDay(date)) throw new Error('Invalid date.');
  const habit = await db.habits.get(habitId);
  if (!habit || habit.deleted_at) throw new Error('Habit not found.');
  if (date < habit.start_date) throw new ValidationError({ date: 'This day is before the habit start date.' });
  const settings = await db.settings.get(SETTINGS_ID);
  const today = logicalDay(new Date(), settings?.day_start_hour ?? 0);
  if (date > today) throw new ValidationError({ date: 'Future dates are not allowed.' });
  return habit;
}

function newCheckIn(habitId: string, date: string, device: string, ts: Iso): CheckIn {
  return {
    id: checkInId(habitId, date),
    ...baseFields(device, ts),
    habit_id: habitId,
    date,
    status: 'done',
    value: null,
    note: null,
  };
}

/** Yes/no habits. done=false soft-deletes the row (undo); re-check reuses it. */
export async function setCheck(habitId: string, date: string, done: boolean): Promise<void> {
  await tx(async () => {
    const habit = await prepareCheck(habitId, date);
    if (habit.type !== 'check') throw new Error('Not a yes/no habit.');
    const ts = nowIso();
    const device = await getDevice();
    const id = checkInId(habitId, date);
    const cur = await db.check_ins.get(id);
    if (done) {
      const base = cur ?? newCheckIn(habitId, date, device, ts);
      await save('check_ins', { ...base, status: 'done', value: null, deleted_at: null }, device, ts);
    } else if (cur && !cur.deleted_at) {
      await save('check_ins', { ...cur, deleted_at: ts }, device, ts);
    }
  });
}

/** Count habits. 0 is allowed (value cannot go below 0). */
export async function setCount(habitId: string, date: string, value: number): Promise<void> {
  if (!Number.isInteger(value) || value < 0) {
    throw new ValidationError({ value: 'Value must be a whole number, 0 or more.' });
  }
  await tx(async () => {
    const habit = await prepareCheck(habitId, date);
    if (habit.type !== 'count') throw new Error('Not a count habit.');
    const ts = nowIso();
    const device = await getDevice();
    const id = checkInId(habitId, date);
    const cur = await db.check_ins.get(id);
    const base = cur ?? newCheckIn(habitId, date, device, ts);
    await save('check_ins', { ...base, status: 'done', value, deleted_at: null }, device, ts);
  });
}

export async function setNote(habitId: string, date: string, note: string | null): Promise<void> {
  const clean = note?.trim() ? note.trim() : null;
  if (clean && clean.length > 280) throw new ValidationError({ note: 'Notes must be 280 characters or fewer.' });
  await tx(async () => {
    await prepareCheck(habitId, date);
    const ts = nowIso();
    const device = await getDevice();
    const id = checkInId(habitId, date);
    const cur = await db.check_ins.get(id);
    // A note on an unchecked day is stored on an inactive row (deleted_at set).
    const base = cur ?? { ...newCheckIn(habitId, date, device, ts), value: null, deleted_at: ts };
    await save('check_ins', { ...base, note: clean }, device, ts);
  });
}

// ---- categories -------------------------------------------------------------

export async function createCategory(name: string, color: string): Promise<Category> {
  throwIfInvalid(validateCategory(name, color));
  return tx(async () => {
    const ts = nowIso();
    const device = await getDevice();
    const all = await db.categories.toArray();
    const position = all.reduce((m, c) => Math.max(m, c.position), 0) + 1;
    const cat: Category = { id: uuidv4(), ...baseFields(device, ts), name: name.trim(), color, icon: null, position };
    return save('categories', cat, device, ts);
  });
}

export async function updateCategory(id: string, patch: { name?: string; color?: string }): Promise<Category> {
  return tx(async () => {
    const cur = await db.categories.get(id);
    if (!cur || cur.deleted_at) throw new Error('Category not found.');
    const next = { name: patch.name ?? cur.name, color: patch.color ?? cur.color };
    throwIfInvalid(validateCategory(next.name, next.color));
    const device = await getDevice();
    return save('categories', { ...cur, name: next.name.trim(), color: next.color }, device, nowIso());
  });
}

/** Soft-deletes the category; its habits move to "None" (category_id = null). */
export async function deleteCategory(id: string): Promise<void> {
  await tx(async () => {
    const cur = await db.categories.get(id);
    if (!cur || cur.deleted_at) return;
    const ts = nowIso();
    const device = await getDevice();
    await save('categories', { ...cur, deleted_at: ts }, device, ts);
    const habits = (await db.habits.toArray()).filter((h) => h.category_id === id && !h.deleted_at);
    for (const h of habits) await save('habits', { ...h, category_id: null }, device, ts);
  });
}

// ---- settings ---------------------------------------------------------------

export type SettingsPatch = Partial<
  Pick<Settings, 'day_start_hour' | 'week_start' | 'theme' | 'backup_reminder_last_export'>
>;

export async function updateSettings(patch: SettingsPatch): Promise<Settings> {
  const e: FieldErrors = {};
  if (patch.day_start_hour !== undefined && !(Number.isInteger(patch.day_start_hour) && patch.day_start_hour >= 0 && patch.day_start_hour <= 6)) {
    e.day_start_hour = 'Day start must be between 0 and 6.';
  }
  if (patch.week_start !== undefined && !(['sat', 'sun', 'mon'] as string[]).includes(patch.week_start)) e.week_start = 'Invalid week start.';
  if (patch.theme !== undefined && !['system', 'light', 'dark'].includes(patch.theme)) e.theme = 'Invalid theme.';
  throwIfInvalid(e);
  return tx(async () => {
    const ts = nowIso();
    const device = await getDevice();
    await ensureSettings(device, ts);
    const cur = (await db.settings.get(SETTINGS_ID)) as Settings;
    return save('settings', { ...cur, ...patch }, device, ts);
  });
}

export function recordExport(): Promise<Settings> {
  return updateSettings({ backup_reminder_last_export: nowIso() });
}

// ---- import -----------------------------------------------------------------

export interface ImportBundle {
  habits: Habit[];
  check_ins: CheckIn[];
  categories: Category[];
  settings: Settings[];
}

export interface ImportCounts {
  applied: number;
  kept_existing: number;
}

/** Import never deletes. Same id: the record with the newer updated_at wins. */
export async function importBundle(bundle: ImportBundle): Promise<ImportCounts> {
  return tx(async () => {
    const ts = nowIso();
    const counts: ImportCounts = { applied: 0, kept_existing: 0 };
    const merge = async <T extends Common>(table: SyncTable, rows: T[]) => {
      const t = db[table] as unknown as { get(id: string): Promise<T | undefined>; put(r: T): Promise<unknown> };
      for (const row of rows) {
        const cur = await t.get(row.id);
        if (cur && cur.updated_at >= row.updated_at) {
          counts.kept_existing += 1;
          continue;
        }
        await t.put(row);
        await upsertOutbox(table, row.id, ts);
        counts.applied += 1;
      }
    };
    await merge('categories', bundle.categories);
    await merge('habits', bundle.habits);
    await merge('check_ins', bundle.check_ins);
    await merge('settings', bundle.settings);
    return counts;
  });
}
