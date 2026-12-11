// Sync engine: push outbox (server ack before clearing), then pull since cursor, LWW merge.
// Local data is never wiped; signed-out mode is plain v1 (no network calls).
import type { Session, SupabaseClient } from '@supabase/supabase-js';
import { liveQuery, type Table } from 'dexie';
import type { HabitDB, OutboxRow, SyncTable } from '../db/schema';
import { nowIso } from '../db/repo';
import { remoteWins, tsKey } from './lww';
import { disablePushOnSignOut } from './push';
import { EPOCH_CURSOR, fromRemote, Row, SYNC_ORDER, SYNC_TABLES, toRemote } from './mapping';

export interface SyncStatus {
  signedIn: boolean;
  email: string | null;
  syncing: boolean;
  offline: boolean;
  lastSyncedAt: string | null;
  pending: number;
  lastError: string | null;
}

export interface EngineOptions {
  debounceMs?: number; // delay after a local write, default 1500
  backoffBaseMs?: number; // default 5000
  backoffMaxMs?: number; // default 300000
  isOnline?: () => boolean;
  pageSize?: number; // default 1000 (PostgREST default max)
  chunkSize?: number; // rows per upsert, default 200
}

interface RemoteError {
  message: string;
  code?: string;
  status?: number;
}

class RemoteFailure extends Error {
  constructor(readonly info: RemoteError) {
    super(info.message);
  }
}

type AnyRec = Row & { id: string; updated_at: string; device_id: string };

function isAuthFailure(e: unknown): boolean {
  const info = e instanceof RemoteFailure ? e.info : (e as RemoteError | undefined);
  if (!info) return false;
  return info.status === 401 || info.code === 'PGRST301' || /jwt/i.test(info.message ?? '');
}

function errText(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e);
  return msg.slice(0, 200) || 'Sync failed.';
}

function chunks<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

export class SyncEngine {
  private session: Session | null = null;
  private status: SyncStatus = {
    signedIn: false, email: null, syncing: false, offline: false, lastSyncedAt: null, pending: 0, lastError: null,
  };
  private listeners = new Set<() => void>();
  private inFlight: Promise<void> | null = null;
  private again = false;
  private failures = 0;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private hooked = false;
  private pendingSub: { unsubscribe(): void } | null = null;
  private readonly opts: Required<EngineOptions>;

  constructor(
    private readonly client: SupabaseClient,
    private readonly db: HabitDB,
    opts: EngineOptions = {},
  ) {
    this.opts = {
      debounceMs: 1500,
      backoffBaseMs: 5000,
      backoffMaxMs: 300000,
      isOnline: () => typeof navigator === 'undefined' || navigator.onLine !== false,
      pageSize: 1000,
      chunkSize: 200,
      ...opts,
    };
  }

  getStatus(): SyncStatus {
    return this.status;
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private readonly onCreating = (): void => {
    this.scheduleSync();
  };

  private readonly onUpdating = (mods: object): void => {
    if ('created_at' in mods) this.scheduleSync(); // real local change, not a retry bump
  };

  /** Detach hooks and timers (tests, or hot reload). */
  stop(): void {
    if (this.hooked) {
      this.db.outbox.hook('creating').unsubscribe(this.onCreating);
      this.db.outbox.hook('updating').unsubscribe(this.onUpdating);
      this.hooked = false;
    }
    this.pendingSub?.unsubscribe();
    this.pendingSub = null;
    this.adopt(null);
  }

  /** Call once at app start. Works offline: no session means no network calls. */
  async start(): Promise<void> {
    if (!this.hooked) {
      this.db.outbox.hook('creating', this.onCreating);
      this.db.outbox.hook('updating', this.onUpdating);
      this.hooked = true;
    }
    // Pending count is live: every outbox change (local write, ack, pull) updates it, even offline.
    this.pendingSub ??= liveQuery(() => this.db.outbox.count()).subscribe({
      next: (pending) => this.set({ pending }),
      error: (e) => this.set({ lastError: errText(e) }),
    });
    this.client.auth.onAuthStateChange((_event, session) => {
      void this.adopt(session);
    });
    const { data } = await this.client.auth.getSession();
    await this.adopt(data.session);
    await this.refreshPending();
  }

  /** Browser online/offline events. Going online also runs a sync. */
  setOnline(online: boolean): void {
    this.set({ offline: !online });
    if (online) void this.syncNow();
  }

  /** Email + password sign-in. Returns an error message for the UI, or null on success. */
  async signIn(email: string, password: string): Promise<string | null> {
    const e = email.trim();
    if (!/^\S+@\S+\.\S+$/.test(e)) return 'Enter a valid email.';
    if (password.length === 0) return 'Enter your password.';
    const { data, error } = await this.client.auth.signInWithPassword({ email: e, password });
    if (error || !data.session) return `Sign-in failed: ${error?.message ?? 'no session returned'}`;
    await this.adopt(data.session);
    return null;
  }

  /** Signs out of the server session. Local data and pending changes stay on the device. */
  async signOut(): Promise<void> {
    // Remove this device's push subscription first, and sync the tombstone while still signed in.
    if (this.session && (await disablePushOnSignOut().catch(() => false))) {
      await this.syncNow().catch(() => undefined);
    }
    const { error } = await this.client.auth.signOut();
    await this.adopt(null);
    if (error) this.set({ lastError: `Sign-out warning: ${error.message}` });
  }

  /** Runs a sync now. Calls made during a run are coalesced into one follow-up run. */
  syncNow(): Promise<void> {
    if (!this.session) return Promise.resolve();
    if (this.inFlight) {
      this.again = true;
      return this.inFlight;
    }
    this.inFlight = (async () => {
      try {
        do {
          this.again = false;
          await this.runOnce(false);
        } while (this.again && this.session);
      } finally {
        this.inFlight = null;
      }
    })();
    return this.inFlight;
  }

  /** Debounced sync after local writes (or app events). */
  scheduleSync(delay = this.opts.debounceMs): void {
    if (!this.session) return;
    if (this.debounceTimer) clearTimeout(this.debounceTimer);
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      void this.syncNow();
    }, delay);
  }

  private set(patch: Partial<SyncStatus>): void {
    this.status = { ...this.status, ...patch };
    this.listeners.forEach((fn) => fn());
  }

  private async refreshPending(): Promise<void> {
    const last = await this.db.meta.get('last_sync_at');
    this.set({ lastSyncedAt: typeof last?.value === 'string' ? last.value : this.status.lastSyncedAt });
  }

  private async adopt(session: Session | null): Promise<void> {
    const wasIn = this.session !== null;
    this.session = session;
    this.set({ signedIn: session !== null, email: session?.user.email ?? null });
    if (!session) {
      if (this.debounceTimer) clearTimeout(this.debounceTimer);
      if (this.retryTimer) clearTimeout(this.retryTimer);
      this.debounceTimer = null;
      this.retryTimer = null;
      return;
    }
    if (!wasIn) await this.syncNow();
  }

  private userId(): string {
    if (!this.session) throw new Error('Not signed in.');
    return this.session.user.id;
  }

  private scheduleRetry(): void {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    const delay = Math.min(this.opts.backoffBaseMs * 2 ** Math.max(0, this.failures - 1), this.opts.backoffMaxMs);
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      void this.syncNow();
    }, delay);
  }

  private async runOnce(refreshed: boolean): Promise<void> {
    if (!this.session) return;
    if (!this.opts.isOnline()) {
      this.set({ offline: true });
      return;
    }
    this.set({ syncing: true, offline: false });
    try {
      await this.prepareUser();
      const pushFailed = await this.push();
      await this.pull();
      this.failures = pushFailed > 0 ? this.failures + 1 : 0;
      if (pushFailed === 0) this.set({ lastError: null }); // else keep the specific push error set by pushChunk
      if (pushFailed > 0) this.scheduleRetry();
    } catch (e) {
      if (isAuthFailure(e) && !refreshed) {
        await this.recoverSession();
        if (this.session) await this.runOnce(true);
      } else if (isAuthFailure(e)) {
        await this.adopt(null);
        this.set({ lastError: 'Session expired. Sign in again.' });
      } else {
        this.failures++;
        this.set({ lastError: errText(e) });
        this.scheduleRetry();
      }
    } finally {
      await this.refreshPending();
      this.set({ syncing: false });
    }
  }

  private async recoverSession(): Promise<void> {
    const { data, error } = await this.client.auth.refreshSession();
    if (error || !data.session) {
      await this.adopt(null);
      this.set({ lastError: 'Session expired. Sign in again.' });
      return;
    }
    this.session = data.session;
  }

  /** First sign-in (or a different account) on this device: queue every local record so LWW can merge. */
  private async prepareUser(): Promise<void> {
    const userId = this.userId();
    const marker = await this.db.meta.get('sync_user_id');
    if (marker?.value === userId) return;
    await this.tx(async () => {
      await this.db.meta.put({ key: 'last_pull_cursor', value: EPOCH_CURSOR });
      const ts = nowIso();
      for (const t of SYNC_ORDER) {
        const recs = await this.tableOf(t).toArray();
        for (const rec of recs) {
          if (SYNC_TABLES[t].localOnly?.(rec)) continue;
          const has = await this.db.outbox.where('[table+record_id]').equals([t, rec.id]).count();
          if (has === 0) await this.db.outbox.add({ table: t, record_id: rec.id, created_at: ts, attempts: 0 });
        }
      }
    });
  }

  private tx<T>(fn: () => Promise<T>): Promise<T> {
    const stores = [...SYNC_ORDER.map((t) => this.db.table(t)), this.db.outbox, this.db.meta];
    return this.db.transaction('rw', stores, fn);
  }

  private tableOf(t: SyncTable): Table<AnyRec, string> {
    return this.db.table(t) as unknown as Table<AnyRec, string>;
  }

  // ---- push ---------------------------------------------------------------

  /** Returns the number of outbox rows still failing after this push. */
  private async push(): Promise<number> {
    const rows = await this.db.outbox.toArray();
    let failed = 0;
    for (const t of SYNC_ORDER) {
      const items = rows.filter((r) => r.table === t).sort((a, b) => (a.id ?? 0) - (b.id ?? 0));
      for (const chunk of chunks(items, this.opts.chunkSize)) failed += await this.pushChunk(t, chunk);
    }
    return failed;
  }

  private async pushChunk(table: SyncTable, items: OutboxRow[]): Promise<number> {
    const userId = this.userId();
    const recs: { row: OutboxRow; rec: AnyRec }[] = [];
    for (const row of items) {
      const rec = await this.tableOf(table).get(row.record_id);
      if (!rec || SYNC_TABLES[table].localOnly?.(rec)) {
        await this.db.outbox.delete(row.id as number);
        continue;
      }
      recs.push({ row, rec });
    }
    if (recs.length === 0) return 0;

    const onConflict = SYNC_TABLES[table].onConflict;
    const res = await this.client.from(table).upsert(recs.map((r) => toRemote(table, r.rec, userId)), { onConflict });
    if (!res.error) {
      await this.ack(recs);
      return 0;
    }
    const info = { message: res.error.message, code: res.error.code, status: res.status };
    if (isAuthFailure(info)) throw new RemoteFailure(info);

    // Batch rejected: isolate the bad row(s) so the rest still reach the server.
    let failed = 0;
    for (const r of recs) {
      const one = await this.client.from(table).upsert([toRemote(table, r.rec, userId)], { onConflict });
      if (!one.error) {
        await this.ack([r]);
        continue;
      }
      const oneInfo = { message: one.error.message, code: one.error.code, status: one.status };
      if (isAuthFailure(oneInfo)) throw new RemoteFailure(oneInfo);
      failed++;
      this.set({ lastError: errText(new Error(oneInfo.message)) });
      await this.db.outbox.update(r.row.id as number, { attempts: r.row.attempts + 1 });
    }
    return failed;
  }

  /** Clears outbox rows only after the server accepted the state, and only if nothing changed meanwhile. */
  private async ack(recs: { row: OutboxRow; rec: AnyRec }[]): Promise<void> {
    await this.tx(async () => {
      for (const { row, rec } of recs) {
        const cur = await this.tableOf(row.table).get(row.record_id);
        if (!cur || (cur.updated_at === rec.updated_at && cur.device_id === rec.device_id)) {
          await this.db.outbox.where('[table+record_id]').equals([row.table, row.record_id]).delete();
        }
      }
    });
  }

  // ---- pull ---------------------------------------------------------------

  private async pull(): Promise<void> {
    const userId = this.userId();
    const cur = await this.db.meta.get('last_pull_cursor');
    const cursor = typeof cur?.value === 'string' ? cur.value : EPOCH_CURSOR;

    const pulled = new Map<SyncTable, Row[]>();
    for (const t of SYNC_ORDER) pulled.set(t, await this.fetchAll(t, cursor));

    let newCursor = cursor;
    let newKey = tsKey(cursor);
    for (const rows of pulled.values()) {
      for (const r of rows) {
        const k = tsKey(String(r.server_updated_at));
        if (k > newKey) {
          newKey = k;
          newCursor = String(r.server_updated_at);
        }
      }
    }

    await this.tx(async () => {
      for (const [t, rows] of pulled) {
        for (const remote of rows) {
          const local = fromRemote(t, remote);
          const existing = await this.tableOf(t).get(local.id);
          if (remoteWins(existing, local)) {
            await this.tableOf(t).put(local as AnyRec);
            await this.db.outbox.where('[table+record_id]').equals([t, local.id]).delete();
          }
        }
      }
      await this.db.meta.put({ key: 'last_pull_cursor', value: newCursor });
      await this.db.meta.put({ key: 'sync_user_id', value: userId });
      await this.db.meta.put({ key: 'last_sync_at', value: nowIso() });
    });
  }

  private async fetchAll(table: SyncTable, cursor: string): Promise<Row[]> {
    const out: Row[] = [];
    let from = cursor;
    for (;;) {
      const res = await this.client
        .from(table)
        .select('*')
        .gte('server_updated_at', from)
        .order('server_updated_at', { ascending: true })
        .limit(this.opts.pageSize);
      if (res.error) throw new RemoteFailure({ message: res.error.message, code: res.error.code, status: res.status });
      const rows = (res.data ?? []) as Row[];
      out.push(...rows);
      if (rows.length < this.opts.pageSize) break;
      const last = String(rows[rows.length - 1].server_updated_at);
      if (tsKey(last) === tsKey(from)) throw new Error(`Too many ${table} rows share one timestamp.`);
      from = last;
    }
    return out;
  }
}


