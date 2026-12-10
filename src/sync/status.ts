// One-line status for Settings > Sync. Pure, so it is unit tested.
import type { SyncStatus } from './engine';

export function statusLine(s: SyncStatus): string {
  if (s.offline) {
    if (s.pending === 0) return 'Offline';
    return `Offline — ${s.pending} change${s.pending === 1 ? '' : 's'} waiting`;
  }
  if (s.syncing) return 'Syncing...';
  if (s.lastError) return 'Sync failed, will retry';
  return 'Up to date';
}
