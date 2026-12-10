// Pure sync rules (spec v1.1 / Karim contract): LWW per record by updated_at,
// tie broken by device_id string order, server cursor compared at microsecond precision.

export interface Stamp {
  updated_at: string;
  device_id: string;
}

/** True when the remote copy should replace the local one. */
export function remoteWins(local: Stamp | undefined | null, remote: Stamp): boolean {
  if (!local) return true;
  const l = Date.parse(local.updated_at);
  const r = Date.parse(remote.updated_at);
  if (r !== l) return r > l;
  return remote.device_id > local.device_id;
}

/**
 * Sortable key for a Postgres timestamptz text value (e.g. "2026-12-10T19:54:01.123456+00:00").
 * Keeps microseconds so the pull cursor never skips a row. Server times are UTC.
 */
export function tsKey(ts: string): string {
  const m = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2})(?:\.(\d+))?/.exec(ts);
  if (!m) throw new Error(`Bad timestamp from server: ${ts}`);
  const ms = Date.parse(`${m[1]}T${m[2]}Z`);
  return `${String(ms).padStart(14, '0')}${(m[3] ?? '').padEnd(6, '0').slice(0, 6)}`;
}
