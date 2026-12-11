// Web Push for this device: subscribe after the user turns notifications on, store the subscription
// in push_subscriptions (synced), and unsubscribe when the user turns them off or signs out.
import { VAPID_PUBLIC_KEY } from '../config';
import { db } from '../db/schema';
import { removePushSubscriptions, savePushSubscription } from '../db/repo';

export type PushState = 'unsupported' | 'denied' | 'off' | 'on';

export function pushSupported(): boolean {
  return typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

function keyBytes(b64u: string): Uint8Array<ArrayBuffer> {
  const b64 = b64u.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(b64u.length / 4) * 4, '=');
  const bin = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function deviceLabel(): string {
  return window.matchMedia?.('(max-width: 600px)').matches ? 'phone' : 'desktop';
}

async function currentSubscription(): Promise<PushSubscription | null> {
  const reg = await navigator.serviceWorker.ready;
  return reg.pushManager.getSubscription();
}

export async function pushState(): Promise<PushState> {
  if (!pushSupported()) return 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  const sub = await currentSubscription();
  return sub && Notification.permission === 'granted' ? 'on' : 'off';
}

/** Asks permission, subscribes this browser, and saves the subscription for sync. Throws with a user-facing message. */
export async function enablePush(): Promise<void> {
  if (!pushSupported()) throw new Error('This browser does not support notifications.');
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error('Notifications are blocked. Allow them in the browser settings.');
  const reg = await navigator.serviceWorker.ready;
  const sub = (await reg.pushManager.getSubscription()) ??
    (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(VAPID_PUBLIC_KEY) }));
  const json = sub.toJSON();
  const p256dh = json.keys?.p256dh;
  const auth = json.keys?.auth;
  if (!json.endpoint || !p256dh || !auth) throw new Error('The browser returned an incomplete subscription.');
  await savePushSubscription({ endpoint: json.endpoint, p256dh, auth, device_label: deviceLabel() });
}

/** Unsubscribes this browser and soft-deletes its local rows (the tombstone syncs, so the server stops sending). */
export async function disablePush(): Promise<void> {
  if (pushSupported()) {
    const sub = await currentSubscription();
    if (sub) await sub.unsubscribe();
  }
  await removePushSubscriptions();
}

/** Sign-out hook. Returns true when a live local subscription was removed, so the caller can sync the tombstone. */
export async function disablePushOnSignOut(): Promise<boolean> {
  const live = (await db.push_subscriptions.toArray()).filter((r) => !r.deleted_at).length;
  if (live === 0) return false;
  await disablePush();
  return true;
}
