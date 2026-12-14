# Habit Tracker

An offline-first habit tracker and life planner that runs as a PWA. It installs on Android and desktop, keeps all data on the device, and can optionally sync between devices through a Supabase account.

Live app: https://brahimi-hachem.github.io/HabitTracker/

<p>
  <img src="docs/desktop-today.png" alt="Today screen, desktop layout" width="560">
  <img src="docs/mobile-today.png" alt="Today screen, mobile layout" width="180">
</p>

## Features

**Habits**
- Flexible schedules, streaks, streak freezes and skipped days
- Timers for timed habits
- Short habit-science tips
- Per-habit and overall stats

**Planner**
- Day, week and month views
- Events with reminders

**Log**
- Food diary with a built-in food list, custom foods and voice entry
- Workouts with a calorie estimate
- Weight entries with a trend

**Notes**
- Markdown notes

**General**
- JSON backup export and import, CSV export
- Light and dark theme
- Responsive layout, with a wider layout on desktop
- Web push reminders (when sync is configured)

## Stack

Preact, TypeScript, Vite, Dexie (IndexedDB), vite-plugin-pwa, Vitest. Optional backend: Supabase (Postgres, Edge Functions).

## Architecture

- **Local first.** Everything is read and written in IndexedDB through Dexie. The app works fully offline and without an account.
- **Sync.** If you sign in, the sync engine in `src/sync` pushes and pulls changes per table. Conflicts are resolved last-write-wins, and deletes are soft (a deleted flag) so they propagate to other devices.
- **Supabase.** Tables and row level security policies live in `supabase/migrations`. Each user can only access their own rows.
- **Reminders.** `pg_cron` calls the `send-reminders` Edge Function on a schedule. The function finds what is due and sends Web Push messages signed with VAPID keys.

## Getting started

```bash
npm install
npm run dev     # local dev server
npm test        # unit and SQL tests
npm run build   # type check and production build
```

The app runs without any backend. Without sync you still get everything except cross-device sync and push reminders.

## Self-hosting sync

The Supabase URL, publishable key and VAPID public key are constants in `src/config.ts`. They are public values by design (access is enforced by row level security). To use your own backend, replace them with your own. Never put a `service_role` key or a database password in that file.

1. Create a Supabase project.
2. Run the migrations in `supabase/migrations` in order: `001_init.sql`, `002_modules.sql`, `003_reminders_cron.sql`.
3. Create two Vault secrets named `reminders_function_url` and `reminders_cron_secret`. The cron job in migration 003 reads them; it is scheduled either way but fails until they exist.
4. Deploy the function in `supabase/functions/send-reminders` with JWT verification turned off. `pg_cron` sends no user JWT, so the function checks the `x-cron-secret` header instead.
5. Set these function secrets: `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`, `CRON_SECRET`. `CRON_SECRET` must match the `reminders_cron_secret` Vault value, and the public VAPID key must match the one in `src/config.ts`.

If the app is served from a sub-path (as on GitHub Pages), see the `base` setting in `vite.config.ts`.

## Project structure

```
src/
  db/        Dexie schema, repository, JSON export/import
  domain/    schedules, streaks, freezes, stats, planner, CSV, markdown
  data/      built-in food list
  sync/      sync engine, last-write-wins, push subscription
  ui/        screens, components, hooks
  styles/    theme and responsive CSS
supabase/
  migrations/           schema, RLS, cron job
  functions/send-reminders/
tests/
  unit/  sql/
docs/    screenshots
```

## Licence
MIT (see LICENSE).
