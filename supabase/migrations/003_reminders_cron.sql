-- Habit Tracker: minute cron that calls the send-reminders Edge Function through pg_net.
-- Requires 001 and 002. Safe to re-run (idempotent).
-- NO secrets in this file. Before the job can succeed, the CEO creates two Vault secrets in the
-- Supabase SQL editor (steps in work/2026-12-10-habit-tracker/ceo-push-setup.md):
--   name 'reminders_function_url'  value: https://<project-ref>.supabase.co/functions/v1/send-reminders
--   name 'reminders_cron_secret'   value: the same random string as the CRON_SECRET function secret
-- The job reads them at run time, so the secrets never appear in cron.job or in this repo.

-- User timezone (IANA) for habit reminder times. Null = UTC. Set by the app on first start.
alter table public.settings add column if not exists timezone text
  check (timezone is null or char_length(timezone) between 1 and 64);

create extension if not exists pg_cron;
create extension if not exists pg_net;

do $$
begin
  if not exists (select 1 from vault.decrypted_secrets where name = 'reminders_function_url')
     or not exists (select 1 from vault.decrypted_secrets where name = 'reminders_cron_secret') then
    raise notice 'Vault secrets reminders_function_url and reminders_cron_secret are missing. The job is scheduled but will fail until they exist.';
  end if;
end $$;

-- Replace any older schedule with the same name (pg_cron keys jobs by name).
do $$
begin
  if exists (select 1 from cron.job where jobname = 'send-reminders') then
    perform cron.unschedule('send-reminders');
  end if;
end $$;

select cron.schedule(
  'send-reminders',
  '* * * * *',
  $job$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'reminders_function_url'),
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'reminders_cron_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 20000
  );
  $job$
);
