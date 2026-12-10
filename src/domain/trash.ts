// Trash rules (spec 4): a deleted habit stays restorable for trash_days, then leaves the list.
const DAY_MS = 86_400_000;

/** Whole days left in Trash, or null when the item is not (or no longer) in the Trash. */
export function trashDaysLeft(deletedAt: string | null, trashDays: number, now: number): number | null {
  if (!deletedAt) return null;
  const t = Date.parse(deletedAt);
  if (!(t > 0)) return null;
  const left = Math.ceil((t + trashDays * DAY_MS - now) / DAY_MS);
  return left > 0 ? left : null;
}
