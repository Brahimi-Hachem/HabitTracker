// Local (Dexie) <-> remote (Supabase) row mapping. One config entry per synced table; the engine
// reads only this file. Column whitelists keep unknown local fields off the wire.
// New synced table = SyncTable member (db/schema.ts) + SYNC_TABLES entry here + SQL migration.
import type { SyncTable } from '../db/schema';

export type Row = Record<string, unknown>;

export interface SyncTableDef {
  /** Wire columns sent on upsert and read on pull. `id` included; `user_id` is added by toRemote. */
  columns: string[];
  /** Upsert conflict target. Most tables: user_id,id. Settings: user_id. */
  onConflict: string;
  /** One row per user (settings): local id is SETTINGS_LOCAL_ID, remote key is user_id. */
  singleton?: boolean;
  /** Used when a local record lacks a field the server requires (NOT NULL columns). */
  defaults?: Row;
  /** True for local-only records that must never reach the server (e.g. built-in seed foods). */
  localOnly?: (rec: Row) => boolean;
}

/** Local settings record id. Remote settings are keyed by user_id. */
export const SETTINGS_LOCAL_ID = 'singleton';
export const EPOCH_CURSOR = '1970-01-01T00:00:00.000Z';

const COMMON = ['id', 'created_at', 'updated_at', 'deleted_at', 'device_id'];
const COMMON_NO_ID = ['created_at', 'updated_at', 'deleted_at', 'device_id'];
const ROW_KEY = 'user_id,id';

export const SYNC_TABLES: Record<SyncTable, SyncTableDef> = {
  habits: {
    onConflict: ROW_KEY,
    columns: [...COMMON, 'name', 'kind', 'type', 'target', 'unit', 'schedule_type', 'schedule_days', 'schedule_n',
      'start_date', 'category_id', 'color', 'icon', 'position', 'archived_at', 'notes', 'reminder_time',
      'why', 'cue', 'reward', 'stack_after_habit_id', 'when_where'],
  },
  categories: {
    onConflict: ROW_KEY,
    columns: [...COMMON, 'name', 'color', 'icon', 'position'],
  },
  settings: {
    onConflict: 'user_id',
    singleton: true,
    columns: [...COMMON_NO_ID, 'day_start_hour', 'week_start', 'theme', 'freeze_allowance_per_month', 'trash_days',
      'backup_reminder_last_export', 'reminder_time_default', 'daily_digest_time',
      'sex', 'birth_year', 'height_cm', 'activity_level', 'goal', 'target_rate_kg_week', 'kcal_target_override', 'timezone'],
    defaults: { goal: 'lose' },
  },
  check_ins: {
    onConflict: ROW_KEY,
    columns: [...COMMON, 'habit_id', 'date', 'status', 'value', 'note'],
  },
  foods: {
    onConflict: ROW_KEY,
    columns: [...COMMON, 'name', 'kcal_per_serving', 'serving_label', 'protein_g', 'carbs_g', 'fat_g',
      'is_builtin', 'favorite', 'last_used_at'],
    defaults: { is_builtin: false, favorite: false },
    localOnly: (rec) => rec.is_builtin === true,
  },
  food_entries: {
    onConflict: ROW_KEY,
    columns: [...COMMON, 'date', 'meal', 'food_id', 'name', 'servings', 'kcal', 'protein_g', 'carbs_g', 'fat_g', 'source'],
    defaults: { servings: 1, source: 'manual' },
  },
  workouts: {
    onConflict: ROW_KEY,
    columns: [...COMMON, 'date', 'type', 'duration_min', 'kcal', 'notes'],
  },
  weights: {
    onConflict: ROW_KEY,
    columns: [...COMMON, 'date', 'kg'],
  },
  notes: {
    onConflict: ROW_KEY,
    columns: [...COMMON, 'title', 'body', 'date', 'habit_id', 'pinned'],
    defaults: { title: '', body: '', pinned: false },
  },
  urges: {
    onConflict: ROW_KEY,
    columns: [...COMMON, 'habit_id', 'at', 'outcome', 'trigger', 'intensity', 'note'],
  },
  planner_events: {
    onConflict: ROW_KEY,
    columns: [...COMMON, 'title', 'start_at', 'end_at', 'timezone', 'all_day', 'recurrence',
      'reminder_minutes_before', 'location', 'notes', 'color'],
    defaults: { all_day: false, recurrence: 'none', reminder_minutes_before: [], color: '#2f7d6d' },
  },
  push_subscriptions: {
    onConflict: ROW_KEY,
    columns: [...COMMON, 'endpoint', 'p256dh', 'auth', 'device_label'],
  },
};

/** Push order: a table is sent after the tables it points to. No FK exists, so this only trims retries. */
export const SYNC_ORDER: SyncTable[] = [
  'habits', 'categories', 'settings', 'check_ins',
  'foods', 'food_entries', 'workouts', 'weights', 'notes', 'urges', 'planner_events', 'push_subscriptions',
];

/** Timestamp columns are normalised to ISO with Z on pull. */
function isTimestamp(col: string): boolean {
  return col === 'at' || col.endsWith('_at') || col === 'backup_reminder_last_export';
}

/** Full record state for upsert (same key set for every row of a table). */
export function toRemote(table: SyncTable, rec: Row, userId: string): Row {
  const def = SYNC_TABLES[table];
  const out: Row = { user_id: userId };
  for (const c of def.columns) out[c] = rec[c] ?? def.defaults?.[c] ?? null;
  return out;
}

/** Remote row -> local record. Timestamps normalised to ISO with Z. */
export function fromRemote(table: SyncTable, row: Row): Row & { id: string; updated_at: string; device_id: string } {
  const def = SYNC_TABLES[table];
  const local: Row = {};
  for (const c of def.columns) local[c] = row[c] ?? null;
  for (const c of def.columns) {
    if (isTimestamp(c) && typeof local[c] === 'string') local[c] = new Date(local[c] as string).toISOString();
  }
  if (def.singleton) local.id = SETTINGS_LOCAL_ID;
  return local as Row & { id: string; updated_at: string; device_id: string };
}
