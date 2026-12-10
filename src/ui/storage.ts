import { showToast } from './components/Toast';

let persistAsked = false;

/** Ask the browser not to evict IndexedDB data. Called after a check-in; asked once per session. */
export function ensurePersistent(): void {
  if (persistAsked) return;
  persistAsked = true;
  void navigator.storage?.persist?.().catch(() => undefined);
}

/** Runs a write and turns any error into a toast. */
export async function safely(fn: () => Promise<unknown>): Promise<boolean> {
  try {
    await fn();
    return true;
  } catch (e) {
    showToast(e instanceof Error ? e.message : 'Something went wrong. Nothing was changed.');
    return false;
  }
}
