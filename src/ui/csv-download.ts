// CSV download of all active check-ins (v1.2). Read-only: reads Dexie, never writes.
import { db } from '../db/schema';
import { checkInsToCsv } from '../domain/csv';

/** Builds the CSV from local data and triggers a browser download. Returns the file name. */
export async function downloadCheckInsCsv(today: string): Promise<string> {
  const [habits, checks] = await Promise.all([db.habits.toArray(), db.check_ins.toArray()]);
  const csv = checkInsToCsv(habits, checks);
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const name = `habits-check-ins-${today}.csv`;
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return name;
}
