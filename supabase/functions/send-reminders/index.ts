// Edge Function `send-reminders`. Called every minute by pg_cron through pg_net (see migration 003).
// Secrets (Supabase function secrets, never in the repo): CRON_SECRET, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY,
// VAPID_SUBJECT. SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by the platform.
// Deploy with "Verify JWT" OFF (pg_cron sends no user JWT); the x-cron-secret header is the gate.
import { createClient } from 'npm:@supabase/supabase-js@2';
import {
  dueHabitReminders, dueReminders, reminderMessage,
  type CheckRow, type DueReminder, type HabitRow, type PlannerRow, type UserPrefs,
} from './due.ts';
import { sendWebPush, type PushTarget, type VapidKeys } from './webpush.ts';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function sameSecret(a: string, b: string): boolean {
  if (!a || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// Subscription endpoints are client-writable. Only call real push services (blocks server-side request forgery).
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /(^|\.)push\.apple\.com$/, /\.notify\.windows\.com$/, /^[a-z0-9-]+\.push\.services\.mozilla\.com$/];
function allowedEndpoint(endpoint: string): boolean {
  try {
    const u = new URL(endpoint);
    return u.protocol === 'https:' && !u.port && PUSH_HOSTS.some((re) => re.test(u.hostname));
  } catch {
    return false;
  }
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405);
  const cronSecret = Deno.env.get('CRON_SECRET') ?? '';
  if (!sameSecret(req.headers.get('x-cron-secret') ?? '', cronSecret)) return json({ error: 'unauthorized' }, 401);

  const vapid: VapidKeys = {
    publicKey: Deno.env.get('VAPID_PUBLIC_KEY') ?? '',
    privateKey: Deno.env.get('VAPID_PRIVATE_KEY') ?? '',
    subject: Deno.env.get('VAPID_SUBJECT') ?? '',
  };
  if (!vapid.publicKey || !vapid.privateKey || !vapid.subject) return json({ error: 'vapid not configured' }, 500);

  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false },
  });
  const now = Date.now();

  const { data: events, error: evErr } = await db
    .from('planner_events')
    .select('id,user_id,title,start_at,end_at,timezone,all_day,recurrence,reminder_minutes_before,deleted_at')
    .is('deleted_at', null);
  if (evErr) return json({ error: 'read planner_events failed' }, 500);

  // Habit reminders: active habits with a reminder time, the owners' timezone/day start, and recent check-ins.
  const { data: habits, error: hErr } = await db
    .from('habits')
    .select('id,user_id,name,schedule_type,schedule_days,schedule_n,start_date,reminder_time,archived_at,deleted_at')
    .is('deleted_at', null)
    .is('archived_at', null)
    .not('reminder_time', 'is', null);
  if (hErr) return json({ error: 'read habits failed' }, 500);
  const habitRows = (habits ?? []) as HabitRow[];
  let habitDue: DueReminder[] = [];
  if (habitRows.length > 0) {
    const userIds = [...new Set(habitRows.map((h) => h.user_id))];
    const { data: prefs, error: pErr } = await db
      .from('settings').select('user_id,timezone,day_start_hour').in('user_id', userIds).is('deleted_at', null);
    if (pErr) return json({ error: 'read settings failed' }, 500);
    // Logical day can differ from the UTC date by about a day, so check -2..+2 UTC days.
    const dates = [-2, -1, 0, 1, 2].map((d) => new Date(now + d * 86_400_000).toISOString().slice(0, 10));
    const { data: checks, error: cErr } = await db
      .from('check_ins').select('habit_id,date,status,deleted_at')
      .in('date', dates).in('habit_id', habitRows.map((h) => h.id));
    if (cErr) return json({ error: 'read check_ins failed' }, 500);
    habitDue = dueHabitReminders(habitRows, (checks ?? []) as CheckRow[], (prefs ?? []) as UserPrefs[], now);
  }

  const due = [...dueReminders((events ?? []) as PlannerRow[], now), ...habitDue];
  if (due.length === 0) return json({ due: 0, sent: 0 });

  // Dedupe: claim each reminder in notification_log. Only rows inserted here are sent.
  const { data: claimed, error: claimErr } = await db
    .from('notification_log')
    .upsert(due.map((r) => ({ user_id: r.user_id, event_id: r.event_id, fire_at: r.fire_at })),
      { onConflict: 'user_id,event_id,fire_at', ignoreDuplicates: true })
    .select('user_id,event_id,fire_at');
  if (claimErr) return json({ error: 'claim failed' }, 500);
  const claimedKeys = new Set((claimed ?? []).map((c) => `${c.event_id}|${new Date(c.fire_at).toISOString()}`));
  const toSend = due.filter((r) => claimedKeys.has(r.key));
  if (toSend.length === 0) return json({ due: due.length, sent: 0, already_sent: due.length });

  const userIds = [...new Set(toSend.map((r) => r.user_id))];
  const { data: subs, error: subErr } = await db
    .from('push_subscriptions')
    .select('id,user_id,endpoint,p256dh,auth')
    .in('user_id', userIds)
    .is('deleted_at', null);
  if (subErr) return json({ error: 'read push_subscriptions failed' }, 500);

  let sent = 0;
  let gone = 0;
  let retry = 0;
  const nowIso = new Date(now).toISOString();
  for (const r of toSend) {
    const msg = JSON.stringify(reminderMessage(r));
    let delivered = 0;
    let transient = 0;
    for (const s of (subs ?? []).filter((x) => x.user_id === r.user_id)) {
      if (!allowedEndpoint(s.endpoint)) {
        await db.from('push_subscriptions').update({ deleted_at: nowIso, updated_at: nowIso, device_id: 'server' }).eq('id', s.id);
        gone++;
        continue;
      }
      const target: PushTarget = { endpoint: s.endpoint, p256dh: s.p256dh, auth: s.auth };
      try {
        const status = await sendWebPush(target, msg, vapid);
        if (status >= 200 && status < 300) delivered++;
        else if (status === 404 || status === 410) {
          // Subscription expired or revoked: soft-delete so no device keeps getting pushes.
          await db.from('push_subscriptions').update({ deleted_at: nowIso, updated_at: nowIso, device_id: 'server' }).eq('id', s.id);
          gone++;
        } else transient++;
      } catch {
        transient++;
      }
    }
    if (delivered > 0) {
      sent++;
      await db.from('notification_log').update({ sent_at: nowIso }).match({ user_id: r.user_id, event_id: r.event_id, fire_at: r.fire_at });
    } else if (transient > 0) {
      // Nothing delivered and the failure may recover: release the claim so the next run retries (lookback window).
      retry++;
      await db.from('notification_log').delete().match({ user_id: r.user_id, event_id: r.event_id, fire_at: r.fire_at });
    }
  }
  console.log(JSON.stringify({ due: due.length, sent, gone, retry }));
  return json({ due: due.length, sent, gone, retry });
});
