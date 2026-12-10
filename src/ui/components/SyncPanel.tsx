import { useState } from 'preact/hooks';
import { sync } from '../../sync';
import { statusLine } from '../../sync/status';
import { useSyncStatus } from '../hooks/useSyncStatus';

function when(iso: string | null): string {
  return iso ? new Date(iso).toLocaleString() : 'Never';
}

/** Settings > Sync: sign in/out, status. App works fully without signing in. */
export function SyncPanel() {
  const s = useSyncStatus();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSignIn(e: Event) {
    e.preventDefault();
    setBusy(true);
    setFormError(await sync.signIn(email, password));
    setPassword('');
    setBusy(false);
  }

  if (!s.signedIn) {
    return (
      <section class="card" aria-labelledby="sync-title">
        <h2 id="sync-title">Sync</h2>
        <p class="muted">Signed out. Your habits stay on this device only.</p>
        <form onSubmit={onSignIn}>
          <div class="field">
            <label for="sync-email">Email</label>
            <input id="sync-email" type="email" autoComplete="username" value={email} onInput={(e) => setEmail((e.target as HTMLInputElement).value)} required />
          </div>
          <div class="field">
            <label for="sync-password">Password</label>
            <input id="sync-password" type="password" autoComplete="current-password" value={password} onInput={(e) => setPassword((e.target as HTMLInputElement).value)} required />
          </div>
          {formError && <p class="hint" role="alert">{formError}</p>}
          <button class="btn primary" type="submit" disabled={busy}>Sign in</button>
        </form>
      </section>
    );
  }

  return (
    <section class="card" aria-labelledby="sync-title">
      <h2 id="sync-title">Sync</h2>
      <p class="muted">Signed in as {s.email}.</p>
      <ul class="muted">
        <li>Last synced: {when(s.lastSyncedAt)}</li>
        <li>Pending changes: {s.pending}</li>
        <li>Status: {statusLine(s)}</li>
        {s.lastError && <li role="alert">Last error: {s.lastError}</li>}
      </ul>
      <div class="field">
        <button class="btn" type="button" onClick={() => void sync.syncNow()} disabled={s.syncing}>Sync now</button>{' '}
        <button class="btn" type="button" onClick={() => void sync.signOut()}>Sign out</button>
      </div>
    </section>
  );
}
