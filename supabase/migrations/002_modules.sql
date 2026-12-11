-- Habit Tracker v1.4+ modules schema (foods, food log, workouts, weights, notes, urges,
-- planner, push subscriptions) + habit-science fields + body profile on settings.
-- Requires 001_init.sql (uses sync_before_write and the same RLS pattern).
-- Safe to re-run (idempotent). Paste the whole file into the Supabase SQL Editor.
-- Soft deletes only: there is deliberately NO delete policy on any table.
-- No foreign keys between sync tables (same as 001): children may sync before parents.

-- ------------------------------------------------ extend existing tables
-- Habit science fields (why / cue / reward / stacking / when-where).
alter table public.habits add column if not exists why text check (why is null or char_length(why) <= 500);
alter table public.habits add column if not exists cue text check (cue is null or char_length(cue) <= 200);
alter table public.habits add column if not exists reward text check (reward is null or char_length(reward) <= 200);
alter table public.habits add column if not exists stack_after_habit_id uuid;
alter table public.habits add column if not exists when_where text check (when_where is null or char_length(when_where) <= 200);

-- Body / profile fields on the singleton settings row.
alter table public.settings add column if not exists sex text check (sex is null or sex in ('female', 'male'));
alter table public.settings add column if not exists birth_year integer check (birth_year is null or birth_year between 1900 and 2100);
alter table public.settings add column if not exists height_cm double precision check (height_cm is null or height_cm between 50 and 250);
alter table public.settings add column if not exists activity_level text check (activity_level is null or activity_level in ('sedentary', 'light', 'moderate', 'active'));
alter table public.settings add column if not exists goal text not null default 'lose' check (goal in ('lose'));
alter table public.settings add column if not exists target_rate_kg_week double precision check (target_rate_kg_week is null or target_rate_kg_week between 0 and 2);
alter table public.settings add column if not exists kcal_target_override integer check (kcal_target_override is null or kcal_target_override between 800 and 6000);

-- ---------------------------------------------------------------- tables
create table if not exists public.foods (
  id            uuid             not null,
  user_id       uuid             not null default auth.uid() references auth.users (id) on delete cascade,
  created_at    timestamptz      not null,
  updated_at    timestamptz      not null,
  deleted_at    timestamptz,
  device_id     text             not null,
  name          text             not null check (char_length(name) between 1 and 80),
  kcal_per_serving double precision not null check (kcal_per_serving >= 0),
  serving_label text             not null check (char_length(serving_label) between 1 and 40),
  protein_g     double precision check (protein_g is null or protein_g >= 0),
  carbs_g       double precision check (carbs_g is null or carbs_g >= 0),
  fat_g         double precision check (fat_g is null or fat_g >= 0),
  is_builtin    boolean          not null default false,
  favorite      boolean          not null default false,
  last_used_at  timestamptz,
  server_updated_at timestamptz  not null default clock_timestamp(),
  primary key (user_id, id)
);

create table if not exists public.food_entries (
  id            uuid             not null,
  user_id       uuid             not null default auth.uid() references auth.users (id) on delete cascade,
  created_at    timestamptz      not null,
  updated_at    timestamptz      not null,
  deleted_at    timestamptz,
  device_id     text             not null,
  date          date             not null,
  meal          text             not null check (meal in ('breakfast', 'lunch', 'dinner', 'snack')),
  food_id       uuid,
  name          text             not null check (char_length(name) between 1 and 120),
  servings      double precision not null default 1 check (servings > 0 and servings <= 100),
  kcal          double precision not null check (kcal >= 0),
  protein_g     double precision check (protein_g is null or protein_g >= 0),
  carbs_g       double precision check (carbs_g is null or carbs_g >= 0),
  fat_g         double precision check (fat_g is null or fat_g >= 0),
  source        text             not null default 'manual' check (source in ('manual', 'voice')),
  server_updated_at timestamptz  not null default clock_timestamp(),
  primary key (user_id, id)
);

create table if not exists public.workouts (
  id            uuid             not null,
  user_id       uuid             not null default auth.uid() references auth.users (id) on delete cascade,
  created_at    timestamptz      not null,
  updated_at    timestamptz      not null,
  deleted_at    timestamptz,
  device_id     text             not null,
  date          date             not null,
  type          text             not null check (char_length(type) between 1 and 40),
  duration_min  integer          not null check (duration_min between 0 and 1440),
  kcal          double precision check (kcal is null or kcal >= 0),
  notes         text             check (notes is null or char_length(notes) <= 2000),
  server_updated_at timestamptz  not null default clock_timestamp(),
  primary key (user_id, id)
);

-- One weigh-in per day (same rule as check_ins: a second id for the same day is rejected).
create table if not exists public.weights (
  id            uuid             not null,
  user_id       uuid             not null default auth.uid() references auth.users (id) on delete cascade,
  created_at    timestamptz      not null,
  updated_at    timestamptz      not null,
  deleted_at    timestamptz,
  device_id     text             not null,
  date          date             not null,
  kg            double precision not null check (kg between 20 and 400),
  server_updated_at timestamptz  not null default clock_timestamp(),
  primary key (user_id, id),
  unique (user_id, date)
);

create table if not exists public.notes (
  id            uuid             not null,
  user_id       uuid             not null default auth.uid() references auth.users (id) on delete cascade,
  created_at    timestamptz      not null,
  updated_at    timestamptz      not null,
  deleted_at    timestamptz,
  device_id     text             not null,
  title         text             not null default '' check (char_length(title) <= 120),
  body          text             not null default '' check (char_length(body) <= 20000),
  date          date,
  habit_id      uuid,
  pinned        boolean          not null default false,
  server_updated_at timestamptz  not null default clock_timestamp(),
  primary key (user_id, id)
);

create table if not exists public.urges (
  id            uuid             not null,
  user_id       uuid             not null default auth.uid() references auth.users (id) on delete cascade,
  created_at    timestamptz      not null,
  updated_at    timestamptz      not null,
  deleted_at    timestamptz,
  device_id     text             not null,
  habit_id      uuid             not null,
  at            timestamptz      not null,
  outcome       text             not null check (outcome in ('resisted', 'slipped')),
  trigger       text             check (trigger is null or char_length(trigger) <= 120),
  intensity     integer          not null check (intensity between 1 and 5),
  note          text             check (note is null or char_length(note) <= 280),
  server_updated_at timestamptz  not null default clock_timestamp(),
  primary key (user_id, id)
);

create table if not exists public.planner_events (
  id            uuid             not null,
  user_id       uuid             not null default auth.uid() references auth.users (id) on delete cascade,
  created_at    timestamptz      not null,
  updated_at    timestamptz      not null,
  deleted_at    timestamptz,
  device_id     text             not null,
  title         text             not null check (char_length(title) between 1 and 120),
  start_at      timestamptz      not null,
  end_at        timestamptz,
  timezone      text             not null check (char_length(timezone) between 1 and 64),
  all_day       boolean          not null default false,
  recurrence    text             not null default 'none' check (recurrence in ('none', 'daily', 'weekly', 'monthly')),
  reminder_minutes_before integer[] not null default '{}',
  location      text             check (location is null or char_length(location) <= 200),
  notes         text             check (notes is null or char_length(notes) <= 2000),
  color         text             not null default '#2f7d6d' check (char_length(color) between 4 and 20),
  server_updated_at timestamptz  not null default clock_timestamp(),
  primary key (user_id, id),
  check (end_at is null or end_at >= start_at)
);

-- Web Push subscriptions, one per browser/device. p256dh/auth are per-subscription keys (owner-only via RLS).
create table if not exists public.push_subscriptions (
  id            uuid             not null,
  user_id       uuid             not null default auth.uid() references auth.users (id) on delete cascade,
  created_at    timestamptz      not null,
  updated_at    timestamptz      not null,
  deleted_at    timestamptz,
  device_id     text             not null,
  endpoint      text             not null check (char_length(endpoint) between 1 and 2048),
  p256dh        text             not null check (char_length(p256dh) between 1 and 200),
  auth          text             not null check (char_length(auth) between 1 and 200),
  device_label  text             check (device_label is null or char_length(device_label) <= 80),
  server_updated_at timestamptz  not null default clock_timestamp(),
  primary key (user_id, id),
  unique (user_id, endpoint)
);

-- Server-only dedupe log for push sends (written by the cron/Edge Function with the service role).
-- Not synced to devices: no client grant, no policy (clients cannot read or write).
create table if not exists public.notification_log (
  id            uuid             primary key default gen_random_uuid(),
  user_id       uuid             not null default auth.uid() references auth.users (id) on delete cascade,
  created_at    timestamptz      not null default clock_timestamp(),
  event_id      uuid             not null,
  fire_at       timestamptz      not null,
  sent_at       timestamptz,
  unique (user_id, event_id, fire_at)
);

-- Pull cursor index: rows changed since a server_updated_at value.
create index if not exists foods_pull_idx           on public.foods (user_id, server_updated_at);
create index if not exists food_entries_pull_idx    on public.food_entries (user_id, server_updated_at);
create index if not exists workouts_pull_idx        on public.workouts (user_id, server_updated_at);
create index if not exists weights_pull_idx         on public.weights (user_id, server_updated_at);
create index if not exists notes_pull_idx           on public.notes (user_id, server_updated_at);
create index if not exists urges_pull_idx           on public.urges (user_id, server_updated_at);
create index if not exists planner_events_pull_idx  on public.planner_events (user_id, server_updated_at);
create index if not exists push_subscriptions_pull_idx on public.push_subscriptions (user_id, server_updated_at);
-- Cron scan: events with reminders, by start time.
create index if not exists planner_events_start_idx on public.planner_events (user_id, start_at) where deleted_at is null;

-- ------------------------------------------------ LWW trigger (same guard as 001)
drop trigger if exists foods_sync_before_write on public.foods;
create trigger foods_sync_before_write before insert or update on public.foods
  for each row execute function public.sync_before_write();

drop trigger if exists food_entries_sync_before_write on public.food_entries;
create trigger food_entries_sync_before_write before insert or update on public.food_entries
  for each row execute function public.sync_before_write();

drop trigger if exists workouts_sync_before_write on public.workouts;
create trigger workouts_sync_before_write before insert or update on public.workouts
  for each row execute function public.sync_before_write();

drop trigger if exists weights_sync_before_write on public.weights;
create trigger weights_sync_before_write before insert or update on public.weights
  for each row execute function public.sync_before_write();

drop trigger if exists notes_sync_before_write on public.notes;
create trigger notes_sync_before_write before insert or update on public.notes
  for each row execute function public.sync_before_write();

drop trigger if exists urges_sync_before_write on public.urges;
create trigger urges_sync_before_write before insert or update on public.urges
  for each row execute function public.sync_before_write();

drop trigger if exists planner_events_sync_before_write on public.planner_events;
create trigger planner_events_sync_before_write before insert or update on public.planner_events
  for each row execute function public.sync_before_write();

drop trigger if exists push_subscriptions_sync_before_write on public.push_subscriptions;
create trigger push_subscriptions_sync_before_write before insert or update on public.push_subscriptions
  for each row execute function public.sync_before_write();

-- ------------------------------------------------------------------ RLS
-- Only select / insert / update, own rows only. No delete policy = no hard deletes.
alter table public.foods              enable row level security;
alter table public.food_entries       enable row level security;
alter table public.workouts           enable row level security;
alter table public.weights            enable row level security;
alter table public.notes              enable row level security;
alter table public.urges              enable row level security;
alter table public.planner_events     enable row level security;
alter table public.push_subscriptions enable row level security;
alter table public.notification_log   enable row level security;

drop policy if exists foods_select on public.foods;
drop policy if exists foods_insert on public.foods;
drop policy if exists foods_update on public.foods;
create policy foods_select on public.foods for select to authenticated using (user_id = auth.uid());
create policy foods_insert on public.foods for insert to authenticated with check (user_id = auth.uid());
create policy foods_update on public.foods for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists food_entries_select on public.food_entries;
drop policy if exists food_entries_insert on public.food_entries;
drop policy if exists food_entries_update on public.food_entries;
create policy food_entries_select on public.food_entries for select to authenticated using (user_id = auth.uid());
create policy food_entries_insert on public.food_entries for insert to authenticated with check (user_id = auth.uid());
create policy food_entries_update on public.food_entries for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists workouts_select on public.workouts;
drop policy if exists workouts_insert on public.workouts;
drop policy if exists workouts_update on public.workouts;
create policy workouts_select on public.workouts for select to authenticated using (user_id = auth.uid());
create policy workouts_insert on public.workouts for insert to authenticated with check (user_id = auth.uid());
create policy workouts_update on public.workouts for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists weights_select on public.weights;
drop policy if exists weights_insert on public.weights;
drop policy if exists weights_update on public.weights;
create policy weights_select on public.weights for select to authenticated using (user_id = auth.uid());
create policy weights_insert on public.weights for insert to authenticated with check (user_id = auth.uid());
create policy weights_update on public.weights for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists notes_select on public.notes;
drop policy if exists notes_insert on public.notes;
drop policy if exists notes_update on public.notes;
create policy notes_select on public.notes for select to authenticated using (user_id = auth.uid());
create policy notes_insert on public.notes for insert to authenticated with check (user_id = auth.uid());
create policy notes_update on public.notes for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists urges_select on public.urges;
drop policy if exists urges_insert on public.urges;
drop policy if exists urges_update on public.urges;
create policy urges_select on public.urges for select to authenticated using (user_id = auth.uid());
create policy urges_insert on public.urges for insert to authenticated with check (user_id = auth.uid());
create policy urges_update on public.urges for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists planner_events_select on public.planner_events;
drop policy if exists planner_events_insert on public.planner_events;
drop policy if exists planner_events_update on public.planner_events;
create policy planner_events_select on public.planner_events for select to authenticated using (user_id = auth.uid());
create policy planner_events_insert on public.planner_events for insert to authenticated with check (user_id = auth.uid());
create policy planner_events_update on public.planner_events for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists push_subscriptions_select on public.push_subscriptions;
drop policy if exists push_subscriptions_insert on public.push_subscriptions;
drop policy if exists push_subscriptions_update on public.push_subscriptions;
create policy push_subscriptions_select on public.push_subscriptions for select to authenticated using (user_id = auth.uid());
create policy push_subscriptions_insert on public.push_subscriptions for insert to authenticated with check (user_id = auth.uid());
create policy push_subscriptions_update on public.push_subscriptions for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

-- notification_log: server-only. RLS on + no policy = clients see/write nothing (service role bypasses RLS).
drop policy if exists notification_log_select on public.notification_log;

-- ------------------------------------------------ grants (least privilege)
-- Anonymous (signed-out) role gets nothing. Keep the API role away from delete too.
revoke all on public.foods, public.food_entries, public.workouts, public.weights, public.notes,
  public.urges, public.planner_events, public.push_subscriptions, public.notification_log from anon;
revoke delete on public.foods, public.food_entries, public.workouts, public.weights, public.notes,
  public.urges, public.planner_events, public.push_subscriptions, public.notification_log from authenticated;
revoke truncate, trigger, references on public.foods, public.food_entries, public.workouts, public.weights,
  public.notes, public.urges, public.planner_events, public.push_subscriptions, public.notification_log from authenticated;
-- notification_log is server-only: no client privileges at all.
revoke all on public.notification_log from authenticated;
