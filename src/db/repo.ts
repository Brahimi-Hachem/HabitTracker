// The ONLY place that writes to Dexie. Every write stamps updated_at/device_id
// and upserts one outbox row per (table, record_id), in the same transaction.
import { v4 as uuidv4, v5 as uuidv5 } from 'uuid';
import { isValidDay, logicalDay } from '../domain/daybound';
import { canSetFreeze } from '../domain/freeze';
import { BUILTIN_FOODS, builtinFoodId } from '../data/builtin-foods';
import { workoutKcal } from '../domain/energy';
import { cleanCue } from '../domain/science';
import type { FoodPoolItem } from '../domain/food-match';
import {
  db,
  type Category,
  type CheckIn,
  type CheckStatus,
  type Common,
  type Food,
  type FoodEntry,
  type FoodSource,
  type MealSlot,
  type Note,
  type PlannerEvent,
  type PushSubscription,
  type Urge,
  type UrgeOutcome,
  type Weight,
  type Workout,
  type Habit,
  type HabitKind,
  type HabitType,
  type Iso,
  type ScheduleType,
  type Settings,
  type SyncTable,
} from './schema';

export const SCHEMA_VERSION = 2;

/** Device timezone (IANA). Used for habit reminder times. */
export function detectTimezone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
}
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
  /** Optional: missing means 'build' (v1 callers unchanged). */
  kind?: HabitKind;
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
    kind: h.kind,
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
  const isCount = i.type === 'count';
  const isTimer = i.type === 'timer';
  const isWeekdays = i.schedule_type === 'weekdays';
  const needsN = i.schedule_type === 'per_week' || i.schedule_type === 'per_month' || i.schedule_type === 'every_n_days';
  return {
    ...i,
    kind: i.kind ?? 'build',
    name: i.name.trim(),
    target: isCount || isTimer ? i.target : null,
    unit: isCount ? i.unit?.trim() || null : null,
    schedule_days: isWeekdays ? [...new Set(i.schedule_days ?? [])].sort((a, b) => a - b) : null,
    schedule_n: needsN ? i.schedule_n : null,
    category_id: i.category_id || null,
    notes: i.notes?.trim() ? i.notes.trim() : null,
  };
}

/** Check/count/timer; daily, weekdays, per_week, per_month, every_n_days; build and quit. */
export function validateHabit(i: HabitInput): FieldErrors {
  const e: FieldErrors = {};
  const name = i.name.trim();
  if (!name) e.name = 'Name is required.';
  else if (name.length > 60) e.name = 'Name must be 60 characters or fewer.';

  const kind = i.kind ?? 'build';
  if (kind !== 'build' && kind !== 'quit') e.kind = 'Unsupported habit kind.';
  if (i.type !== 'check' && i.type !== 'count' && i.type !== 'timer') e.type = 'Unsupported habit type.';
  // A quit habit is clean/slip: yes/no only.
  if (kind === 'quit' && i.type !== 'check') e.type = 'A quit habit is yes/no only.';
  if (i.type === 'count') {
    if (i.target === null || !Number.isInteger(i.target) || i.target <= 0) {
      e.target = 'Target must be a whole number greater than 0.';
    }
    if (i.unit && i.unit.trim().length > 20) e.unit = 'Unit must be 20 characters or fewer.';
  }
  if (i.type === 'timer' && i.target !== null && (!Number.isInteger(i.target) || i.target <= 0)) {
    e.target = 'Target must be a whole number of seconds above 0, or empty.';
  }

  const types: ScheduleType[] = ['daily', 'weekdays', 'per_week', 'per_month', 'every_n_days'];
  if (!types.includes(i.schedule_type)) e.schedule = 'Unsupported schedule.';
  if (i.schedule_type === 'weekdays') {
    const days = i.schedule_days ?? [];
    if (days.length === 0 || days.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) {
      e.schedule_days = 'Pick at least one day.';
    }
  }
  const n = i.schedule_n ?? NaN;
  const nOk = (max: number) => Number.isInteger(n) && n >= 1 && n <= max;
  if (i.schedule_type === 'per_week' && !nOk(7)) e.schedule_n = 'Times per week: a whole number from 1 to 7.';
  if (i.schedule_type === 'per_month' && !nOk(31)) e.schedule_n = 'Times per month: a whole number from 1 to 31.';
  if (i.schedule_type === 'every_n_days' && !nOk(365)) e.schedule_n = 'Every how many days: a whole number from 1 to 365.';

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
    db.tables,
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
    sex: null,
    birth_year: null,
    height_cm: null,
    activity_level: null,
    goal: 'lose',
    target_rate_kg_week: null,
    kcal_target_override: null,
    timezone: detectTimezone(),
  };
  await save('settings', s, device, ts);
}

/** Call once at app start (and in tests). Idempotent. */
export async function initRepo(): Promise<void> {
  await tx(async () => {
    const device = await getDevice();
    await db.meta.put({ key: 'schema_version', value: SCHEMA_VERSION });
    await ensureSettings(device, EPOCH_ISO);
    const cur = await db.settings.get(SETTINGS_ID);
    if (cur && !cur.timezone) await updateSettings({ timezone: detectTimezone() });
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
      why: null,
      cue: null,
      reward: null,
      stack_after_habit_id: null,
      when_where: null,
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

// ---- v1.2 status writes: skip, freeze, slip, timer (rows keep the one (habit, date) key) ----

export type StatusWrite = Exclude<CheckStatus, 'done'>;

/**
 * Skip, freeze or slip on one day. null clears it (undo). A 'done' row is never cleared here.
 * note: undefined keeps the existing note; a string or null replaces it (max 280).
 */
export async function setStatus(habitId: string, date: string, status: StatusWrite | null, note?: string | null): Promise<void> {
  const clean = note === undefined ? undefined : note?.trim() ? note.trim() : null;
  if (clean && clean.length > 280) throw new ValidationError({ note: 'Notes must be 280 characters or fewer.' });
  await tx(async () => {
    const habit = await prepareCheck(habitId, date);
    if (status === 'slip' && habit.kind !== 'quit') throw new ValidationError({ status: 'Slips are for quit habits.' });
    const ts = nowIso();
    const device = await getDevice();
    const id = checkInId(habitId, date);
    const cur = await db.check_ins.get(id);
    const active = cur && !cur.deleted_at ? cur : undefined;
    if (status === null) {
      if (active && active.status !== 'done') await save('check_ins', { ...active, deleted_at: ts }, device, ts);
      return;
    }
    if (status === 'freeze') {
      const settings = await db.settings.get(SETTINGS_ID);
      const allowance = settings?.freeze_allowance_per_month ?? 2;
      const rows = await db.check_ins.toArray();
      if (!canSetFreeze(rows, date, allowance, active?.status ?? null)) {
        throw new ValidationError({ status: 'No freezes left this month.' });
      }
    }
    const base = cur ?? newCheckIn(habitId, date, device, ts);
    await save(
      'check_ins',
      { ...base, status, value: null, deleted_at: null, note: clean === undefined ? base.note : clean },
      device,
      ts,
    );
  });
}

/** Timer habits: adds one finished run's seconds to the day's total. Returns the new total. */
export async function addTimerSeconds(habitId: string, date: string, seconds: number): Promise<number> {
  if (!Number.isInteger(seconds) || seconds < 1) {
    throw new ValidationError({ value: 'A timer run must be at least 1 second.' });
  }
  return tx(async () => {
    const habit = await prepareCheck(habitId, date);
    if (habit.type !== 'timer') throw new Error('Not a timer habit.');
    const ts = nowIso();
    const device = await getDevice();
    const id = checkInId(habitId, date);
    const cur = await db.check_ins.get(id);
    const prev = cur && !cur.deleted_at && cur.status === 'done' ? (cur.value ?? 0) : 0;
    const total = prev + seconds;
    const base = cur ?? newCheckIn(habitId, date, device, ts);
    await save('check_ins', { ...base, status: 'done', value: total, deleted_at: null }, device, ts);
    return total;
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
  Pick<Settings, 'day_start_hour' | 'week_start' | 'theme' | 'backup_reminder_last_export' | 'freeze_allowance_per_month' | 'timezone'>
>;

export async function updateSettings(patch: SettingsPatch): Promise<Settings> {
  const e: FieldErrors = {};
  if (patch.day_start_hour !== undefined && !(Number.isInteger(patch.day_start_hour) && patch.day_start_hour >= 0 && patch.day_start_hour <= 6)) {
    e.day_start_hour = 'Day start must be between 0 and 6.';
  }
  if (patch.week_start !== undefined && !(['sat', 'sun', 'mon'] as string[]).includes(patch.week_start)) e.week_start = 'Invalid week start.';
  if (patch.theme !== undefined && !['system', 'light', 'dark'].includes(patch.theme)) e.theme = 'Invalid theme.';
  if (patch.freeze_allowance_per_month !== undefined && !(Number.isInteger(patch.freeze_allowance_per_month) && patch.freeze_allowance_per_month >= 0 && patch.freeze_allowance_per_month <= 31)) {
    e.freeze_allowance_per_month = 'Freezes per month: a whole number from 0 to 31.';
  }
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
  // v1.4+ (optional: schema v1 files do not have them). Built-in foods are never exported.
  foods?: Food[];
  food_entries?: FoodEntry[];
  workouts?: Workout[];
  weights?: Weight[];
  notes?: Note[];
  urges?: Urge[];
  planner_events?: PlannerEvent[];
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
    await merge('foods', (bundle.foods ?? []).filter((f) => !f.is_builtin));
    await merge('food_entries', bundle.food_entries ?? []);
    await merge('workouts', bundle.workouts ?? []);
    await merge('weights', bundle.weights ?? []);
    await merge('notes', bundle.notes ?? []);
    await merge('urges', bundle.urges ?? []);
    await merge('planner_events', bundle.planner_events ?? []);
    return counts;
  });
}

// ---- Web Push subscriptions (per device; synced so the server knows where to send) ----

export interface PushSubscriptionInput {
  endpoint: string;
  p256dh: string;
  auth: string;
  device_label: string | null;
}

/** Re-subscribing on the same endpoint reuses the existing row (unique(user_id, endpoint) on the server). */
export async function savePushSubscription(input: PushSubscriptionInput): Promise<PushSubscription> {
  return tx(async () => {
    const ts = nowIso();
    const device = await getDevice();
    const existing = await db.push_subscriptions.where('endpoint').equals(input.endpoint).toArray();
    const cur = existing[0];
    const sub: PushSubscription = {
      id: cur?.id ?? uuidv4(),
      ...baseFields(device, ts),
      created_at: cur?.created_at ?? ts,
      endpoint: input.endpoint,
      p256dh: input.p256dh,
      auth: input.auth,
      device_label: input.device_label,
    };
    await save('push_subscriptions', sub, device, ts);
    // Drop duplicate local rows for the same endpoint so only one syncs.
    for (const dup of existing.slice(1)) {
      await save('push_subscriptions', { ...dup, deleted_at: ts }, device, ts);
    }
    return sub;
  });
}

/** Soft-deletes every live subscription row for this endpoint (or all, when endpoint is omitted). */
export async function removePushSubscriptions(endpoint?: string): Promise<number> {
  return tx(async () => {
    const ts = nowIso();
    const device = await getDevice();
    const rows = endpoint
      ? await db.push_subscriptions.where('endpoint').equals(endpoint).toArray()
      : await db.push_subscriptions.toArray();
    let n = 0;
    for (const r of rows) {
      if (r.deleted_at) continue;
      await save('push_subscriptions', { ...r, deleted_at: ts }, device, ts);
      n += 1;
    }
    return n;
  });
}

// ---- planner events (v1.4 module; synced, soft delete; times UTC, timezone kept for local display) ----

export interface PlannerEventInput {
  title: string;
  start_at: Iso;
  end_at: Iso | null;
  timezone: string;
  all_day: boolean;
  recurrence: PlannerEvent['recurrence'];
  reminder_minutes_before: number[];
  location: string | null;
  notes: string | null;
  color: string;
}

const MAX_REMINDERS = 5;
const MAX_REMINDER_MIN = 10_080; // 7 days

export function validatePlannerEvent(i: PlannerEventInput): FieldErrors {
  const e: FieldErrors = {};
  const title = i.title.trim();
  if (!title) e.title = 'Title is required.';
  else if (title.length > 120) e.title = 'Title must be 120 characters or fewer.';
  const start = Date.parse(i.start_at);
  if (Number.isNaN(start)) e.start_at = 'Start time is invalid.';
  if (i.end_at !== null) {
    const end = Date.parse(i.end_at);
    if (Number.isNaN(end)) e.end_at = 'End time is invalid.';
    else if (!Number.isNaN(start) && end < start) e.end_at = 'End must be after start.';
  }
  if (!i.timezone || i.timezone.length > 64) e.timezone = 'Time zone is required.';
  if (!['none', 'daily', 'weekly', 'monthly'].includes(i.recurrence)) e.recurrence = 'Unsupported repeat.';
  const rem = i.reminder_minutes_before;
  if (rem.length > MAX_REMINDERS || rem.some((m) => !Number.isInteger(m) || m < 0 || m > MAX_REMINDER_MIN)) {
    e.reminder_minutes_before = 'Reminders must be 0 to 10080 minutes before, at most 5.';
  }
  if (i.location && i.location.length > 200) e.location = 'Location must be 200 characters or fewer.';
  if (i.notes && i.notes.length > 2000) e.notes = 'Notes must be 2000 characters or fewer.';
  if (!/^#[0-9a-f]{6}$/i.test(i.color)) e.color = 'Unsupported colour.';
  return e;
}

function normalizePlanner(i: PlannerEventInput): PlannerEventInput {
  return {
    ...i,
    title: i.title.trim(),
    location: i.location?.trim() ? i.location.trim() : null,
    notes: i.notes?.trim() ? i.notes.trim() : null,
    reminder_minutes_before: [...new Set(i.reminder_minutes_before)].sort((a, b) => a - b),
  };
}

function plannerInputOf(ev: PlannerEvent): PlannerEventInput {
  return {
    title: ev.title,
    start_at: ev.start_at,
    end_at: ev.end_at,
    timezone: ev.timezone,
    all_day: ev.all_day,
    recurrence: ev.recurrence,
    reminder_minutes_before: ev.reminder_minutes_before,
    location: ev.location,
    notes: ev.notes,
    color: ev.color,
  };
}

export async function createPlannerEvent(input: PlannerEventInput): Promise<PlannerEvent> {
  const clean = normalizePlanner(input);
  throwIfInvalid(validatePlannerEvent(clean));
  return tx(async () => {
    const ts = nowIso();
    const device = await getDevice();
    const ev: PlannerEvent = { id: uuidv4(), ...baseFields(device, ts), ...clean };
    return save('planner_events', ev, device, ts);
  });
}

/** Edits the whole event (a repeating event is one series; no per-occurrence exceptions in v1.4). */
export async function updatePlannerEvent(id: string, patch: Partial<PlannerEventInput>): Promise<PlannerEvent> {
  return tx(async () => {
    const cur = await db.planner_events.get(id);
    if (!cur || cur.deleted_at) throw new Error('Event not found.');
    const clean = normalizePlanner({ ...plannerInputOf(cur), ...patch });
    throwIfInvalid(validatePlannerEvent(clean));
    const ts = nowIso();
    const device = await getDevice();
    return save('planner_events', { ...cur, ...clean }, device, ts);
  });
}

/** Soft delete: the row stays with deleted_at set so the delete syncs. */
export async function deletePlannerEvent(id: string): Promise<PlannerEvent> {
  return tx(async () => {
    const cur = await db.planner_events.get(id);
    if (!cur) throw new Error('Event not found.');
    const ts = nowIso();
    const device = await getDevice();
    return save('planner_events', { ...cur, deleted_at: cur.deleted_at ?? ts }, device, ts);
  });
}

// ---- food & workouts (v1.4 modules: foods, food_entries, workouts, weights) --------
// Built-in foods: local seed rows (is_builtin=true, deterministic ids, never pushed).
// Edits to built-ins are refused; favourite/last_used on a built-in row stay local (no outbox).

const MEALS: MealSlot[] = ['breakfast', 'lunch', 'dinner', 'snack'];
const FOOD_SOURCES: FoodSource[] = ['manual', 'voice'];
const SEED_DEVICE = 'builtin';
let builtinAliasMap: Map<string, string[]> | null = null;

export interface FoodInput {
  name: string;
  kcal_per_serving: number;
  serving_label: string;
  protein_g?: number | null;
  carbs_g?: number | null;
  fat_g?: number | null;
  favorite?: boolean;
}

function validateFood(i: FoodInput): FieldErrors {
  const e: FieldErrors = {};
  const n = i.name.trim();
  if (!n) e.name = 'Name is required.';
  else if (n.length > 80) e.name = 'Name must be 80 characters or fewer.';
  if (!Number.isFinite(i.kcal_per_serving) || i.kcal_per_serving < 0 || i.kcal_per_serving > 5000) e.kcal_per_serving = 'kcal must be 0 to 5000.';
  const s = i.serving_label.trim();
  if (!s) e.serving_label = 'Serving label is required.';
  else if (s.length > 40) e.serving_label = 'Serving label must be 40 characters or fewer.';
  for (const k of ['protein_g', 'carbs_g', 'fat_g'] as const) {
    const v = i[k];
    if (v != null && (!Number.isFinite(v) || v < 0 || v > 1000)) e[k] = 'Grams must be 0 to 1000.';
  }
  return e;
}

/** Writes the built-in seed rows that are missing (or refreshes their nutrition values). No outbox rows. */
export async function seedBuiltinFoods(): Promise<number> {
  return tx(async () => {
    let added = 0;
    for (const b of BUILTIN_FOODS) {
      const id = builtinFoodId(b.slug);
      const cur = await db.foods.get(id);
      const values = {
        name: b.name,
        kcal_per_serving: b.kcal,
        serving_label: b.serving,
        protein_g: b.protein_g,
        carbs_g: b.carbs_g,
        fat_g: b.fat_g,
      };
      if (!cur) {
        added += 1;
        await db.foods.put({
          id,
          ...values,
          is_builtin: true,
          favorite: false,
          last_used_at: null,
          ...baseFields(SEED_DEVICE, EPOCH_ISO),
        });
      } else if (Object.entries(values).some(([k, v]) => (cur as unknown as Record<string, unknown>)[k] !== v)) {
        await db.foods.put({ ...cur, ...values });
      }
    }
    return added;
  });
}

/** Built-in and user foods that are not deleted, sorted by name. */
export async function listFoods(opts: { includeBuiltin?: boolean } = {}): Promise<Food[]> {
  await seedBuiltinFoods();
  const includeBuiltin = opts.includeBuiltin ?? true;
  const rows = (await db.foods.toArray()).filter((f) => !f.deleted_at && (includeBuiltin || !f.is_builtin));
  return rows.sort((a, b) => a.name.localeCompare(b.name));
}

export async function listFavoriteFoods(): Promise<Food[]> {
  return (await listFoods()).filter((f) => f.favorite);
}

/** Most recently logged foods (last_used_at desc). */
export async function listRecentFoods(limit = 10): Promise<Food[]> {
  return (await listFoods())
    .filter((f) => f.last_used_at)
    .sort((a, b) => (b.last_used_at as string).localeCompare(a.last_used_at as string))
    .slice(0, limit);
}

/** Pool for domain/food-match.ts: live foods with their aliases (built-in aliases come from the data file). */
export async function foodMatchPool(): Promise<FoodPoolItem[]> {
  if (!builtinAliasMap) {
    builtinAliasMap = new Map(BUILTIN_FOODS.map((b) => [builtinFoodId(b.slug), b.aliases]));
  }
  const aliases = builtinAliasMap;
  return (await listFoods()).map((f) => ({
    id: f.id,
    name: f.name,
    aliases: aliases.get(f.id) ?? [],
    kcal_per_serving: f.kcal_per_serving,
    serving_label: f.serving_label,
    is_builtin: f.is_builtin,
    favorite: f.favorite,
    last_used_at: f.last_used_at,
  }));
}

export async function createFood(input: FoodInput): Promise<Food> {
  throwIfInvalid(validateFood(input));
  return tx(async () => {
    const ts = nowIso();
    const device = await getDevice();
    const food: Food = {
      id: uuidv4(),
      ...baseFields(device, ts),
      name: input.name.trim(),
      kcal_per_serving: input.kcal_per_serving,
      serving_label: input.serving_label.trim(),
      protein_g: input.protein_g ?? null,
      carbs_g: input.carbs_g ?? null,
      fat_g: input.fat_g ?? null,
      is_builtin: false,
      favorite: input.favorite ?? false,
      last_used_at: null,
    };
    return save('foods', food, device, ts);
  });
}

export async function updateFood(id: string, patch: Partial<FoodInput>): Promise<Food> {
  await seedBuiltinFoods(); // so a built-in id resolves even before any list call
  return tx(async () => {
    const cur = await db.foods.get(id);
    if (!cur || cur.deleted_at) throw new Error('Food not found.');
    if (cur.is_builtin) throw new Error('Built-in foods cannot be edited. Add your own food instead.');
    const next: FoodInput = {
      name: patch.name ?? cur.name,
      kcal_per_serving: patch.kcal_per_serving ?? cur.kcal_per_serving,
      serving_label: patch.serving_label ?? cur.serving_label,
      protein_g: patch.protein_g !== undefined ? patch.protein_g : cur.protein_g,
      carbs_g: patch.carbs_g !== undefined ? patch.carbs_g : cur.carbs_g,
      fat_g: patch.fat_g !== undefined ? patch.fat_g : cur.fat_g,
      favorite: patch.favorite ?? cur.favorite,
    };
    throwIfInvalid(validateFood(next));
    const device = await getDevice();
    return save('foods', { ...cur, ...next, name: next.name.trim(), serving_label: next.serving_label.trim(), favorite: next.favorite ?? false }, device, nowIso());
  });
}

/** Favourite flag works for built-ins too (kept local). */
export async function setFoodFavorite(id: string, favorite: boolean): Promise<Food> {
  await seedBuiltinFoods();
  return tx(async () => {
    const cur = await db.foods.get(id);
    if (!cur || cur.deleted_at) throw new Error('Food not found.');
    if (cur.is_builtin) {
      const next = { ...cur, favorite };
      await db.foods.put(next);
      return next;
    }
    const device = await getDevice();
    return save('foods', { ...cur, favorite }, device, nowIso());
  });
}

/** Soft-deletes a user food. Existing entries keep their own name and kcal. */
export async function deleteFood(id: string): Promise<Food> {
  await seedBuiltinFoods();
  return tx(async () => {
    const cur = await db.foods.get(id);
    if (!cur) throw new Error('Food not found.');
    if (cur.is_builtin) throw new Error('Built-in foods cannot be deleted.');
    const ts = nowIso();
    const device = await getDevice();
    return save('foods', { ...cur, deleted_at: cur.deleted_at ?? ts }, device, ts);
  });
}

export interface FoodEntryInput {
  date: string;
  meal: MealSlot;
  foodId?: string | null;
  name?: string;
  servings?: number;
  kcal?: number;
  protein_g?: number | null;
  carbs_g?: number | null;
  fat_g?: number | null;
  source?: FoodSource;
}

function validateEntry(e: { date: string; meal: MealSlot; name: string; servings: number; kcal: number; source: FoodSource }): FieldErrors {
  const err: FieldErrors = {};
  if (!isValidDay(e.date)) err.date = 'Pick a valid day.';
  if (!MEALS.includes(e.meal)) err.meal = 'Pick a meal.';
  const n = e.name.trim();
  if (!n) err.name = 'Food name is required.';
  else if (n.length > 120) err.name = 'Name must be 120 characters or fewer.';
  if (!(e.servings > 0 && e.servings <= 100)) err.servings = 'Servings must be above 0 and up to 100.';
  if (!Number.isFinite(e.kcal) || e.kcal < 0 || e.kcal > 20000) err.kcal = 'kcal must be 0 to 20000.';
  if (!FOOD_SOURCES.includes(e.source)) err.source = 'Unknown source.';
  return err;
}

/** Logs a meal item. With foodId, kcal and macros are scaled from that food and it moves to recents. */
export async function logFoodEntry(input: FoodEntryInput): Promise<FoodEntry> {
  if (input.foodId) await seedBuiltinFoods();
  return tx(async () => {
    const ts = nowIso();
    const device = await getDevice();
    const servings = input.servings ?? 1;
    let food: Food | undefined;
    if (input.foodId) {
      food = await db.foods.get(input.foodId);
      if (!food || food.deleted_at) throw new Error('Food not found.');
    }
    const scale = (perServing: number | null | undefined, explicit: number | null | undefined) =>
      explicit !== undefined ? explicit : perServing == null ? null : Math.round(perServing * servings * 10) / 10;
    const kcal = input.kcal ?? (food ? Math.round(food.kcal_per_serving * servings) : 0);
    const entry: FoodEntry = {
      id: uuidv4(),
      ...baseFields(device, ts),
      date: input.date,
      meal: input.meal,
      food_id: food?.id ?? null,
      name: (input.name ?? food?.name ?? '').trim(),
      servings,
      kcal,
      protein_g: scale(food?.protein_g, input.protein_g),
      carbs_g: scale(food?.carbs_g, input.carbs_g),
      fat_g: scale(food?.fat_g, input.fat_g),
      source: input.source ?? 'manual',
    };
    throwIfInvalid(validateEntry(entry));
    if (food) {
      const used = { ...food, last_used_at: ts };
      if (food.is_builtin) await db.foods.put(used);
      else await save('foods', used, device, ts);
    }
    return save('food_entries', entry, device, ts);
  });
}

/**
 * Edits an entry. Changing servings rescales kcal and macros from the entry's own per-serving values,
 * so later food edits never rewrite history.
 */
export async function updateFoodEntry(
  id: string,
  patch: Partial<Pick<FoodEntry, 'date' | 'meal' | 'name' | 'servings' | 'kcal' | 'protein_g' | 'carbs_g' | 'fat_g'>>,
): Promise<FoodEntry> {
  return tx(async () => {
    const cur = await db.food_entries.get(id);
    if (!cur || cur.deleted_at) throw new Error('Entry not found.');
    const servings = patch.servings ?? cur.servings;
    const ratio = cur.servings > 0 ? servings / cur.servings : 1;
    const rescale = (v: number | null) => (v == null ? null : Math.round(v * ratio * 10) / 10);
    const next: FoodEntry = {
      ...cur,
      date: patch.date ?? cur.date,
      meal: patch.meal ?? cur.meal,
      name: (patch.name ?? cur.name).trim(),
      servings,
      kcal: patch.kcal ?? (patch.servings !== undefined ? Math.round(cur.kcal * ratio) : cur.kcal),
      protein_g: patch.protein_g !== undefined ? patch.protein_g : patch.servings !== undefined ? rescale(cur.protein_g) : cur.protein_g,
      carbs_g: patch.carbs_g !== undefined ? patch.carbs_g : patch.servings !== undefined ? rescale(cur.carbs_g) : cur.carbs_g,
      fat_g: patch.fat_g !== undefined ? patch.fat_g : patch.servings !== undefined ? rescale(cur.fat_g) : cur.fat_g,
    };
    throwIfInvalid(validateEntry(next));
    const device = await getDevice();
    return save('food_entries', next, device, nowIso());
  });
}

export async function deleteFoodEntry(id: string): Promise<FoodEntry> {
  return tx(async () => {
    const cur = await db.food_entries.get(id);
    if (!cur) throw new Error('Entry not found.');
    const ts = nowIso();
    const device = await getDevice();
    return save('food_entries', { ...cur, deleted_at: cur.deleted_at ?? ts }, device, ts);
  });
}

/** One day's entries, in meal order then logging order. */
export async function listFoodEntriesForDay(date: string): Promise<FoodEntry[]> {
  const rows = (await db.food_entries.where('date').equals(date).toArray()).filter((e) => !e.deleted_at);
  return rows.sort((a, b) => MEALS.indexOf(a.meal) - MEALS.indexOf(b.meal) || a.created_at.localeCompare(b.created_at));
}

// ---- workouts and weights ----------------------------------------------------

export interface WorkoutInput {
  date: string;
  type: string;
  duration_min: number;
  /** undefined = estimate from MET x latest weight; null = no kcal; number = use as given. */
  kcal?: number | null;
  notes?: string | null;
}

function validateWorkout(w: { date: string; type: string; duration_min: number; notes: string | null }): FieldErrors {
  const e: FieldErrors = {};
  if (!isValidDay(w.date)) e.date = 'Pick a valid day.';
  const t = w.type.trim();
  if (!t) e.type = 'Pick an activity.';
  else if (t.length > 40) e.type = 'Activity must be 40 characters or fewer.';
  if (!Number.isFinite(w.duration_min) || w.duration_min < 0 || w.duration_min > 1440) e.duration_min = 'Duration must be 0 to 1440 minutes.';
  if (w.notes && w.notes.length > 2000) e.notes = 'Notes must be 2000 characters or fewer.';
  return e;
}

async function latestWeightKg(): Promise<number | null> {
  const rows = (await db.weights.toArray()).filter((w) => !w.deleted_at);
  if (rows.length === 0) return null;
  return rows.reduce((best, w) => (w.date > best.date ? w : best)).kg;
}

/** Logs a workout. kcal is estimated from the MET table and the latest weigh-in when not given. */
export async function logWorkout(input: WorkoutInput): Promise<Workout> {
  return tx(async () => {
    const ts = nowIso();
    const device = await getDevice();
    const type = input.type.trim();
    let kcal: number | null = input.kcal === undefined ? null : input.kcal;
    if (input.kcal === undefined) {
      const kg = await latestWeightKg();
      if (kg !== null) kcal = workoutKcal(type, kg, input.duration_min);
    }
    const w: Workout = {
      id: uuidv4(),
      ...baseFields(device, ts),
      date: input.date,
      type,
      duration_min: input.duration_min,
      kcal,
      notes: input.notes?.trim() || null,
    };
    throwIfInvalid(validateWorkout(w));
    if (kcal !== null && (!Number.isFinite(kcal) || kcal < 0)) throw new ValidationError({ kcal: 'kcal must be 0 or more.' });
    return save('workouts', w, device, ts);
  });
}

export async function updateWorkout(id: string, patch: Partial<WorkoutInput>): Promise<Workout> {
  return tx(async () => {
    const cur = await db.workouts.get(id);
    if (!cur || cur.deleted_at) throw new Error('Workout not found.');
    const next = {
      ...cur,
      date: patch.date ?? cur.date,
      type: (patch.type ?? cur.type).trim(),
      duration_min: patch.duration_min ?? cur.duration_min,
      kcal: patch.kcal !== undefined ? patch.kcal : cur.kcal,
      notes: patch.notes !== undefined ? patch.notes?.trim() || null : cur.notes,
    };
    throwIfInvalid(validateWorkout(next));
    const device = await getDevice();
    return save('workouts', next, device, nowIso());
  });
}

export async function deleteWorkout(id: string): Promise<Workout> {
  return tx(async () => {
    const cur = await db.workouts.get(id);
    if (!cur) throw new Error('Workout not found.');
    const ts = nowIso();
    const device = await getDevice();
    return save('workouts', { ...cur, deleted_at: cur.deleted_at ?? ts }, device, ts);
  });
}

export async function listWorkoutsForDay(date: string): Promise<Workout[]> {
  return (await db.workouts.where('date').equals(date).toArray()).filter((w) => !w.deleted_at);
}

/** One weigh-in per day: setting a weight on a day that has one updates it. */
export async function setWeight(date: string, kg: number): Promise<Weight> {
  if (!isValidDay(date)) throw new ValidationError({ date: 'Pick a valid day.' });
  if (!Number.isFinite(kg) || kg < 20 || kg > 400) throw new ValidationError({ kg: 'Weight must be 20 to 400 kg.' });
  return tx(async () => {
    const ts = nowIso();
    const device = await getDevice();
    const cur = (await db.weights.where('date').equals(date).toArray()).find((w) => !w.deleted_at);
    const row: Weight = cur
      ? { ...cur, kg }
      : { id: uuidv4(), ...baseFields(device, ts), date, kg };
    return save('weights', row, device, ts);
  });
}

export async function deleteWeight(id: string): Promise<Weight> {
  return tx(async () => {
    const cur = await db.weights.get(id);
    if (!cur) throw new Error('Weight not found.');
    const ts = nowIso();
    const device = await getDevice();
    return save('weights', { ...cur, deleted_at: cur.deleted_at ?? ts }, device, ts);
  });
}

/** Live weigh-ins from `from` to `to` (both optional, YYYY-MM-DD), oldest first. */
export async function listWeights(range: { from?: string; to?: string } = {}): Promise<Weight[]> {
  return (await db.weights.toArray())
    .filter((w) => !w.deleted_at && (!range.from || w.date >= range.from) && (!range.to || w.date <= range.to))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

// ---- notes, urges, habit science (v1.4 modules; synced, soft delete) ---------

export interface NoteInput {
  title: string;
  body: string;
  date: string | null;
  habit_id: string | null;
  pinned: boolean;
}

export function validateNote(i: NoteInput): FieldErrors {
  const e: FieldErrors = {};
  if (i.title.length > 120) e.title = 'Title must be 120 characters or fewer.';
  if (i.body.length > 20000) e.body = 'Note body must be 20000 characters or fewer.';
  if (i.date !== null && !isValidDay(i.date)) e.date = 'Date is invalid.';
  return e;
}

export async function createNote(input: NoteInput): Promise<Note> {
  const clean = { ...input, title: input.title.trim(), habit_id: input.habit_id || null };
  throwIfInvalid(validateNote(clean));
  return tx(async () => {
    const ts = nowIso();
    const device = await getDevice();
    const note: Note = { id: uuidv4(), ...baseFields(device, ts), ...clean };
    return save('notes', note, device, ts);
  });
}

export async function updateNote(id: string, patch: Partial<NoteInput>): Promise<Note> {
  return tx(async () => {
    const cur = await db.notes.get(id);
    if (!cur || cur.deleted_at) throw new Error('Note not found.');
    const next = { ...cur, ...patch };
    next.title = next.title.trim();
    next.habit_id = next.habit_id || null;
    throwIfInvalid(validateNote(next));
    const device = await getDevice();
    return save('notes', next, device, nowIso());
  });
}

/** Soft delete. The row stays so the delete syncs. */
export async function deleteNote(id: string): Promise<Note> {
  return tx(async () => {
    const cur = await db.notes.get(id);
    if (!cur) throw new Error('Note not found.');
    const ts = nowIso();
    const device = await getDevice();
    return save('notes', { ...cur, deleted_at: cur.deleted_at ?? ts }, device, ts);
  });
}

export interface UrgeInput {
  habit_id: string;
  at: Iso;
  outcome: UrgeOutcome;
  trigger: string | null;
  intensity: number;
  note: string | null;
}

export function validateUrge(i: UrgeInput): FieldErrors {
  const e: FieldErrors = {};
  if (i.outcome !== 'resisted' && i.outcome !== 'slipped') e.outcome = 'Pick resisted or slipped.';
  if (Number.isNaN(Date.parse(i.at))) e.at = 'Time is invalid.';
  if (!Number.isInteger(i.intensity) || i.intensity < 1 || i.intensity > 5) e.intensity = 'Intensity must be 1 to 5.';
  if (i.trigger && i.trigger.length > 120) e.trigger = 'Trigger must be 120 characters or fewer.';
  if (i.note && i.note.length > 280) e.note = 'Note must be 280 characters or fewer.';
  return e;
}

/** Logs one urge. The habit must be live. */
export async function logUrge(input: UrgeInput): Promise<Urge> {
  const clean: UrgeInput = { ...input, trigger: input.trigger?.trim() || null, note: input.note?.trim() || null };
  throwIfInvalid(validateUrge(clean));
  return tx(async () => {
    const habit = await db.habits.get(clean.habit_id);
    if (!habit || habit.deleted_at) throw new ValidationError({ habit_id: 'Habit not found.' });
    const ts = nowIso();
    const device = await getDevice();
    const urge: Urge = { id: uuidv4(), ...baseFields(device, ts), ...clean };
    return save('urges', urge, device, ts);
  });
}

export async function deleteUrge(id: string): Promise<Urge> {
  return tx(async () => {
    const cur = await db.urges.get(id);
    if (!cur) throw new Error('Urge not found.');
    const ts = nowIso();
    const device = await getDevice();
    return save('urges', { ...cur, deleted_at: cur.deleted_at ?? ts }, device, ts);
  });
}

export interface ScienceInput {
  why: string | null;
  cue: string | null;
  reward: string | null;
  when_where: string | null;
  stack_after_habit_id: string | null;
}

export function validateScience(i: Partial<ScienceInput>): FieldErrors {
  const e: FieldErrors = {};
  if (i.why && i.why.length > 500) e.why = 'Why must be 500 characters or fewer.';
  for (const k of ['cue', 'reward', 'when_where'] as const) {
    const v = i[k];
    if (v && v.length > 200) e[k] = 'Must be 200 characters or fewer.';
  }
  return e;
}

/**
 * Sets the habit science fields without touching the habit validation above.
 * Stacking: "after X" must be another live habit, and the chain must not loop back to this habit.
 */
export async function updateHabitScience(id: string, patch: Partial<ScienceInput>): Promise<Habit> {
  const trimmed: Partial<ScienceInput> = {};
  for (const k of ['why', 'cue', 'reward', 'when_where'] as const) {
    if (k in patch) trimmed[k] = patch[k]?.trim() ? patch[k]!.trim() : null;
  }
  if (trimmed.cue) trimmed.cue = cleanCue(trimmed.cue) || null;
  if ('stack_after_habit_id' in patch) trimmed.stack_after_habit_id = patch.stack_after_habit_id || null;
  throwIfInvalid(validateScience(trimmed));
  return tx(async () => {
    const cur = await db.habits.get(id);
    if (!cur || cur.deleted_at) throw new Error('Habit not found.');
    if (trimmed.stack_after_habit_id !== undefined && trimmed.stack_after_habit_id !== null) {
      let hop: string | null = trimmed.stack_after_habit_id;
      const seen = new Set<string>();
      if (hop === id) throw new ValidationError({ stack_after_habit_id: 'A habit cannot follow itself.' });
      while (hop) {
        if (hop === id) throw new ValidationError({ stack_after_habit_id: 'That would make a loop.' });
        if (seen.has(hop)) break;
        seen.add(hop);
        const parent: Habit | undefined = await db.habits.get(hop);
        if (!parent || parent.deleted_at) throw new ValidationError({ stack_after_habit_id: 'Pick an active habit.' });
        hop = parent.stack_after_habit_id;
      }
    }
    const ts = nowIso();
    const device = await getDevice();
    return save('habits', { ...cur, ...trimmed }, device, ts);
  });
}

// ---- body profile for the energy target (v1.4 Log module; own section, synced via settings) ----

export interface BodyProfileInput {
  sex: Settings['sex'];
  birth_year: number | null;
  height_cm: number | null;
  activity_level: Settings['activity_level'];
  target_rate_kg_week: number | null;
  kcal_target_override: number | null;
}

export function validateBodyProfile(p: BodyProfileInput): FieldErrors {
  const e: FieldErrors = {};
  if (p.sex !== null && p.sex !== 'female' && p.sex !== 'male') e.sex = 'Pick a sex or leave it unset.';
  const year = new Date().getFullYear();
  if (p.birth_year !== null && !(Number.isInteger(p.birth_year) && p.birth_year >= 1920 && p.birth_year <= year - 5)) e.birth_year = 'Birth year looks wrong.';
  if (p.height_cm !== null && !(p.height_cm >= 100 && p.height_cm <= 250)) e.height_cm = 'Height must be 100 to 250 cm.';
  if (p.activity_level !== null && !['sedentary', 'light', 'moderate', 'active'].includes(p.activity_level)) e.activity_level = 'Unknown activity level.';
  if (p.target_rate_kg_week !== null && !(p.target_rate_kg_week >= 0 && p.target_rate_kg_week <= 2)) e.target_rate_kg_week = 'Pace must be 0 to 2 kg a week.';
  if (p.kcal_target_override !== null && !(p.kcal_target_override >= 800 && p.kcal_target_override <= 6000)) e.kcal_target_override = 'Target must be 800 to 6000 kcal.';
  return e;
}

export async function updateBodyProfile(patch: Partial<BodyProfileInput>): Promise<Settings> {
  return tx(async () => {
    const cur = await db.settings.get(SETTINGS_ID);
    if (!cur) throw new Error('Settings missing.');
    const next: BodyProfileInput = {
      sex: cur.sex,
      birth_year: cur.birth_year,
      height_cm: cur.height_cm,
      activity_level: cur.activity_level,
      target_rate_kg_week: cur.target_rate_kg_week,
      kcal_target_override: cur.kcal_target_override,
      ...patch,
    };
    throwIfInvalid(validateBodyProfile(next));
    const ts = nowIso();
    const device = await getDevice();
    return save('settings', { ...cur, ...next }, device, ts);
  });
}
