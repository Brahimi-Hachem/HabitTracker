// Local (Dexie) <-> remote (Supabase) row mapping. Column whitelists keep unknown local fields off the wire.
import type { SyncTable } from '../db/schema';

export type Row = Record<string, unknown>;

/** Local settings record id. Remote settings are keyed by user_id. */
export const SETTINGS_LOCAL_ID = 'singleton';
/** Parents before children, so check-ins never reach the server before their habit. */
export const SYNC_ORDER: SyncTable[] = ['habits', 'categories', 'settings', 'check_ins'];
export const EPOCH_CURSOR = '1970-01-01T00:00:00.000Z';

const COMMON = ['created_at', 'updated_at', 'deleted_at', 'device_id'];
const COLS: Record<SyncTable, string[]> = {
  habits: ['id', ...COMMON, 'name', 'kind', 'type', 'target', 'unit', 'schedule_type', 'schedule_days', 'schedule_n',
    'start_date', 'category_id', 'color', 'icon', 'position', 'archived_at', 'notes', 'reminder_time'],
  categories: ['id', ...COMMON, 'name', 'color', 'icon', 'position'],
  check_ins: ['id', ...COMMON, 'habit_id', 'date', 'status', 'value', 'note'],
  settings: [...COMMON, 'day_start_hour', 'week_start', 'theme', 'freeze_allowance_per_month', 'trash_days',
    'backup_reminder_last_export', 'reminder_time_default', 'daily_digest_time'],
};
const TS_FIELDS = ['created_at', 'updated_at', 'deleted_at', 'archived_at', 'backup_reminder_last_export'];

/** Upsert conflict target. Habits/categories/check_ins: PK (user_id, id). Settings: user_id. */
export const ON_CONFLICT: Record<SyncTable, string> = {
  habits: 'user_id,id',
  categories: 'user_id,id',
  check_ins: 'user_id,id',
  settings: 'user_id',
};

/** Full record state for upsert (same key set for every row of a table). */
export function toRemote(table: SyncTable, rec: Row, userId: string): Row {
  const out: Row = { user_id: userId };
  for (const c of COLS[table]) out[c] = rec[c] ?? null;
  return out;
}

/** Remote row -> local record. Timestamps normalised to ISO with Z. */
export function fromRemote(table: SyncTable, row: Row): Row & { id: string; updated_at: string; device_id: string } {
  const local: Row = {};
  for (const c of COLS[table]) local[c] = row[c] ?? null;
  for (const c of TS_FIELDS) {
    if (typeof local[c] === 'string') local[c] = new Date(local[c] as string).toISOString();
  }
  if (table === 'settings') local.id = SETTINGS_LOCAL_ID;
  return local as Row & { id: string; updated_at: string; device_id: string };
}
