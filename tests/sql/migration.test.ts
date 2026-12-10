// Runs supabase/migrations/001_init.sql on in-process Postgres (PGlite) with a minimal
// Supabase shim (auth schema, anon/authenticated roles). Checks RLS, no-delete, LWW trigger.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';

const MIGRATION = fileURLToPath(new URL('../../supabase/migrations/001_init.sql', import.meta.url));
const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const H = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const C = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

let pg: PGlite;

async function as(uid: string | null): Promise<void> {
  await pg.exec('reset role');
  await pg.query("select set_config('request.jwt.claim.sub', $1, false)", [uid ?? '']);
  await pg.exec(uid ? 'set role authenticated' : 'set role anon');
}

const habit = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: H, created_at: '2026-12-01T10:00:00.000Z', updated_at: '2026-12-01T10:00:00.000Z', deleted_at: null,
  device_id: 'dev-a', name: 'Read', kind: 'build', type: 'check', target: null, unit: null,
  schedule_type: 'daily', schedule_days: null, schedule_n: null, start_date: '2026-11-20', category_id: null,
  color: '#2f7d6d', icon: 'book', position: 1, archived_at: null, notes: null, reminder_time: null, ...over,
});

async function upsertHabit(row: Record<string, unknown>): Promise<void> {
  const cols = Object.keys(row);
  const set = cols.filter((c) => c !== 'id').map((c) => `${c}=excluded.${c}`).join(',');
  await pg.query(
    `insert into public.habits (${cols.join(',')}) values (${cols.map((_, i) => `$${i + 1}`).join(',')})
     on conflict (user_id, id) do update set ${set}`,
    cols.map((c) => row[c]),
  );
}

async function habitName(): Promise<string> {
  const r = await pg.query<{ name: string }>('select name from public.habits where id=$1', [H]);
  return r.rows[0].name;
}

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
  const sql = readFileSync(MIGRATION, 'utf8');
  await pg.exec(sql);
  await pg.exec(sql); // idempotent re-run
  // Supabase default table grants for authenticated (no delete: migration revokes it too).
  await pg.exec('grant select, insert, update on all tables in schema public to authenticated');
});

describe('001_init.sql', () => {
  it('applies twice without error and enables RLS on every sync table', async () => {
    const r = await pg.query<{ relname: string; relrowsecurity: boolean }>(
      "select relname, relrowsecurity from pg_class where relnamespace='public'::regnamespace and relname in ('habits','categories','check_ins','settings')",
    );
    expect(r.rows).toHaveLength(4);
    expect(r.rows.every((x) => x.relrowsecurity)).toBe(true);
  });

  it('has no delete policy on any table', async () => {
    const r = await pg.query<{ c: number }>("select count(*)::int c from pg_policies where schemaname='public' and cmd in ('DELETE','ALL')");
    expect(r.rows[0].c).toBe(0);
  });

  it('anon role cannot read', async () => {
    await as(null);
    await expect(pg.query('select * from public.habits')).rejects.toThrow(/permission denied/);
  });

  it('user inserts and reads own row; other user sees nothing', async () => {
    await as(A);
    await upsertHabit(habit());
    expect((await pg.query('select id from public.habits')).rows).toHaveLength(1);
    await as(B);
    expect((await pg.query('select id from public.habits')).rows).toHaveLength(0);
  });

  it('user cannot insert a row for another user_id', async () => {
    await as(B);
    await expect(
      pg.query(
        `insert into public.habits (id,user_id,created_at,updated_at,device_id,name,kind,type,schedule_type,start_date,color,icon,position)
         values ($1,$2,now(),now(),'x','Evil','build','check','daily','2026-11-20','#000','x',0)`,
        [C, A],
      ),
    ).rejects.toThrow(/row-level security/);
  });

  it('hard delete is refused for the owner', async () => {
    await as(A);
    await expect(pg.query('delete from public.habits')).rejects.toThrow(/permission denied/);
  });

  it('server_updated_at moves forward on accepted writes', async () => {
    await as(A);
    const before = (await pg.query<{ s: string }>('select server_updated_at::text s from public.habits where id=$1', [H])).rows[0].s;
    await upsertHabit(habit({ updated_at: '2026-12-02T10:00:00.000Z', name: 'Read 2' }));
    const after = (await pg.query<{ s: string }>('select server_updated_at::text s from public.habits where id=$1', [H])).rows[0].s;
    expect(await habitName()).toBe('Read 2');
    expect(Date.parse(after)).toBeGreaterThanOrEqual(Date.parse(before));
  });

  it('LWW guard: older ignored, newer applied, equal timestamp decided by device_id', async () => {
    await as(A);
    await upsertHabit(habit({ updated_at: '2026-11-30T00:00:00.000Z', name: 'STALE' }));
    expect(await habitName()).toBe('Read 2');

    await upsertHabit(habit({ updated_at: '2026-12-03T00:00:00.000Z', device_id: 'dev-a', name: 'NEWER' }));
    expect(await habitName()).toBe('NEWER');

    await upsertHabit(habit({ updated_at: '2026-12-03T00:00:00.000Z', device_id: 'dev-0', name: 'TIE-LOW' }));
    expect(await habitName()).toBe('NEWER');

    await upsertHabit(habit({ updated_at: '2026-12-03T00:00:00.000Z', device_id: 'dev-z', name: 'TIE-HIGH' }));
    expect(await habitName()).toBe('TIE-HIGH');
  });

  it('tombstone (deleted_at) is kept, not purged', async () => {
    await as(A);
    await upsertHabit(habit({ updated_at: '2026-12-04T00:00:00.000Z', device_id: 'dev-z', deleted_at: '2026-12-04T00:00:00.000Z' }));
    const r = await pg.query<{ deleted_at: string | null }>('select deleted_at::text from public.habits where id=$1', [H]);
    expect(r.rows[0].deleted_at).not.toBeNull();
  });

  it('check-in: same (habit, date) with a different id is rejected', async () => {
    await as(A);
    const ci = (id: string, device: string) => pg.query(
      `insert into public.check_ins (id,user_id,created_at,updated_at,device_id,habit_id,date,status)
       values ($1,$2,now(),now(),$3,$4,'2026-12-05','done')`,
      [id, A, device, H],
    );
    await ci(C, 'dev-a');
    await expect(ci('cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'dev-b')).rejects.toThrow(/unique/);
  });

  it('settings: one row per user; newer upsert updates it', async () => {
    await as(A);
    const s = (theme: string, ts: string) => pg.query(
      `insert into public.settings (created_at,updated_at,device_id,theme) values ($1,$1,'dev-a',$2)
       on conflict (user_id) do update set theme=excluded.theme, updated_at=excluded.updated_at, device_id=excluded.device_id`,
      [ts, theme],
    );
    await s('dark', '2026-12-01T00:00:00.000Z');
    await s('light', '2026-12-02T00:00:00.000Z');
    const r = await pg.query<{ theme: string }>('select theme from public.settings');
    expect(r.rows).toEqual([{ theme: 'light' }]);
  });
});
