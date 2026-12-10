import { useEffect, useState } from 'preact/hooks';
import { liveQuery } from 'dexie';

/** Dexie liveQuery for Preact. Re-runs when the DB changes or deps change. */
export function useLiveQuery<T>(query: () => T | Promise<T>, deps: unknown[]): T | undefined {
  const [value, setValue] = useState<T | undefined>(undefined);
  useEffect(() => {
    const sub = liveQuery(query).subscribe({
      next: (v) => setValue(v),
      error: (e) => console.error(e),
    });
    return () => sub.unsubscribe();
  }, deps);
  return value;
}
