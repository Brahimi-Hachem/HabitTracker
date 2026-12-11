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
  // v1.4 habit science (all optional, nullable)
  why: string | null;
  cue: string | null;
  reward: string | null;
  stack_after_habit_id: string | null;
  when_where: string | null;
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
  // v1.4 body profile (goal is lose-only for now)
  sex: 'female' | 'male' | null;
  birth_year: number | null;
  height_cm: number | null;
  activity_level: 'sedentary' | 'light' | 'moderate' | 'active' | null;
  goal: 'lose';
  target_rate_kg_week: number | null;
  kcal_target_override: number | null;
  timezone: string | null; // IANA, for habit reminder times
}

// ---- v1.4+ modules (see work/2026-12-10-habit-tracker/spec.md section 8) ----

export interface Food extends Common {
  name: string;
  kcal_per_serving: number;
  serving_label: string;
  protein_g: number | null;
  carbs_g: number | null;
  fat_g: number | null;
  is_builtin: boolean;
  favorite: boolean;
  last_used_at: Iso | null;
}

export type MealSlot = 'breakfast' | 'lunch' | 'dinner' | 'snack';
export type FoodSource = 'manual' | 'voice';

export interface FoodEntry extends Common {
  date: string;
  meal: MealSlot;
  food_id: string | null;
  name: string;
  servings: number;
  kcal: number;
  protein_g: number | null;
  carbs_g: number | null;
  fat_g: number | null;
  source: FoodSource;
}

export interface Workout extends Common {
  date: string;
  type: string;
  duration_min: number;
  kcal: number | null;
  notes: string | null;
}

export interface Weight extends Common {
  date: string;
  kg: number;
}

export interface Note extends Common {
  title: string;
  body: string;
  date: string | null;
  habit_id: string | null;
  pinned: boolean;
}

export type UrgeOutcome = 'resisted' | 'slipped';

export interface Urge extends Common {
  habit_id: string;
  at: Iso;
  outcome: UrgeOutcome;
  trigger: string | null;
  intensity: number;
  note: string | null;
}

export type Recurrence = 'none' | 'daily' | 'weekly' | 'monthly';

export interface PlannerEvent extends Common {
  title: string;
  start_at: Iso;
  end_at: Iso | null;
  timezone: string;
  all_day: boolean;
  recurrence: Recurrence;
  reminder_minutes_before: number[];
  location: string | null;
  notes: string | null;
  color: string;
}

export interface PushSubscription extends Common {
  endpoint: string;
  p256dh: string;
  auth: string;
  device_label: string | null;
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

/** Every table that syncs to Supabase. Parents before children is decided in mapping.ts (SYNC_ORDER). */
export type SyncTable = 'habits' | 'check_ins' | 'categories' | 'settings'
  | 'foods' | 'food_entries' | 'workouts' | 'weights' | 'notes' | 'urges' | 'planner_events' | 'push_subscriptions';

export class HabitDB extends Dexie {
  habits!: Table<Habit, string>;
  check_ins!: Table<CheckIn, string>;
  categories!: Table<Category, string>;
  settings!: Table<Settings, string>;
  devices!: Table<Device, string>;
  outbox!: Table<OutboxRow, number>;
  meta!: Table<MetaRow, string>;
  foods!: Table<Food, string>;
  food_entries!: Table<FoodEntry, string>;
  workouts!: Table<Workout, string>;
  weights!: Table<Weight, string>;
  notes!: Table<Note, string>;
  urges!: Table<Urge, string>;
  planner_events!: Table<PlannerEvent, string>;
  push_subscriptions!: Table<PushSubscription, string>;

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
    // v2: v1.4+ modules. Only new tables need stores; new fields on existing tables need no index.
    this.version(2).stores({
      foods: 'id, updated_at, deleted_at, last_used_at, favorite',
      food_entries: 'id, updated_at, deleted_at, date, food_id',
      workouts: 'id, updated_at, deleted_at, date',
      weights: 'id, updated_at, deleted_at, date',
      notes: 'id, updated_at, deleted_at, habit_id, date, pinned',
      urges: 'id, updated_at, deleted_at, habit_id, at',
      planner_events: 'id, updated_at, deleted_at, start_at',
      push_subscriptions: 'id, updated_at, deleted_at, endpoint',
    });
  }
}

export const db = new HabitDB();
