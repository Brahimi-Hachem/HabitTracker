// Dexie (IndexedDB) schema. Version 1 already holds every table and field from
// spec section 3, so later phases (sync, push, timers) need no migration.
import Dexie, { type Table } from 'dexie';

export type Iso = string; // ISO 8601 UTC, ms precision, Z suffix

export interface Common {
  id: string;
  created_at: Iso;
  updated_at: Iso;
  deleted_at: Iso | null;
  device_id: string;
}

export type HabitKind = 'build' | 'quit';
export type HabitType = 'check' | 'count' | 'timer';
export type ScheduleType = 'daily' | 'weekdays' | 'per_week' | 'per_month' | 'every_n_days';

export interface Habit extends Common {
  name: string;
  kind: HabitKind;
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
  position: number;
  archived_at: Iso | null;
  notes: string | null;
  reminder_time: string | null;
}

export type CheckStatus = 'done' | 'skip' | 'freeze' | 'slip';

export interface CheckIn extends Common {
  habit_id: string;
  date: string;
  status: CheckStatus;
  value: number | null;
  note: string | null;
}

export interface Category extends Common {
  name: string;
  color: string;
  icon: string | null;
  position: number;
}

export interface Settings extends Common {
  day_start_hour: number;
  week_start: 'sat' | 'sun' | 'mon';
  theme: 'system' | 'light' | 'dark';
  freeze_allowance_per_month: number;
  trash_days: number;
  backup_reminder_last_export: Iso | null;
  reminder_time_default: string | null;
  daily_digest_time: string | null;
}

export interface Device extends Common {
  name: string;
  last_seen_at: Iso;
  push_endpoint: string | null;
  push_keys: Record<string, string> | null;
}

export interface OutboxRow {
  id?: number;
  table: SyncTable;
  record_id: string;
  created_at: Iso;
  attempts: number;
}

export interface MetaRow {
  key: string;
  value: unknown;
}

export type SyncTable = 'habits' | 'check_ins' | 'categories' | 'settings';

export class HabitDB extends Dexie {
  habits!: Table<Habit, string>;
  check_ins!: Table<CheckIn, string>;
  categories!: Table<Category, string>;
  settings!: Table<Settings, string>;
  devices!: Table<Device, string>;
  outbox!: Table<OutboxRow, number>;
  meta!: Table<MetaRow, string>;

  constructor() {
    super('habits-db');
    this.version(1).stores({
      habits: 'id, updated_at, archived_at, deleted_at',
      check_ins: 'id, [habit_id+date], date, updated_at',
      categories: 'id, updated_at',
      settings: 'id',
      devices: 'id',
      outbox: '++id, &[table+record_id]',
      meta: 'key',
    });
  }
}

export const db = new HabitDB();
