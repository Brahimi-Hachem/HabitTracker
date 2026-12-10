// App-facing sync entry: one engine on the real Supabase client, plus browser triggers
// (app start, online, tab visible, 60 s poll while visible). Local writes trigger via outbox hooks.
import { createClient } from '@supabase/supabase-js';
import { SUPABASE_ANON_KEY, SUPABASE_URL } from '../config';
import { db } from '../db/schema';
import { SyncEngine } from './engine';

const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: 'habits-auth' },
});

export const sync = new SyncEngine(supabase, db);

let started = false;

/** Call once after the app mounts. Safe offline and signed-out (no network calls). */
export async function startSync(): Promise<void> {
  if (started) return;
  started = true;
  window.addEventListener('online', () => sync.setOnline(true));
  window.addEventListener('offline', () => sync.setOnline(false));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void sync.syncNow();
  });
  setInterval(() => {
    if (document.visibilityState === 'visible') void sync.syncNow();
  }, 60_000);
  await sync.start();
}
