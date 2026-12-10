-- Habit Tracker v1.1 sync schema (Supabase / Postgres).
-- Safe to re-run (idempotent). Paste the whole file into the Supabase SQL Editor.
-- Soft deletes only: there is deliberately NO delete policy on any table.

-- ---------------------------------------------------------------- tables
create table if not exists public.habits (
  id            uuid             not null,
  user_id       uuid             not null default auth.uid() references auth.users (id) on delete cascade,
  created_at    timestamptz      not null,
  updated_at    timestamptz      not null,
  deleted_at    timestamptz,
  device_id     text             not null,
  name          text             not null check (char_length(name) between 1 and 60),
  kind          text             not null check (kind in ('build', 'quit')),
  type          text             not null check (type in ('check', 'count', 'timer')),
  target        double precision,
  unit          text,
  schedule_type text             not null check (schedule_type in ('daily', 'weekdays', 'per_week', 'per_month', 'every_n_days')),
  schedule_days int[],
  schedule_n    integer,
  start_date    date             not null,
  category_id   uuid,
  color         text             not null,
  icon          text             not null,
  position      double precision not null default 0,
  archived_at   timestamptz,
  notes         text             check (notes is null or char_length(notes) <= 2000),
  reminder_time text,
  server_updated_at timestamptz  not null default clock_timestamp(),
  primary key (user_id, id)
);

create table if not exists public.categories (
  id            uuid             not null,
  user_id       uuid             not null default auth.uid() references auth.users (id) on delete cascade,
  created_at    timestamptz      not null,
  updated_at    timestamptz      not null,
  deleted_at    timestamptz,
  device_id     text             not null,
  name          text             not null check (char_length(name) between 1 and 30),
  color         text             not null,
  icon          text,
  position      double precision not null default 0,
  server_updated_at timestamptz  not null default clock_timestamp(),
  primary key (user_id, id)
);

create table if not exists public.check_ins (
  id            uuid             not null,
  user_id       uuid             not null default auth.uid() references auth.users (id) on delete cascade,
  created_at    timestamptz      not null,
  updated_at    timestamptz      not null,
  deleted_at    timestamptz,
  device_id     text             not null,
  habit_id      uuid             not null,
  date          date             not null,
  status        text             not null check (status in ('done', 'skip', 'freeze', 'slip')),
  value         double precision,
  note          text             check (note is null or char_length(note) <= 280),
  server_updated_at timestamptz  not null default clock_timestamp(),
  primary key (user_id, id),
  unique (user_id, habit_id, date)
);

-- One settings row per user. Local id 'singleton' maps to user_id (sync layer).
create table if not exists public.settings (
  user_id       uuid             primary key default auth.uid() references auth.users (id) on delete cascade,
  created_at    timestamptz      not null,
  updated_at    timestamptz      not null,
  deleted_at    timestamptz,
  device_id     text             not null,
  day_start_hour integer         not null default 0 check (day_start_hour between 0 and 6),
  week_start    text             not null default 'sat' check (week_start in ('sat', 'sun', 'mon')),
  theme         text             not null default 'system' check (theme in ('system', 'light', 'dark')),
  freeze_allowance_per_month integer not null default 2,
  trash_days    integer          not null default 30,
  backup_reminder_last_export timestamptz,
  reminder_time_default text,
  daily_digest_time text,
  server_updated_at timestamptz  not null default clock_timestamp()
);

-- Pull cursor index: rows changed since a server_updated_at value.
create index if not exists habits_pull_idx     on public.habits (user_id, server_updated_at);
create index if not exists categories_pull_idx on public.categories (user_id, server_updated_at);
create index if not exists check_ins_pull_idx  on public.check_ins (user_id, server_updated_at);
create index if not exists settings_pull_idx   on public.settings (user_id, server_updated_at);

-- ------------------------------------------------ server time + LWW guard
-- BEFORE INSERT/UPDATE: (1) stamps server_updated_at with server clock (pull cursor);
-- (2) drops stale or duplicate writes: a write is kept only if (updated_at, device_id)
-- is strictly greater than the stored one (device_id compared in C collation, same as the app).
create or replace function public.sync_before_write()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    if new.updated_at < old.updated_at
       or (new.updated_at = old.updated_at and new.device_id collate "C" <= old.device_id collate "C") then
      return old; -- stale or same write: keep server row unchanged
    end if;
  end if;
  new.server_updated_at := clock_timestamp();
  return new;
end;
$$;

drop trigger if exists habits_sync_before_write on public.habits;
create trigger habits_sync_before_write before insert or update on public.habits
  for each row execute function public.sync_before_write();

drop trigger if exists categories_sync_before_write on public.categories;
create trigger categories_sync_before_write before insert or update on public.categories
  for each row execute function public.sync_before_write();

drop trigger if exists check_ins_sync_before_write on public.check_ins;
create trigger check_ins_sync_before_write before insert or update on public.check_ins
  for each row execute function public.sync_before_write();

drop trigger if exists settings_sync_before_write on public.settings;
create trigger settings_sync_before_write before insert or update on public.settings
  for each row execute function public.sync_before_write();

-- ------------------------------------------------------------------ RLS
-- Only select / insert / update, own rows only. No delete policy = no hard deletes.
alter table public.habits     enable row level security;
alter table public.categories enable row level security;
alter table public.check_ins  enable row level security;
alter table public.settings   enable row level security;

drop policy if exists habits_select on public.habits;
drop policy if exists habits_insert on public.habits;
drop policy if exists habits_update on public.habits;
create policy habits_select on public.habits for select to authenticated using (user_id = auth.uid());
create policy habits_insert on public.habits for insert to authenticated with check (user_id = auth.uid());
create policy habits_update on public.habits for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists categories_select on public.categories;
drop policy if exists categories_insert on public.categories;
drop policy if exists categories_update on public.categories;
create policy categories_select on public.categories for select to authenticated using (user_id = auth.uid());
create policy categories_insert on public.categories for insert to authenticated with check (user_id = auth.uid());
create policy categories_update on public.categories for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists check_ins_select on public.check_ins;
drop policy if exists check_ins_insert on public.check_ins;
drop policy if exists check_ins_update on public.check_ins;
create policy check_ins_select on public.check_ins for select to authenticated using (user_id = auth.uid());
create policy check_ins_insert on public.check_ins for insert to authenticated with check (user_id = auth.uid());
create policy check_ins_update on public.check_ins for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists settings_select on public.settings;
drop policy if exists settings_insert on public.settings;
drop policy if exists settings_update on public.settings;
create policy settings_select on public.settings for select to authenticated using (user_id = auth.uid());
create policy settings_insert on public.settings for insert to authenticated with check (user_id = auth.uid());
create policy settings_update on public.settings for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Anonymous (signed-out) role gets nothing. Keep the API role away from delete too.
revoke all on public.habits, public.categories, public.check_ins, public.settings from anon;
revoke delete on public.habits, public.categories, public.check_ins, public.settings from authenticated;

-- Least privilege: the API role only needs select/insert/update (no truncate/trigger/references).
revoke truncate, trigger, references on public.habits, public.categories, public.check_ins, public.settings from authenticated;
-- Trigger function is never called directly.
revoke execute on function public.sync_before_write() from public, anon, authenticated;
