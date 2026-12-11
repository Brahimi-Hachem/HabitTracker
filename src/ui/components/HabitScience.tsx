// Habit science on the habit detail: why / cue / when-where / reward / stacking, urge log (quit habits),
// milestone badges. Plus the weekly review card on Today.
import { useEffect, useRef, useState } from 'preact/hooks';
import { detectTimezone, logUrge, updateHabitScience, ValidationError, type FieldErrors } from '../../db/repo';
import { db, type CheckIn, type Habit } from '../../db/schema';
import { addDays } from '../../domain/daybound';
import { dayOf, DAY_MS } from '../../domain/planner';
import { cleanCue, milestones, urgeStats, urgesInRange, weeklyReview, type TimeOfDay, TIME_OF_DAY } from '../../domain/science';
import { showToast } from './Toast';
import { Icon } from './Icon';
import { useLiveQuery } from '../hooks/useLiveQuery';

const TRIGGERS = ['Stress', 'Boredom', 'Social', 'Tired', 'Other'];
const BUCKET_LABEL: Record<TimeOfDay, string> = { morning: 'Morning', afternoon: 'Afternoon', evening: 'Evening', night: 'Night' };
const INTENSITY_LABEL = ['Low', '', 'Medium', '', 'Strong'];

// ---- science fields (view + edit) ----------------------------------------

interface Science {
  why: string;
  cue: string;
  when_where: string;
  reward: string;
  stack: string; // habit id or ''
}

const scienceOf = (h: Habit): Science => ({
  why: h.why ?? '',
  cue: h.cue ?? '',
  when_where: h.when_where ?? '',
  reward: h.reward ?? '',
  stack: h.stack_after_habit_id ?? '',
});

export function ScienceCard({ habit }: { habit: Habit }) {
  const habits = useLiveQuery(() => db.habits.toArray(), []) ?? [];
  const [editing, setEditing] = useState(false);
  const [s, setS] = useState<Science>(() => scienceOf(habit));
  const [errors, setErrors] = useState<FieldErrors>({});
  const others = habits.filter((h) => h.id !== habit.id && !h.deleted_at && !h.archived_at);
  const stackName = habits.find((h) => h.id === habit.stack_after_habit_id && !h.deleted_at)?.name;
  const set = (k: keyof Science, v: string) => setS((p) => ({ ...p, [k]: v }));

  const save = async () => {
    try {
      await updateHabitScience(habit.id, {
        why: s.why, cue: s.cue, when_where: s.when_where, reward: s.reward, stack_after_habit_id: s.stack || null,
      });
      setErrors({});
      setEditing(false);
      showToast('Habit science saved.');
    } catch (e) {
      if (e instanceof ValidationError) setErrors(e.fields);
      else showToast('Could not save.');
    }
  };

  const hasAny = Boolean(habit.why || habit.cue || habit.when_where || habit.reward || stackName);

  if (!editing) {
    return (
      <section class="card" aria-labelledby="science-title">
        <div class="row-end">
          <h2 id="science-title">Habit science</h2>
          <button type="button" class="btn ghost" onClick={() => { setS(scienceOf(habit)); setEditing(true); }}>
            <Icon name="edit" size={18} /> Edit science
          </button>
        </div>
        {!hasAny && <p class="muted">Optional. Why it matters, the cue, when and where, the reward, and what it follows.</p>}
        <dl class="science-list">
          {habit.why && (<><dt>Why</dt><dd>{habit.why}</dd></>)}
          {habit.cue && (<><dt>Cue</dt><dd>After I {cleanCue(habit.cue)}</dd></>)}
          {habit.when_where && (<><dt>When and where</dt><dd>{habit.when_where}</dd></>)}
          {stackName && (<><dt>Stacked after</dt><dd>{stackName}</dd></>)}
          {habit.reward && (<><dt>Reward</dt><dd>{habit.reward}</dd></>)}
        </dl>
      </section>
    );
  }

  return (
    <section class="card" aria-labelledby="science-edit-title">
      <h2 id="science-edit-title">Habit science</h2>
      <form class="form" noValidate onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <div class="field">
          <label for="sc-why">Why</label>
          <textarea id="sc-why" rows={2} maxLength={500} placeholder="I want to sleep better and feel rested" value={s.why} onInput={(e) => set('why', (e.target as HTMLTextAreaElement).value)} />
          {errors.why && <p class="field-error">{errors.why}</p>}
        </div>
        <div class="field">
          <label for="sc-cue">Cue (After I ...)</label>
          <input id="sc-cue" type="text" maxLength={200} placeholder="pour my morning coffee" value={s.cue} onInput={(e) => set('cue', (e.target as HTMLInputElement).value)} />
        </div>
        <div class="field">
          <label for="sc-where">When and where</label>
          <input id="sc-where" type="text" maxLength={200} placeholder="7:00, kitchen" value={s.when_where} onInput={(e) => set('when_where', (e.target as HTMLInputElement).value)} />
        </div>
        <div class="field">
          <label for="sc-stack">Stack after (another habit)</label>
          <select id="sc-stack" value={s.stack} onChange={(e) => set('stack', (e.target as HTMLSelectElement).value)} aria-describedby={errors.stack_after_habit_id ? 'sc-stack-err' : undefined}>
            <option value="">None</option>
            {others.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}
          </select>
          {errors.stack_after_habit_id && <p class="field-error" id="sc-stack-err">{errors.stack_after_habit_id}</p>}
        </div>
        <div class="field">
          <label for="sc-reward">Reward</label>
          <input id="sc-reward" type="text" maxLength={200} placeholder="coffee and a check mark" value={s.reward} onInput={(e) => set('reward', (e.target as HTMLInputElement).value)} />
        </div>
        <div class="form-actions">
          <button type="button" class="btn ghost" onClick={() => { setErrors({}); setEditing(false); }}>Cancel</button>
          <button type="submit" class="btn primary">Save science</button>
        </div>
      </form>
    </section>
  );
}

// ---- milestones -------------------------------------------------------------

/** Badges for 7 / 30 / 100 days (best or current streak). Celebrates each new one once per device. */
export function Milestones({ habit, best, current }: { habit: Habit; best: number; current: number }) {
  const ms = milestones(best, current);
  useEffect(() => {
    const earned = ms.filter((m) => m.earned).map((m) => m.days);
    if (!earned.length) return;
    const top = Math.max(...earned);
    try {
      const key = (d: number) => `milestone:${habit.id}:${d}`;
      const fresh = earned.filter((d) => !localStorage.getItem(key(d)));
      earned.forEach((d) => localStorage.setItem(key(d), '1'));
      if (fresh.length) showToast(`${habit.name}: ${top}-day milestone reached.`);
    } catch {
      // storage unavailable: skip the celebration, badges still show
    }
  }, [habit.id, best, current]);

  return (
    <ul class="badges" aria-label="Milestones">
      {ms.map((m) => (
        <li key={m.days} class={`badge${m.earned ? ' earned' : ''}`}>
          <span class="badge-days">{m.days}</span>
          <span class="badge-text">{m.earned ? 'Reached' : `${m.toGo} days to go`}</span>
        </li>
      ))}
    </ul>
  );
}

// ---- urge log (quit habits) -------------------------------------------------

export function UrgeLog({ habit }: { habit: Habit }) {
  const settings = useLiveQuery(() => db.settings.get('singleton'), []);
  const tz = settings?.timezone ?? detectTimezone();
  const urges = useLiveQuery(() => db.urges.toArray(), []);
  const dialog = useRef<HTMLDialogElement>(null);
  const [outcome, setOutcome] = useState<'resisted' | 'slipped'>('resisted');
  const [trigger, setTrigger] = useState<string | null>(null);
  const [custom, setCustom] = useState('');
  const [intensity, setIntensity] = useState(3);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);

  const mine = (urges ?? []).filter((u) => u.habit_id === habit.id && !u.deleted_at);
  const now = Date.now();
  const week = urgesInRange(mine, now - 7 * DAY_MS, now + 1);
  const stats = urgeStats(week, tz);
  const days = Array.from({ length: 7 }, (_, i) => dayOf(now - (6 - i) * DAY_MS, tz));
  const perDay = days.map((d) => {
    const list = week.filter((u) => dayOf(Date.parse(u.at), tz) === d);
    return { day: d, resisted: list.filter((u) => u.outcome === 'resisted').length, slipped: list.filter((u) => u.outcome === 'slipped').length };
  });
  const peak = Math.max(1, ...perDay.map((d) => d.resisted + d.slipped));

  const close = () => dialog.current?.close();
  const reset = () => { setOutcome('resisted'); setTrigger(null); setCustom(''); setIntensity(3); setNote(''); setError(null); };

  const save = async () => {
    const trig = trigger === 'Other' ? custom.trim() : trigger;
    if (trigger === 'Other' && !trig) { setError('Write the trigger or pick another.'); return; }
    try {
      await logUrge({ habit_id: habit.id, at: new Date().toISOString(), outcome, trigger: trig || null, intensity, note: note.trim() || null });
      close();
      showToast(outcome === 'resisted' ? '+1 urge beaten' : 'Logged. The next urge is a fresh chance.');
      reset();
    } catch (e) {
      setError(e instanceof ValidationError ? Object.values(e.fields)[0] : 'Could not save the urge.');
    }
  };

  return (
    <section class="card" aria-labelledby="urge-title">
      <div class="row-end">
        <h2 id="urge-title">Urges</h2>
        <button type="button" class="btn ghost" onClick={() => { reset(); dialog.current?.showModal(); }}>
          I felt an urge
        </button>
      </div>
      <p class="muted">Last 7 days: {stats.resisted} resisted, {stats.slipped} slipped.</p>
      <ul class="urge-bars" aria-label="Urges per day">
        {perDay.map((d) => (
          <li key={d.day}>
            <span class="urge-day">{d.day.slice(8, 10)}</span>
            <span class="urge-bar" aria-hidden="true">
              <span class="urge-bar-r" style={{ width: `${(d.resisted / peak) * 100}%` }} />
              <span class="urge-bar-s" style={{ width: `${(d.slipped / peak) * 100}%` }} />
            </span>
            <span class="urge-count">{d.resisted} resisted, {d.slipped} slipped</span>
          </li>
        ))}
      </ul>
      {stats.topTriggers.length > 0 && (
        <p>Top triggers: {stats.topTriggers.map((t) => `${t.trigger} (${t.count})`).join(', ')}</p>
      )}

      <dialog class="dialog urge-dialog" ref={dialog} aria-labelledby="urge-dialog-title">
        <div class="dialog-body">
          <h2 id="urge-dialog-title">I felt an urge</h2>
          <fieldset class="field-group">
            <legend>What happened</legend>
            <div class="urge-outcome">
              <button type="button" aria-pressed={outcome === 'resisted'} class={`urge-big${outcome === 'resisted' ? ' on-ok' : ''}`} onClick={() => setOutcome('resisted')}>Resisted</button>
              <button type="button" aria-pressed={outcome === 'slipped'} class={`urge-big${outcome === 'slipped' ? ' on-slip' : ''}`} onClick={() => setOutcome('slipped')}>Slipped</button>
            </div>
          </fieldset>
          <fieldset class="field-group">
            <legend>Trigger</legend>
            <div class="check-grid">
              {TRIGGERS.map((t) => (
                <button key={t} type="button" class="chip" aria-pressed={trigger === t} onClick={() => setTrigger(trigger === t ? null : t)}>{t}</button>
              ))}
            </div>
            {trigger === 'Other' && (
              <input type="text" maxLength={120} aria-label="Other trigger" placeholder="Describe it" value={custom} onInput={(e) => setCustom((e.target as HTMLInputElement).value)} />
            )}
          </fieldset>
          <fieldset class="field-group">
            <legend>Intensity</legend>
            <div class="intensity" role="group" aria-label="Intensity 1 to 5">
              {[1, 2, 3, 4, 5].map((n) => (
                <button key={n} type="button" aria-pressed={intensity === n} aria-label={`${n}${INTENSITY_LABEL[n - 1] ? `, ${INTENSITY_LABEL[n - 1]}` : ''}`} onClick={() => setIntensity(n)}>
                  <span>{n}</span>
                  <small aria-hidden="true">{INTENSITY_LABEL[n - 1]}</small>
                </button>
              ))}
            </div>
          </fieldset>
          <div class="field">
            <label for="urge-note">Note (optional)</label>
            <input id="urge-note" type="text" maxLength={280} value={note} onInput={(e) => setNote((e.target as HTMLInputElement).value)} />
          </div>
          {error && <p class="field-error" role="alert">{error}</p>}
          <div class="form-actions">
            <button type="button" class="btn ghost" onClick={close}>Cancel</button>
            <button type="button" class="btn primary" onClick={() => void save()}>Save</button>
          </div>
        </div>
      </dialog>
    </section>
  );
}

// ---- weekly review (Today, Sunday and Monday) --------------------------------

export function WeeklyReview({ today, habits, checks, tz }: { today: string; habits: Habit[]; checks: CheckIn[]; tz: string }) {
  const urges = useLiveQuery(() => db.urges.toArray(), []);
  const key = `weekly-review-dismissed:${today}`;
  const [gone, setGone] = useState(() => {
    try { return localStorage.getItem(key) === '1'; } catch { return false; }
  });
  const weekday = new Date(`${today}T00:00:00Z`).getUTCDay();
  if (gone || (weekday !== 0 && weekday !== 1)) return null;

  const byHabit = new Map<string, Map<string, CheckIn>>();
  for (const c of checks) {
    if (c.deleted_at) continue;
    let m = byHabit.get(c.habit_id);
    if (!m) byHabit.set(c.habit_id, (m = new Map()));
    m.set(c.date, c);
  }
  const rows = weeklyReview(habits, byHabit, today);
  const from = Date.parse(`${addDays(today, -6)}T00:00:00Z`) - 24 * 60 * 60 * 1000;
  const to = Date.parse(`${addDays(today, 1)}T00:00:00Z`) + 24 * 60 * 60 * 1000;
  const stats = urgeStats(urgesInRange(urges ?? [], from, to), tz);
  const dismiss = () => {
    try { localStorage.setItem(key, '1'); } catch { /* keep it visible this session */ }
    setGone(true);
  };

  return (
    <section class="card weekly-review" aria-labelledby="weekly-title">
      <div class="row-end">
        <h2 id="weekly-title">Weekly review</h2>
        <button type="button" class="btn ghost" onClick={dismiss}>Dismiss</button>
      </div>
      {rows.length === 0 ? (
        <p class="muted">No habits to review yet.</p>
      ) : (
        <ul class="review-rows">
          {rows.map((r) => (
            <li key={r.habitId}>
              <span>{r.name}</span>
              <span class="tabular">{r.due ? `${r.done}/${r.due} done` : 'Nothing due'}</span>
            </li>
          ))}
        </ul>
      )}
      {stats.total > 0 && (
        <>
          <h3 class="review-sub">Urges by time of day</h3>
          <ul class="review-rows">
            {TIME_OF_DAY.map((b) => (
              <li key={b}>
                <span>{BUCKET_LABEL[b]}</span>
                <span class="tabular">
                  {stats.byTime[b].count}{stats.byTime[b].topTrigger ? ` · mostly ${stats.byTime[b].topTrigger}` : ''}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
