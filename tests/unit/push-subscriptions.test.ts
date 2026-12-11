// Re-subscribe rule: one local row per endpoint (unique(user_id, endpoint) on the server).
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../../src/db/schema';
import { initRepo, removePushSubscriptions, savePushSubscription } from '../../src/db/repo';

const EP = 'https://push.example.test/device-1';
const input = (over: Record<string, string> = {}) => ({ endpoint: EP, p256dh: 'k1', auth: 'a1', device_label: 'phone', ...over });

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()));
  await initRepo();
});

describe('push subscription rows', () => {
  it('subscribing twice on the same endpoint reuses the row (same id, new keys)', async () => {
    const first = await savePushSubscription(input());
    const second = await savePushSubscription(input({ p256dh: 'k2', auth: 'a2' }));
    expect(second.id).toBe(first.id);
    const live = (await db.push_subscriptions.toArray()).filter((r) => !r.deleted_at);
    expect(live).toHaveLength(1);
    expect(live[0]).toMatchObject({ p256dh: 'k2', auth: 'a2' });
  });

  it('a different endpoint gets its own row', async () => {
    await savePushSubscription(input());
    await savePushSubscription(input({ endpoint: 'https://push.example.test/device-2' }));
    expect(await db.push_subscriptions.count()).toBe(2);
  });

  it('removing soft-deletes (tombstone kept); re-subscribing revives the same row', async () => {
    const first = await savePushSubscription(input());
    expect(await removePushSubscriptions(EP)).toBe(1);
    const gone = await db.push_subscriptions.get(first.id);
    expect(gone?.deleted_at).not.toBeNull();
    const again = await savePushSubscription(input());
    expect(again.id).toBe(first.id);
    expect((await db.push_subscriptions.get(first.id))?.deleted_at).toBeNull();
  });

  it('new subscription rows are queued for sync', async () => {
    const s = await savePushSubscription(input());
    expect(await db.outbox.where('[table+record_id]').equals(['push_subscriptions', s.id]).count()).toBe(1);
  });
});
