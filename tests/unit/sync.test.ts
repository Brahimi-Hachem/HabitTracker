// Sync engine tests with a mocked Supabase client. The fake server mirrors the SQL rules
// (supabase/migrations/001_init.sql): per-row LWW guard, unique(user_id, habit_id, date),
// atomic batch upsert, PostgREST-like select with server_updated_at cursor.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Session, SupabaseClient } from '@supabase/supabase-js';
import { db, type SyncTable } from '../../src/db/schema';
import { checkInId, createHabit, initRepo, setCheck, updateSettings } from '../../src/db/repo';
import { SyncEngine } from '../../src/sync/engine';
import { SYNC_ORDER } from '../../src/sync/mapping';
import { remoteWins, tsKey } from '../../src/sync/lww';
import { statusLine } from '../../src/sync/status';
import type { SyncStatus } from '../../src/sync/engine';

const USER = '11111111-1111-4111-8111-111111111111';
const EMAIL = 'me@example.test';
const PASSWORD = 'right-password';
const TODAY = '2026-12-10';

type Row = Record<string, unknown>;
interface ApiError { message: string; code?: string; status?: number }

// ---- fake Supabase server ----------------------------------------------------

class FakeServer {
  tables: Record<string, Map<string, Row>> = {
    habits: new Map(), categories: new Map(), check_ins: new Map(), settings: new Map(),
    foods: new Map(), food_entries: new Map(), workouts: new Map(), weights: new Map(), notes: new Map(),
    urges: new Map(), planner_events: new Map(), push_subscriptions: new Map(),
  };
  clock = 0;
  calls: { op: string; table: string; n: number }[] = [];
  /** Hooks consumed in order; return an error to fail the next request. */
  failures: ((op: string, table: string, rows: Row[]) => ApiError | null)[] = [];
  /** Called after a successful upsert (used to simulate a local edit during a push). */
  afterUpsert: ((table: string) => Promise<void> | void) | null = null;
  pageSizeHint = 0;

  private stamp(): string {
    this.clock += 1;
    return `2026-12-10T12:00:00.${String(this.clock).padStart(6, '0')}+00:00`;
  }

  private key(table: string, row: Row): string {
    return table === 'settings' ? String(row.user_id) : `${String(row.user_id)}|${String(row.id)}`;
  }

  async upsert(table: string, rows: Row[], onConflict: string): Promise<{ error: ApiError | null; status: number }> {
    this.calls.push({ op: 'upsert', table, n: rows.length });
    for (const f of this.failures) {
      const e = f('upsert', table, rows);
      if (e) return { error: e, status: e.status ?? 400 };
    }
    const store = this.tables[table];
    const pending = new Map<string, Row>();
    // Validate the whole batch first (Postgres: one bad row fails the statement).
    for (const r of rows) {
      if (table === 'check_ins') {
        const dup = [...store.values()].find(
          (x) => x.user_id === r.user_id && x.habit_id === r.habit_id && x.date === r.date && x.id !== r.id,
        );
        if (dup) return { error: { code: '23505', message: 'duplicate key value violates unique constraint' }, status: 409 };
      }
      void onConflict;
    }
    for (const r of rows) {
      const k = this.key(table, r);
      const old = store.get(k) ?? pending.get(k);
      const write: Row = { ...r, server_updated_at: this.stamp() };
      if (old) {
        const stale = String(r.updated_at) < String(old.updated_at) ||
          (String(r.updated_at) === String(old.updated_at) && String(r.device_id) <= String(old.device_id));
        if (stale) continue;
      }
      pending.set(k, write);
    }
    for (const [k, v] of pending) store.set(k, v);
    if (this.afterUpsert) await this.afterUpsert(table);
    return { error: null, status: 201 };
  }

  select(table: string, from: string, limit: number): { data: Row[]; error: null; status: number } {
    this.calls.push({ op: 'select', table, n: 0 });
    const rows = [...this.tables[table].values()]
      .filter((r) => tsKey(String(r.server_updated_at)) >= tsKey(from))
      .sort((a, b) => tsKey(String(a.server_updated_at)).localeCompare(tsKey(String(b.server_updated_at))))
      .slice(0, limit);
    return { data: rows.map((r) => ({ ...r })), error: null, status: 200 };
  }

  rowsOf(table: string): Row[] {
    return [...this.tables[table].values()];
  }
}

class Query {
  private from = '1970-01-01T00:00:00.000Z';
  private lim = 1000;
  constructor(private readonly server: FakeServer, private readonly table: string) {}
  select(): this { return this; }
  gte(_col: string, v: string): this { this.from = v; return this; }
  order(): this { return this; }
  limit(n: number): this { this.lim = n; return this; }
  then<R1, R2>(res: (v: unknown) => R1, rej?: (e: unknown) => R2): Promise<R1 | R2> {
    return Promise.resolve(this.server.select(this.table, this.from, this.lim)).then(res, rej);
  }
}

function fakeClient(server: FakeServer, auth: FakeAuth): SupabaseClient {
  return {
    auth,
    from: (table: string) => ({
      select: () => new Query(server, table),
      upsert: (rows: Row[], opts: { onConflict: string }) => Promise.resolve(server.upsert(table, rows, opts.onConflict)),
    }),
  } as unknown as SupabaseClient;
}

class FakeAuth {
  session: Session | null = null;
  refreshOk = true;
  listeners: ((e: string, s: Session | null) => void)[] = [];
  refreshCalls = 0;

  mk(): Session {
    return { access_token: 'a', refresh_token: 'r', expires_in: 3600, expires_at: 0, token_type: 'bearer', user: { id: USER, email: EMAIL } } as unknown as Session;
  }
  onAuthStateChange(cb: (e: string, s: Session | null) => void) {
    this.listeners.push(cb);
    return { data: { subscription: { unsubscribe: () => undefined } } };
  }
  async getSession() { return { data: { session: this.session }, error: null }; }
  async signInWithPassword({ password }: { email: string; password: string }) {
    if (password !== PASSWORD) return { data: { session: null }, error: { message: 'Invalid login credentials' } };
    this.session = this.mk();
    return { data: { session: this.session }, error: null };
  }
  async signOut() { this.session = null; return { error: null }; }
  async refreshSession() {
    this.refreshCalls++;
    if (!this.refreshOk) { this.session = null; return { data: { session: null }, error: { message: 'refresh failed' } }; }
    this.session = this.mk();
    return { data: { session: this.session }, error: null };
  }
}

// ---- helpers -----------------------------------------------------------------

/** Marks a local record dirty (what repo.ts does on every write). */
async function dirty(table: string, id: string, ts: string): Promise<void> {
  const ex = await db.outbox.where('[table+record_id]').equals([table, id]).first();
  if (ex?.id !== undefined) await db.outbox.update(ex.id, { created_at: ts, attempts: 0 });
  else await db.outbox.add({ table: table as SyncTable, record_id: id, created_at: ts, attempts: 0 });
}

async function wipeLocal(): Promise<void> {
  await Promise.all(db.tables.map((t) => t.clear()));
}

type Snapshot = Record<string, unknown[]>;
async function snapshot(): Promise<Snapshot> {
  const out: Snapshot = {};
  for (const t of db.tables) out[t.name] = await t.toArray();
  return out;
}
async function restore(snap: Snapshot): Promise<void> {
  await wipeLocal();
  for (const t of db.tables) if (snap[t.name]?.length) await t.bulkAdd(snap[t.name] as never[]);
}

/** Simulates one device: fresh local DB state, new engine on the shared fake server. */
function device(server: FakeServer) {
  const auth = new FakeAuth();
  const engine = new SyncEngine(fakeClient(server, auth), db, {
    debounceMs: 10, backoffBaseMs: 10, backoffMaxMs: 20, isOnline: () => true, pageSize: 1000, chunkSize: 200,
  });
  return { engine, auth };
}

const remoteHabit = (over: Row = {}): Row => ({
  id: 'aaaaaaaa-0000-4000-8000-000000000001', user_id: USER, created_at: '2026-12-01T10:00:00.000+00:00',
  updated_at: '2026-12-01T10:00:00.000+00:00', deleted_at: null, device_id: 'pc', name: 'Read', kind: 'build',
  type: 'check', target: null, unit: null, schedule_type: 'daily', schedule_days: null, schedule_n: null,
  start_date: '2026-11-20', category_id: null, color: '#2f7d6d', icon: 'book', position: 1, archived_at: null,
  notes: null, reminder_time: null, server_updated_at: '2026-12-10T12:00:00.000001+00:00', ...over,
});

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-10T12:00:00.000Z'));
  await wipeLocal();
  await initRepo();
});

afterEach(() => {
  vi.useRealTimers();
});

// ---- tests -------------------------------------------------------------------

describe('lww rules', () => {
  it('newer updated_at wins; older loses', () => {
    expect(remoteWins({ updated_at: '2026-12-01T00:00:00.000Z', device_id: 'b' }, { updated_at: '2026-12-02T00:00:00.000Z', device_id: 'a' })).toBe(true);
    expect(remoteWins({ updated_at: '2026-12-02T00:00:00.000Z', device_id: 'b' }, { updated_at: '2026-12-01T00:00:00.000Z', device_id: 'z' })).toBe(false);
  });

  it('equal timestamps: greater device_id wins, same device is a no-op', () => {
    const local = { updated_at: '2026-12-02T00:00:00.000Z', device_id: 'm' };
    expect(remoteWins(local, { updated_at: '2026-12-02T00:00:00.000Z', device_id: 'z' })).toBe(true);
    expect(remoteWins(local, { updated_at: '2026-12-02T00:00:00.000Z', device_id: 'a' })).toBe(false);
    expect(remoteWins(local, { updated_at: '2026-12-02T00:00:00.000Z', device_id: 'm' })).toBe(false);
  });

  it('missing local record: remote wins', () => {
    expect(remoteWins(undefined, { updated_at: '2026-12-02T00:00:00.000Z', device_id: 'a' })).toBe(true);
  });

  it('tsKey keeps microseconds so cursor order is exact', () => {
    expect(tsKey('2026-12-10T12:00:00.000002+00:00') > tsKey('2026-12-10T12:00:00.000001+00:00')).toBe(true);
    expect(tsKey('2026-12-10T12:00:00.5+00:00') > tsKey('2026-12-10T12:00:00.499999+00:00')).toBe(true);
    expect(tsKey('2026-12-10T12:00:01+00:00') > tsKey('2026-12-10T12:00:00.999999+00:00')).toBe(true);
  });
});

describe('signed-out mode', () => {
  it('makes no network calls and keeps local writes queued', async () => {
    const server = new FakeServer();
    const { engine } = device(server);
    await engine.start();
    await createHabit({ name: 'Walk', type: 'check', target: null, unit: null, schedule_type: 'daily', schedule_days: null, schedule_n: null, start_date: '2026-12-01', category_id: null, color: '#2f7d6d', icon: 'book', notes: null });
    await engine.syncNow();
    expect(server.calls).toHaveLength(0);
    expect(engine.getStatus().signedIn).toBe(false);
    expect(await db.outbox.count()).toBeGreaterThan(0);
    engine.stop();
  });
});

describe('push and ack', () => {
  it('outbox is cleared only after the server acks', async () => {
    const server = new FakeServer();
    const { engine } = device(server);
    await engine.signIn(EMAIL, PASSWORD);
    await createHabit({ name: 'Walk', type: 'check', target: null, unit: null, schedule_type: 'daily', schedule_days: null, schedule_n: null, start_date: '2026-12-01', category_id: null, color: '#2f7d6d', icon: 'book', notes: null });
    server.failures.push(() => ({ message: 'Failed to fetch' })); // network down for the push
    await engine.syncNow();
    expect(await db.outbox.count()).toBeGreaterThan(0);
    expect(engine.getStatus().lastError).toBe('Failed to fetch');

    server.failures.length = 0;
    await engine.syncNow();
    expect(await db.outbox.count()).toBe(0);
    expect(engine.getStatus().lastError).toBeNull();
    expect(server.rowsOf('habits')).toHaveLength(1);
    engine.stop();
  });

  it('a local edit during the push keeps its outbox row for the next run', async () => {
    const server = new FakeServer();
    const { engine } = device(server);
    await engine.signIn(EMAIL, PASSWORD);
    await createHabit({ name: 'Walk', type: 'check', target: null, unit: null, schedule_type: 'daily', schedule_days: null, schedule_n: null, start_date: '2026-12-01', category_id: null, color: '#2f7d6d', icon: 'book', notes: null });
    server.afterUpsert = async (table) => {
      if (table !== 'habits') return;
      server.afterUpsert = null;
      const h = (await db.habits.toArray())[0];
      vi.setSystemTime(new Date('2026-12-10T12:05:00.000Z'));
      await db.habits.update(h.id, { name: 'Walk edited', updated_at: '2026-12-10T12:05:00.000Z' });
      await dirty('habits', h.id, '2026-12-10T12:05:00.000Z');
    };
    await engine.syncNow();
    expect((await db.outbox.toArray()).filter((r) => r.table === 'habits')).toHaveLength(1);
    await engine.syncNow();
    expect(await db.outbox.count()).toBe(0);
    expect(server.rowsOf('habits')[0].name).toBe('Walk edited');
    engine.stop();
  });

  it('partial failure: one bad row does not block the rest; bad row stays queued', async () => {
    const server = new FakeServer();
    const { engine } = device(server);
    await engine.signIn(EMAIL, PASSWORD);
    const h1 = await createHabit({ name: 'Walk', type: 'check', target: null, unit: null, schedule_type: 'daily', schedule_days: null, schedule_n: null, start_date: '2026-12-01', category_id: null, color: '#2f7d6d', icon: 'book', notes: null });
    await createHabit({ name: 'Read', type: 'check', target: null, unit: null, schedule_type: 'daily', schedule_days: null, schedule_n: null, start_date: '2026-12-01', category_id: null, color: '#2f7d6d', icon: 'book', notes: null });
    // Batch rejects only when it contains "Walk"; per-row retry isolates it.
    server.failures.push((_op, _table, rows) => (rows.some((r) => r.name === 'Walk') ? { message: 'row rejected', code: '22001', status: 400 } : null));
    await engine.syncNow();
    expect(server.rowsOf('habits').map((r) => r.name)).toEqual(['Read']);
    const left = await db.outbox.toArray();
    expect(left).toHaveLength(1);
    expect(left[0].record_id).toBe(h1.id);
    expect(left[0].attempts).toBe(1);
    expect(engine.getStatus().lastError).toBe('row rejected');
    engine.stop();
  });

  it('auth expiry: refresh then retry succeeds', async () => {
    const server = new FakeServer();
    const { engine, auth } = device(server);
    await engine.signIn(EMAIL, PASSWORD);
    await createHabit({ name: 'Walk', type: 'check', target: null, unit: null, schedule_type: 'daily', schedule_days: null, schedule_n: null, start_date: '2026-12-01', category_id: null, color: '#2f7d6d', icon: 'book', notes: null });
    let once = true;
    server.failures.push(() => (once ? ((once = false), { message: 'JWT expired', code: 'PGRST301', status: 401 }) : null));
    await engine.syncNow();
    expect(auth.refreshCalls).toBe(1);
    expect(await db.outbox.count()).toBe(0);
    engine.stop();
  });

  it('auth expiry: refresh fails -> signed out, local data and outbox kept', async () => {
    const server = new FakeServer();
    const { engine, auth } = device(server);
    await engine.signIn(EMAIL, PASSWORD);
    await createHabit({ name: 'Walk', type: 'check', target: null, unit: null, schedule_type: 'daily', schedule_days: null, schedule_n: null, start_date: '2026-12-01', category_id: null, color: '#2f7d6d', icon: 'book', notes: null });
    auth.refreshOk = false;
    server.failures.push(() => ({ message: 'JWT expired', code: 'PGRST301', status: 401 }));
    await engine.syncNow();
    expect(engine.getStatus().signedIn).toBe(false);
    expect(engine.getStatus().lastError).toBe('Session expired. Sign in again.');
    expect(await db.habits.count()).toBe(1);
    expect(await db.outbox.count()).toBeGreaterThan(0);
    engine.stop();
  });
});

describe('pull, tombstones and cursor', () => {
  it('newer remote replaces local; older remote is ignored; local newer stays queued', async () => {
    const server = new FakeServer();
    const { engine } = device(server);
    await engine.signIn(EMAIL, PASSWORD);
    const h = await createHabit({ name: 'Walk', type: 'check', target: null, unit: null, schedule_type: 'daily', schedule_days: null, schedule_n: null, start_date: '2026-12-01', category_id: null, color: '#2f7d6d', icon: 'book', notes: null });
    await engine.syncNow();

    server.tables.habits.set(`${USER}|${h.id}`, { ...server.rowsOf('habits')[0], name: 'From PC', updated_at: '2026-12-10T13:00:00.000Z', device_id: 'pc', server_updated_at: '2026-12-10T13:00:00.000001+00:00' });
    await engine.syncNow();
    expect((await db.habits.get(h.id))?.name).toBe('From PC');

    // Local edit newer than server: stays local and queued.
    vi.setSystemTime(new Date('2026-12-10T14:00:00.000Z'));
    await db.habits.update(h.id, { name: 'Phone edit', updated_at: '2026-12-10T14:00:00.000Z' });
    await dirty('habits', h.id, '2026-12-10T14:00:00.000Z');
    await engine.syncNow();
    expect((await db.habits.get(h.id))?.name).toBe('Phone edit');
    expect(server.rowsOf('habits')[0].name).toBe('Phone edit');
    engine.stop();
  });

  it('tombstone pulled from server is stored, never hard-deleted; check-ins follow', async () => {
    const server = new FakeServer();
    const { engine } = device(server);
    await engine.signIn(EMAIL, PASSWORD);
    const h = await createHabit({ name: 'Walk', type: 'check', target: null, unit: null, schedule_type: 'daily', schedule_days: null, schedule_n: null, start_date: '2026-12-01', category_id: null, color: '#2f7d6d', icon: 'book', notes: null });
    await setCheck(h.id, TODAY, true);
    await engine.syncNow();
    const k = `${USER}|${h.id}`;
    server.tables.habits.set(k, { ...server.tables.habits.get(k), deleted_at: '2026-12-10T13:00:00.000+00:00', updated_at: '2026-12-10T13:00:00.000Z', device_id: 'pc', server_updated_at: '2026-12-10T13:00:00.000002+00:00' });
    await engine.syncNow();
    const local = await db.habits.get(h.id);
    expect(local).toBeDefined();
    expect(local?.deleted_at).not.toBeNull();
    expect(await db.habits.count()).toBe(1);
    engine.stop();
  });

  it('pages through more rows than one page', async () => {
    const server = new FakeServer();
    const auth = new FakeAuth();
    const engine = new SyncEngine(fakeClient(server, auth), db, { isOnline: () => true, pageSize: 2, backoffBaseMs: 10 });
    for (let i = 0; i < 5; i++) {
      const id = `aaaaaaaa-0000-4000-8000-00000000000${i}`;
      server.tables.habits.set(`${USER}|${id}`, remoteHabit({ id, name: `H${i}`, server_updated_at: `2026-12-10T12:00:00.00000${i + 1}+00:00` }));
    }
    await engine.signIn(EMAIL, PASSWORD);
    expect(await db.habits.count()).toBe(5);
    engine.stop();
  });

  it('cursor advances; next pull only fetches new rows', async () => {
    const server = new FakeServer();
    const { engine } = device(server);
    await engine.signIn(EMAIL, PASSWORD);
    await engine.syncNow();
    server.calls.length = 0;
    await engine.syncNow();
    const selects = server.calls.filter((c) => c.op === 'select').length;
    expect(selects).toBe(SYNC_ORDER.length); // one select per synced table: nothing new, nothing re-applied
    engine.stop();
  });
});

describe('first sign-in merge and multi-device', () => {
  it('first sign-in on a device with local data merges (no wipe), LWW per record', async () => {
    const server = new FakeServer();
    // Server already has a habit from the PC and newer settings.
    server.tables.habits.set(`${USER}|aaaaaaaa-0000-4000-8000-000000000009`, remoteHabit({ id: 'aaaaaaaa-0000-4000-8000-000000000009', name: 'PC habit', server_updated_at: '2026-12-10T11:00:00.000001+00:00' }));
    server.tables.settings.set(USER, { user_id: USER, created_at: '2026-12-01T00:00:00.000Z', updated_at: '2026-12-09T00:00:00.000Z', deleted_at: null, device_id: 'pc', day_start_hour: 4, week_start: 'mon', theme: 'dark', freeze_allowance_per_month: 2, trash_days: 30, backup_reminder_last_export: null, reminder_time_default: null, daily_digest_time: null, server_updated_at: '2026-12-10T11:00:00.000002+00:00' });

    // Local: an older habit and settings that are OLDER than the server's copy (epoch default).
    await createHabit({ name: 'Phone habit', type: 'check', target: null, unit: null, schedule_type: 'daily', schedule_days: null, schedule_n: null, start_date: '2026-12-01', category_id: null, color: '#2f7d6d', icon: 'book', notes: null });

    const { engine } = device(server);
    await engine.signIn(EMAIL, PASSWORD);

    const names = (await db.habits.toArray()).map((h) => h.name).sort();
    expect(names).toEqual(['PC habit', 'Phone habit']);
    expect(server.rowsOf('habits')).toHaveLength(2);
    const s = await db.settings.get('singleton');
    expect(s?.theme).toBe('dark');
    expect(s?.day_start_hour).toBe(4);
    expect(await db.outbox.count()).toBe(0);
    engine.stop();
  });

  it('first sign-in with a NEWER local setting pushes it up (LWW both ways)', async () => {
    const server = new FakeServer();
    server.tables.settings.set(USER, { user_id: USER, created_at: '2026-12-01T00:00:00.000Z', updated_at: '2026-12-01T00:00:00.000Z', deleted_at: null, device_id: 'pc', day_start_hour: 0, week_start: 'sat', theme: 'light', freeze_allowance_per_month: 2, trash_days: 30, backup_reminder_last_export: null, reminder_time_default: null, daily_digest_time: null, server_updated_at: '2026-12-01T00:00:00.000001+00:00' });
    await updateSettings({ theme: 'dark' }); // local, updated_at = 2026-12-10 12:00
    const { engine } = device(server);
    await engine.signIn(EMAIL, PASSWORD);
    expect(server.tables.settings.get(USER)?.theme).toBe('dark');
    expect((await db.settings.get('singleton'))?.theme).toBe('dark');
    engine.stop();
  });

  it('same-day check-in from two devices -> one server row, later updated_at wins on both', async () => {
    const server = new FakeServer();

    // PC: create habit, check today, sync.
    const pc = device(server);
    await pc.engine.signIn(EMAIL, PASSWORD);
    const h = await createHabit({ name: 'Walk', type: 'check', target: null, unit: null, schedule_type: 'daily', schedule_days: null, schedule_n: null, start_date: '2026-12-01', category_id: null, color: '#2f7d6d', icon: 'book', notes: null });
    vi.setSystemTime(new Date('2026-12-10T12:01:00.000Z'));
    await setCheck(h.id, TODAY, true);
    await pc.engine.syncNow();
    const pcSnap = await snapshot();
    pc.engine.stop();

    // Phone: fresh device, pulls the habit, checks the same day later (offline first, then online).
    await wipeLocal();
    await initRepo();
    const phone = device(server);
    await phone.engine.signIn(EMAIL, PASSWORD);
    expect((await db.habits.get(h.id))?.name).toBe('Walk');
    vi.setSystemTime(new Date('2026-12-10T12:09:00.000Z'));
    await setCheck(h.id, TODAY, false); // undo
    await setCheck(h.id, TODAY, true); // re-check reuses the row
    await phone.engine.syncNow();
    phone.engine.stop();

    const cid = checkInId(h.id, TODAY);
    expect(server.rowsOf('check_ins')).toHaveLength(1);
    expect(server.rowsOf('check_ins')[0].id).toBe(cid);
    expect(server.rowsOf('check_ins')[0].device_id).not.toBe('');

    // PC comes back online, pulls: the later write (phone) wins on PC too.
    await restore(pcSnap);
    const pc2 = device(server);
    await pc2.engine.signIn(EMAIL, PASSWORD);
    const local = await db.check_ins.get(cid);
    const serverRow = server.rowsOf('check_ins')[0];
    expect(local?.device_id).toBe(serverRow.device_id);
    expect(local?.updated_at).toBe(serverRow.updated_at);
    expect(await db.check_ins.where('[habit_id+date]').equals([h.id, TODAY]).count()).toBe(1);
    pc2.engine.stop();
  });

  it('check-in on one device with another id for the same day is rejected by the server (no duplicate)', async () => {
    const server = new FakeServer();
    const { engine } = device(server);
    await engine.signIn(EMAIL, PASSWORD);
    const h = await createHabit({ name: 'Walk', type: 'check', target: null, unit: null, schedule_type: 'daily', schedule_days: null, schedule_n: null, start_date: '2026-12-01', category_id: null, color: '#2f7d6d', icon: 'book', notes: null });
    await setCheck(h.id, TODAY, true);
    await engine.syncNow();
    server.tables.check_ins.set(`${USER}|other`, { id: 'other', user_id: USER, habit_id: h.id, date: TODAY, status: 'done', value: null, note: null, created_at: '2026-12-10T10:00:00.000Z', updated_at: '2026-12-10T10:00:00.000Z', deleted_at: null, device_id: 'x', server_updated_at: '2026-12-10T10:00:00.000001+00:00' });
    expect(server.rowsOf('check_ins')).toHaveLength(2);
    // Local push of our check-in now hits the unique (user, habit, date) guard: no crash, error surfaced.
    await db.check_ins.update(checkInId(h.id, TODAY), { note: 'edit', updated_at: '2026-12-10T12:30:00.000Z' });
    await dirty('check_ins', checkInId(h.id, TODAY), '2026-12-10T12:30:00.000Z');
    await engine.syncNow();
    expect(engine.getStatus().lastError).toMatch(/duplicate key/);
    expect(await db.outbox.count()).toBe(1);
    engine.stop();
  });
});

describe('triggers', () => {
  it('a local write schedules a debounced sync without any manual call', async () => {
    const server = new FakeServer();
    const { engine } = device(server);
    await engine.start();
    await engine.signIn(EMAIL, PASSWORD);
    await createHabit({ name: 'Walk', type: 'check', target: null, unit: null, schedule_type: 'daily', schedule_days: null, schedule_n: null, start_date: '2026-12-01', category_id: null, color: '#2f7d6d', icon: 'book', notes: null });
    for (let i = 0; i < 50 && server.rowsOf('habits').length === 0; i++) {
      await new Promise((r) => setTimeout(r, 10));
    }
    expect(server.rowsOf('habits')).toHaveLength(1);
    engine.stop();
  });
});

const waitFor = async (cond: () => boolean): Promise<void> => {
  for (let i = 0; i < 100 && !cond(); i++) await new Promise((r) => setTimeout(r, 10));
};
const habitInput = { name: 'Walk', type: 'check' as const, target: null, unit: null, schedule_type: 'daily' as const, schedule_days: null, schedule_n: null, start_date: '2026-12-01', category_id: null, color: '#2f7d6d', icon: 'book', notes: null };

describe('status panel', () => {
  it('statusLine covers offline, pending, syncing, error and up-to-date', () => {
    const base: SyncStatus = { signedIn: true, email: EMAIL, syncing: false, offline: false, lastSyncedAt: null, pending: 0, lastError: null };
    expect(statusLine(base)).toBe('Up to date');
    expect(statusLine({ ...base, offline: true })).toBe('Offline');
    expect(statusLine({ ...base, offline: true, pending: 1 })).toBe('Offline — 1 change waiting');
    expect(statusLine({ ...base, offline: true, pending: 3 })).toBe('Offline — 3 changes waiting');
    expect(statusLine({ ...base, syncing: true })).toBe('Syncing...');
    expect(statusLine({ ...base, lastError: 'Failed to fetch' })).toBe('Sync failed, will retry');
  });

  it('pending count is live: a local write while offline shows in status', async () => {
    const server = new FakeServer();
    let online = true;
    const auth = new FakeAuth();
    const engine = new SyncEngine(fakeClient(server, auth), db, { debounceMs: 10, backoffBaseMs: 10, isOnline: () => online });
    await engine.start();
    await engine.signIn(EMAIL, PASSWORD);
    expect(engine.getStatus().pending).toBe(0);

    online = false;
    engine.setOnline(false);
    await createHabit(habitInput);
    await waitFor(() => engine.getStatus().pending === 1);
    expect(engine.getStatus().pending).toBe(await db.outbox.count());
    expect(statusLine(engine.getStatus())).toBe('Offline — 1 change waiting');
    engine.stop();
  });

  it('going offline shows Offline at once, not Up to date; going online syncs and clears it', async () => {
    const server = new FakeServer();
    const { engine } = device(server);
    await engine.signIn(EMAIL, PASSWORD);
    engine.setOnline(false);
    expect(engine.getStatus().offline).toBe(true);
    expect(statusLine(engine.getStatus())).not.toBe('Up to date');
    engine.setOnline(true);
    expect(engine.getStatus().offline).toBe(false);
    await waitFor(() => !engine.getStatus().syncing && server.calls.length > 0);
    expect(statusLine(engine.getStatus())).toBe('Up to date');
    engine.stop();
  });

  it('a failed push reaches the status listeners with the error text', async () => {
    const server = new FakeServer();
    const { engine } = device(server);
    await engine.signIn(EMAIL, PASSWORD);
    await createHabit(habitInput);
    const seen: SyncStatus[] = [];
    engine.subscribe(() => seen.push({ ...engine.getStatus() }));
    server.failures.push(() => ({ message: 'Failed to fetch', status: 400 }));
    await engine.syncNow();
    expect(seen.some((s) => s.lastError === 'Failed to fetch')).toBe(true);
    expect(statusLine(engine.getStatus())).toBe('Sync failed, will retry');
    engine.stop();
  });
});

describe('v1.4 modules tables (config-only sync)', () => {
  const FOOD = 'f0000000-0000-4000-8000-0000000000aa';
  const ENTRY = 'e0000000-0000-4000-8000-0000000000bb';

  it('a custom food pushes with its wire columns; built-in seed food never leaves the device', async () => {
    const server = new FakeServer();
    const { engine } = device(server);
    await engine.signIn(EMAIL, PASSWORD);
    const ts = '2026-12-10T12:00:00.000Z';
    await db.foods.put({
      id: FOOD, created_at: ts, updated_at: ts, deleted_at: null, device_id: 'phone', name: 'Chorba bowl',
      kcal_per_serving: 250, serving_label: 'bowl', protein_g: 12, carbs_g: null, fat_g: null,
      is_builtin: false, favorite: true, last_used_at: null,
    });
    await dirty('foods', FOOD, ts);
    await db.foods.put({
      id: 'seed-chorba', created_at: ts, updated_at: ts, deleted_at: null, device_id: 'seed', name: 'Chorba',
      kcal_per_serving: 250, serving_label: 'bowl', protein_g: null, carbs_g: null, fat_g: null,
      is_builtin: true, favorite: false, last_used_at: null,
    });
    await dirty('foods', 'seed-chorba', ts);
    await engine.syncNow();
    engine.stop();

    const rows = server.rowsOf('foods');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ user_id: USER, id: FOOD, name: 'Chorba bowl', kcal_per_serving: 250, favorite: true, is_builtin: false });
    expect(rows[0]).not.toHaveProperty('seed');
    expect(await db.outbox.where('table').equals('foods').count()).toBe(0);
  });

  it('a food entry pulled from another device lands locally with normalised timestamps', async () => {
    const server = new FakeServer();
    server.tables.food_entries.set(`${USER}|${ENTRY}`, {
      id: ENTRY, user_id: USER, created_at: '2026-12-10T08:00:00+00:00', updated_at: '2026-12-10T08:00:00+00:00',
      deleted_at: null, device_id: 'pc', date: '2026-12-10', meal: 'breakfast', food_id: null, name: 'Khobz',
      servings: 2, kcal: 300, protein_g: 9, carbs_g: 60, fat_g: 1, source: 'voice',
      server_updated_at: '2026-12-10T12:00:00.000001+00:00',
    });
    const { engine } = device(server);
    await engine.signIn(EMAIL, PASSWORD);
    engine.stop();

    const local = await db.food_entries.get(ENTRY);
    expect(local).toMatchObject({ name: 'Khobz', meal: 'breakfast', servings: 2, kcal: 300, source: 'voice', date: '2026-12-10' });
    expect(local?.created_at).toBe('2026-12-10T08:00:00.000Z');
  });

  it('settings body profile and habit science fields round-trip to the server', async () => {
    const server = new FakeServer();
    const { engine } = device(server);
    await engine.signIn(EMAIL, PASSWORD);
    const ts = '2026-12-10T12:30:00.000Z';
    const s = await db.settings.get('singleton');
    await db.settings.put({ ...s!, sex: 'female', birth_year: 1990, height_cm: 165, activity_level: 'light', goal: 'lose', kcal_target_override: 1600, updated_at: ts, device_id: 'phone' });
    await dirty('settings', 'singleton', ts);
    await engine.syncNow();
    engine.stop();

    const remote = server.tables.settings.get(USER) as Row;
    expect(remote).toMatchObject({ sex: 'female', birth_year: 1990, height_cm: 165, goal: 'lose', kcal_target_override: 1600 });
  });

  it('a new table with a missing NOT NULL field gets its config default instead of null', async () => {
    const server = new FakeServer();
    const { engine } = device(server);
    await engine.signIn(EMAIL, PASSWORD);
    const ts = '2026-12-10T13:00:00.000Z';
    // Pre-v1.4 style record: no `pinned` / `body` fields at all.
    await db.notes.put({ id: 'n0000000-0000-4000-8000-0000000000cc', created_at: ts, updated_at: ts, deleted_at: null, device_id: 'phone' } as never);
    await dirty('notes', 'n0000000-0000-4000-8000-0000000000cc', ts);
    await engine.syncNow();
    engine.stop();

    const row = server.rowsOf('notes')[0];
    expect(row).toMatchObject({ title: '', body: '', pinned: false });
  });
});
