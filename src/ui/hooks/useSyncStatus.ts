import { useEffect, useState } from 'preact/hooks';
import { sync } from '../../sync';
import type { SyncStatus } from '../../sync/engine';

/** Live sync status for Settings. */
export function useSyncStatus(): SyncStatus {
  const [status, setStatus] = useState<SyncStatus>(sync.getStatus());
  useEffect(() => sync.subscribe(() => setStatus(sync.getStatus())), []);
  return status;
}
