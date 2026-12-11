// Runs 001_init.sql then 002_modules.sql on in-process Postgres (PGlite) with the same Supabase shim
// as migration.test.ts. Checks RLS, no-delete, LWW trigger, check constraints and server-only log.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';

const MIG_001 = fileURLToPath(new URL('../../supabase/migrations/001_init.sql', import.meta.url));
const MIG_002 = fileURLToPath(new URL('../../supabase/migrations/002_modules.sql', import.meta.url));
const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const F1 = 'f0000000-0000-4000-8000-000000000001';
const F2 = 'f0000000-0000-4000-8000-000000000002';
const H = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

const NEW_TABLES = ['foods', 'food_entries', 'workouts', 'weights', 'notes', 'urges', 'planner_events',
  'push_subscriptions', 'notification_log'];

let pg: PGlite;

async function as(uid: string | null): Promise<void> {
  await pg.exec('reset role');
  await pg.query("select set_config('request.jwt.claim.sub', $1, false)", [uid ?? '']);
  await pg.exec(uid ? 'set role authenticated' : 'set role anon');
}

/** Inserts one row as the current role. Common sync columns are filled unless given. */
async function ins(table: string, row: Record<string, unknown>): Promise<void> {
  const full: Record<string, unknown> = {
    created_at: '2026-12-01T10:00:00.000Z', updated_at: '2026-12-01T10:00:00.000Z', device_id: 'dev-a', ...row,
  };
  const cols = Object.keys(full);
  await pg.query(
    `insert into public.${table} (${cols.join(',')}) values (${cols.map((_, i) => `$${i + 1}`).join(',')})`,
    cols.map((c) => full[c]),
  );
}

const food = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: F1, user_id: A, name: 'Chorba', kcal_per_serving: 250, serving_label: 'bowl', ...over,
});

beforeAll(async () => {
  pg = new PGlite();
  await pg.exec(`
    create schema auth;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    create role anon nologin;
    create role authenticated nologin;
    grant usage on schema public to anon, authenticated;
    grant usage on schema auth to anon, authenticated;
    grant execute on function auth.uid() to anon, authenticated;
    insert into auth.users values ('${A}'), ('${B}');
  `);
  const sql1 = readFileSync(MIG_001, 'utf8');
  const sql2 = readFileSync(MIG_002, 'utf8');
  await pg.exec(sql1);
  await pg.exec(sql2);
  await pg.exec(sql2); // idempotent re-run
  // Supabase default grants for the API role. Tables are listed explicitly so notification_log
  // gets select only, matching the grants in 002 (the migration itself revokes insert/update).
  await pg.exec(`grant select, insert, update on public.habits, public.categories, public.check_ins, public.settings,
    public.foods, public.food_entries, public.workouts, public.weights, public.notes, public.urges,
    public.planner_events, public.push_subscriptions to authenticated`);
});

describe('002_modules.sql', () => {
  it('applies twice and enables RLS on every new table', async () => {
    const r = await pg.query<{ relname: string; relrowsecurity: boolean }>(
      `select relname, relrowsecurity from pg_class where relnamespace='public'::regnamespace and relname = any($1)`,
      [NEW_TABLES],
    );
    expect(r.rows).toHaveLength(NEW_TABLES.length);
    expect(r.rows.every((x) => x.relrowsecurity)).toBe(true);
  });

  it('has no delete policy on any table', async () => {
    const r = await pg.query<{ c: number }>("select count(*)::int c from pg_policies where schemaname='public' and cmd in ('DELETE','ALL')");
    expect(r.rows[0].c).toBe(0);
  });

  it('anon role cannot read new tables', async () => {
    await as(null);
    await expect(pg.query('select * from public.foods')).rejects.toThrow(/permission denied/);
    await expect(pg.query('select * from public.notification_log')).rejects.toThrow(/permission denied/);
  });

  it('user inserts a food; other user sees nothing; cannot insert under another user_id', async () => {
    await as(A);
    await ins('foods', food());
    expect((await pg.query('select id from public.foods')).rows).toHaveLength(1);
    await as(B);
    expect((await pg.query('select id from public.foods')).rows).toHaveLength(0);
    await expect(ins('foods', food({ id: F2, user_id: A }))).rejects.toThrow(/row-level security/);
  });

  it('hard delete is refused for the owner on new tables', async () => {
    await as(A);
    await expect(pg.query('delete from public.foods')).rejects.toThrow(/permission denied/);
    await expect(pg.query('delete from public.weights')).rejects.toThrow(/permission denied/);
  });

  it('LWW guard on foods: older write ignored, newer applied, tie broken by device_id', async () => {
    await as(A);
    const put = (name: string, ts: string, dev: string) => pg.query(
      `insert into public.foods (id,user_id,created_at,updated_at,device_id,name,kcal_per_serving,serving_label)
       values ($1,$2,$3,$6,$4,$5,100,'g')
       on conflict (user_id,id) do update set name=excluded.name, updated_at=excluded.updated_at, device_id=excluded.device_id`,
      [F1, A, '2026-12-01T00:00:00.000Z', dev, name, ts],
    );
    await put('STALE', '2026-11-30T00:00:00.000Z', 'dev-a');
    let r = await pg.query<{ name: string }>('select name from public.foods where id=$1', [F1]);
    expect(r.rows[0].name).not.toBe('STALE');
    await put('NEWER', '2026-12-03T00:00:00.000Z', 'dev-a');
    await put('TIE-LOW', '2026-12-03T00:00:00.000Z', 'dev-0');
    await put('TIE-HIGH', '2026-12-03T00:00:00.000Z', 'dev-z');
    r = await pg.query<{ name: string }>('select name from public.foods where id=$1', [F1]);
    expect(r.rows[0].name).toBe('TIE-HIGH');
  });

  it('server_updated_at moves forward on accepted writes', async () => {
    await as(A);
    const before = await pg.query<{ s: string }>('select server_updated_at::text s from public.foods where id=$1', [F1]);
    await pg.query("update public.foods set updated_at='2026-12-09T00:00:00.000Z', device_id='dev-z' where id=$1", [F1]);
    const after = await pg.query<{ s: string }>('select server_updated_at::text s from public.foods where id=$1', [F1]);
    expect(after.rows[0].s > before.rows[0].s).toBe(true);
  });

  it('food_entries: meal slot, source default and food_id as free text', async () => {
    await as(A);
    await ins('food_entries', { id: 'e0000000-0000-4000-8000-000000000001', user_id: A, date: '2026-12-10', meal: 'lunch', name: 'Couscous', kcal: 480 });
    const r = await pg.query<{ source: string; servings: number; food_id: string | null }>(
      "select source, servings, food_id from public.food_entries where name='Couscous'",
    );
    expect(r.rows[0]).toEqual({ source: 'manual', servings: 1, food_id: null });
    await expect(ins('food_entries', { id: 'e0000000-0000-4000-8000-000000000002', user_id: A, date: '2026-12-10', meal: 'brunch', name: 'x', kcal: 1 }))
      .rejects.toThrow(/check constraint/);
  });

  it('weights: kg range and one weigh-in per day', async () => {
    await as(A);
    await ins('weights', { id: '77000000-0000-4000-8000-000000000001', user_id: A, date: '2026-12-10', kg: 82.4 });
    await expect(ins('weights', { id: '77000000-0000-4000-8000-000000000002', user_id: A, date: '2026-12-10', kg: 82 }))
      .rejects.toThrow(/unique/);
    await expect(ins('weights', { id: '77000000-0000-4000-8000-000000000003', user_id: A, date: '2026-12-11', kg: 5 }))
      .rejects.toThrow(/check constraint/);
  });

  it('urges: column named trigger works; intensity and outcome are checked', async () => {
    await as(A);
    const u = (id: string, over: Record<string, unknown>) => ins('urges', {
      id, user_id: A, habit_id: H, at: '2026-12-10T19:00:00.000Z', outcome: 'resisted', trigger: 'stress',
      intensity: 3, ...over,
    });
    await u('55000000-0000-4000-8000-000000000001', {});
    const r = await pg.query<{ trigger: string }>("select trigger from public.urges where id='55000000-0000-4000-8000-000000000001'");
    expect(r.rows[0].trigger).toBe('stress');
    await expect(u('55000000-0000-4000-8000-000000000002', { intensity: 6 })).rejects.toThrow(/check constraint/);
    await expect(u('55000000-0000-4000-8000-000000000003', { outcome: 'maybe' })).rejects.toThrow(/check constraint/);
  });

  it('planner_events: end before start rejected; recurrence limited; reminders stored as int[]', async () => {
    await as(A);
    const p = (id: string, over: Record<string, unknown>) => ins('planner_events', {
      id, user_id: A, title: 'Gym', start_at: '2026-12-12T17:00:00.000Z', end_at: '2026-12-12T18:00:00.000Z',
      timezone: 'Africa/Algiers', ...over,
    });
    await p('99000000-0000-4000-8000-000000000001', { reminder_minutes_before: [15, 60] });
    const r = await pg.query<{ m: number[]; recurrence: string; all_day: boolean }>(
      "select reminder_minutes_before m, recurrence, all_day from public.planner_events where id='99000000-0000-4000-8000-000000000001'",
    );
    expect(r.rows[0]).toEqual({ m: [15, 60], recurrence: 'none', all_day: false });
    await expect(p('99000000-0000-4000-8000-000000000002', { end_at: '2026-12-12T16:00:00.000Z' })).rejects.toThrow(/check constraint/);
    await expect(p('99000000-0000-4000-8000-000000000003', { recurrence: 'yearly' })).rejects.toThrow(/check constraint/);
  });

  it('push_subscriptions: one row per endpoint per user', async () => {
    await as(A);
    const s = (id: string) => ins('push_subscriptions', {
      id, user_id: A, endpoint: 'https://push.example.test/abc', p256dh: 'k1', auth: 'a1', device_label: 'phone',
    });
    await s('88000000-0000-4000-8000-000000000001');
    await expect(s('88000000-0000-4000-8000-000000000002')).rejects.toThrow(/unique/);
  });

  it('notification_log: server-only, client can neither read nor write it', async () => {
    await as(null);
    await pg.exec('reset role');
    await pg.query(
      `insert into public.notification_log (user_id, event_id, fire_at) values ($1, $2, '2026-12-12T16:45:00.000Z')`,
      [A, '99000000-0000-4000-8000-000000000001'],
    );
    await as(A);
    await expect(pg.query('select event_id from public.notification_log')).rejects.toThrow(/permission denied/);
    await as(B);
    await expect(pg.query('select event_id from public.notification_log')).rejects.toThrow(/permission denied/);
    await as(A);
    await expect(pg.query(
      `insert into public.notification_log (user_id, event_id, fire_at) values ($1, $2, '2026-12-13T16:45:00.000Z')`,
      [A, '99000000-0000-4000-8000-000000000001'],
    )).rejects.toThrow(/permission denied/);
    await expect(pg.query("update public.notification_log set sent_at=now()")).rejects.toThrow(/permission denied/);
  });

  it('habits science fields and settings body profile accept values; goal is lose-only', async () => {
    await as(A);
    await pg.query(
      `insert into public.habits (id,user_id,created_at,updated_at,device_id,name,kind,type,schedule_type,start_date,color,icon,position,
         why,cue,reward,stack_after_habit_id,when_where)
       values ($1,$2,now(),now(),'dev-a','Read','build','check','daily','2026-11-20','#000','x',0,
         'calm mind','after coffee','tea','${F1}','desk, 7am')`,
      [H, A],
    );
    const h = await pg.query<{ why: string; stack_after_habit_id: string }>('select why, stack_after_habit_id from public.habits where id=$1', [H]);
    expect(h.rows[0]).toEqual({ why: 'calm mind', stack_after_habit_id: F1 });

    await pg.query(
      `insert into public.settings (created_at,updated_at,device_id,sex,birth_year,height_cm,activity_level,target_rate_kg_week,kcal_target_override)
       values (now(),now(),'dev-a','female',1990,165,'light',0.5,1600)
       on conflict (user_id) do update set sex=excluded.sex, updated_at=excluded.updated_at`,
    );
    const s = await pg.query<{ goal: string; kcal_target_override: number }>('select goal, kcal_target_override from public.settings');
    expect(s.rows).toEqual([{ goal: 'lose', kcal_target_override: 1600 }]);
    await expect(pg.query("update public.settings set goal='gain', updated_at='2026-12-20T00:00:00.000Z', device_id='dev-b'")).rejects.toThrow(/check constraint/);
  });

  it('applying the migration again keeps existing rows', async () => {
    await pg.exec('reset role');
    const before = await pg.query<{ c: number }>('select count(*)::int c from public.foods');
    await pg.exec(readFileSync(MIG_002, 'utf8'));
    const after = await pg.query<{ c: number }>('select count(*)::int c from public.foods');
    expect(after.rows[0].c).toBe(before.rows[0].c);
  });
});
