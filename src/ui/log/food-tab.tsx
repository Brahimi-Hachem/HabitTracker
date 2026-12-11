// Food: day summary against the target, meal groups, add and edit entries.
import { useState } from 'preact/hooks';
import { deleteFoodEntry, updateFoodEntry } from '../../db/repo';
import { db, type FoodEntry, type MealSlot } from '../../db/schema';
import { daySummary } from '../../domain/energy';

import { showToast } from '../components/Toast';
import { Icon } from '../components/Icon';
import { useLiveQuery } from '../hooks/useLiveQuery';
import { AddFoodDialog } from './add-food';
import { energyTarget } from './target';

export const MEAL_LABEL: Record<MealSlot, string> = { breakfast: 'Breakfast', lunch: 'Lunch', dinner: 'Dinner', snack: 'Snack' };
const MEALS: MealSlot[] = ['breakfast', 'lunch', 'dinner', 'snack'];

export function FoodTab({ date }: { date: string }) {
  const entries = useLiveQuery(() => db.food_entries.toArray(), []);
  const workouts = useLiveQuery(() => db.workouts.toArray(), []);
  const weights = useLiveQuery(() => db.weights.toArray(), []);
  const settings = useLiveQuery(() => db.settings.get('singleton'), []);
  const [adding, setAdding] = useState<MealSlot | null>(null);

  if (entries === undefined || workouts === undefined || weights === undefined || settings === undefined) {
    return <p class="empty muted">Loading...</p>;
  }
  const dayEntries = entries.filter((e) => !e.deleted_at && e.date === date);
  const dayWorkouts = workouts.filter((w) => !w.deleted_at && w.date === date);
  const latest = weights.filter((w) => !w.deleted_at).sort((a, b) => (a.date < b.date ? 1 : -1))[0];
  const target = energyTarget(settings, latest?.kg ?? null);
  const eaten = dayEntries.reduce((s, e) => s + e.kcal, 0);
  const burned = dayWorkouts.reduce((s, w) => s + (w.kcal ?? 0), 0);
  const summary = target ? daySummary(eaten, burned, target.kcal) : null;

  return (
    <div class="log-food">
      <section class="card summary" aria-labelledby="sum-title">
        <h2 id="sum-title">Energy</h2>
        {summary ? (
          <>
            <p class={`summary-main${summary.overTarget ? ' over' : ''}`}>
              {summary.overTarget ? `${Math.abs(summary.remaining)} kcal over` : `${summary.remaining} kcal left`}
              <span class="muted"> of {summary.target}</span>
            </p>
            {target?.belowFloor && <p class="field-error" role="note">Your override is below the safe minimum. Check it with a doctor or dietitian if unsure.</p>}
          </>
        ) : (
          <p class="muted">Set your body profile in <a href="#/settings">Settings</a> to see a daily target.</p>
        )}
        <dl class="summary-grid">
          <div><dt>Eaten</dt><dd>{eaten} kcal</dd></div>
          <div><dt>Burned</dt><dd>{burned} kcal</dd></div>
          <div><dt>Net</dt><dd>{eaten - burned} kcal</dd></div>
        </dl>
        {summary && (
          <div class="bar summary-bar" role="img" aria-label={`${eaten - burned} of ${summary.target} kcal net`}>
            <span style={{ width: `${Math.min(100, ((eaten - burned) / summary.target) * 100)}%` }} />
          </div>
        )}
      </section>

      {MEALS.map((m) => {
        const list = dayEntries.filter((e) => e.meal === m).sort((a, b) => a.created_at.localeCompare(b.created_at));
        const sum = list.reduce((s, e) => s + e.kcal, 0);
        return (
          <section class="card meal" key={m} aria-labelledby={`meal-${m}`}>
            <div class="row-end">
              <h2 id={`meal-${m}`}>{MEAL_LABEL[m]}</h2>
              <span class="tabular muted">{sum} kcal</span>
            </div>
            {list.length > 0 && (
              <ul class="entry-list">
                {list.map((e) => <EntryRow key={e.id} entry={e} date={date} />)}
              </ul>
            )}
            <button type="button" class="btn ghost" onClick={() => setAdding(m)}>
              <Icon name="plus" size={18} /> Add to {MEAL_LABEL[m].toLowerCase()}
            </button>
          </section>
        );
      })}

      {adding && (
        <AddFoodDialog key={adding} date={date} meal={adding} onClose={() => setAdding(null)} />
      )}
    </div>
  );
}

function EntryRow({ entry, date }: { entry: FoodEntry; date: string }) {
  const [editing, setEditing] = useState(false);
  const [servings, setServings] = useState(String(entry.servings));
  const [err, setErr] = useState<string | null>(null);
  const save = async () => {
    const n = Number(servings);
    if (!(n > 0 && n <= 100)) { setErr('Servings must be above 0 and up to 100.'); return; }
    try {
      await updateFoodEntry(entry.id, { servings: n });
      setEditing(false);
      setErr(null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not save.');
    }
  };
  const remove = async () => {
    try {
      await deleteFoodEntry(entry.id);
      showToast(`Removed ${entry.name}`);
    } catch {
      showToast('Could not remove the entry.');
    }
  };
  return (
    <li class="entry">
      <div class="entry-main">
        <span class="entry-name">{entry.name}</span>
        <span class="muted tabular">{entry.servings} × · {entry.kcal} kcal{entry.source === 'voice' ? ' · voice' : ''}</span>
      </div>
      {editing ? (
        <div class="entry-edit">
          <label class="sr-only" for={`srv-${entry.id}`}>Servings for {entry.name}</label>
          <input id={`srv-${entry.id}`} type="number" inputMode="decimal" min={0.25} step={0.25} value={servings} onInput={(e) => setServings((e.target as HTMLInputElement).value)} />
          <button type="button" class="btn primary" onClick={() => void save()}>Save</button>
          <button type="button" class="btn ghost" onClick={() => { setEditing(false); setErr(null); }}>Cancel</button>
          {err && <p class="field-error" role="alert">{err}</p>}
        </div>
      ) : (
        <div class="entry-actions">
          <button type="button" class="btn ghost" aria-label={`Edit servings of ${entry.name}`} onClick={() => { setServings(String(entry.servings)); setEditing(true); }}>Edit</button>
          <button type="button" class="btn ghost danger-text" aria-label={`Remove ${entry.name} from ${date}`} onClick={() => void remove()}>Remove</button>
        </div>
      )}
    </li>
  );
}
