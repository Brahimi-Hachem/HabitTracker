// Workouts: log by day. kcal shows an estimate at once (latest weigh-in, else 70 kg) and stays editable.
import { useState } from 'preact/hooks';
import { deleteWorkout, logWorkout, ValidationError } from '../../db/repo';
import { db } from '../../db/schema';
import { WORKOUT_TYPES } from '../../domain/energy';
import { showToast } from '../components/Toast';
import { useLiveQuery } from '../hooks/useLiveQuery';
import { FALLBACK_WEIGHT_KG, workoutEstimate } from './workout-estimate';

export function WorkoutTab({ date }: { date: string }) {
  const workouts = useLiveQuery(() => db.workouts.toArray(), []);
  const weights = useLiveQuery(() => db.weights.toArray(), []);
  const [type, setType] = useState<string>(WORKOUT_TYPES[0].key);
  const [minutes, setMinutes] = useState('30');
  const [kcal, setKcal] = useState('');
  const [kcalEdited, setKcalEdited] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (workouts === undefined) return <p class="empty muted">Loading...</p>;

  const list = workouts.filter((w) => !w.deleted_at && w.date === date);
  const label = (key: string) => WORKOUT_TYPES.find((t) => t.key === key)?.label ?? key;
  const burned = list.reduce((s, w) => s + (w.kcal ?? 0), 0);

  const liveWeights = (weights ?? []).filter((w) => !w.deleted_at);
  const latest = liveWeights.length ? liveWeights.reduce((best, w) => (w.date > best.date ? w : best)).kg : null;
  const est = workoutEstimate(type, Number(minutes), latest);
  const shownKcal = kcalEdited ? kcal : est.kcal === null ? '' : String(est.kcal);

  const save = async () => {
    const dur = Number(minutes);
    try {
      await logWorkout({
        date,
        type,
        duration_min: dur,
        kcal: shownKcal.trim() === '' ? undefined : Number(shownKcal),
      });
      setMinutes('30');
      setKcal('');
      setKcalEdited(false);
      setError(null);
      showToast(`Logged ${label(type)}.`);
    } catch (e) {
      setError(e instanceof ValidationError ? Object.values(e.fields)[0] : 'Could not log the workout.');
    }
  };

  return (
    <div class="log-workouts">
      <section class="card" aria-labelledby="add-workout-title">
        <h2 id="add-workout-title">Add workout</h2>
        <form class="form" noValidate onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <div class="field">
            <label for="wo-type">Activity</label>
            <select id="wo-type" value={type} onChange={(e) => { setType((e.target as HTMLSelectElement).value); setKcalEdited(false); }}>
              {WORKOUT_TYPES.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
            </select>
          </div>
          <div class="field-row">
            <div class="field grow">
              <label for="wo-min">Minutes</label>
              <input id="wo-min" type="number" inputMode="numeric" min={0} max={1440} value={minutes} onInput={(e) => { setMinutes((e.target as HTMLInputElement).value); setKcalEdited(false); }} />
            </div>
            <div class="field grow">
              <label for="wo-kcal">kcal burned</label>
              <input id="wo-kcal" type="number" inputMode="numeric" min={0} value={shownKcal} onInput={(e) => { setKcal((e.target as HTMLInputElement).value); setKcalEdited(true); }} />
            </div>
          </div>
          {est.kcal !== null && (
            <p class="hint">
              {kcalEdited
                ? 'Your kcal value is used. '
                : est.usesFallback
                  ? `Estimate at ${FALLBACK_WEIGHT_KG} kg. Set your weight with a weigh-in on the Weight tab. `
                  : `Estimate from your latest weigh-in (${est.weightKg} kg). `}
              {kcalEdited && (
                <button type="button" class="btn ghost" onClick={() => setKcalEdited(false)}>Use estimate</button>
              )}
            </p>
          )}
          {error && <p class="field-error" role="alert">{error}</p>}
          <div class="form-actions">
            <button type="submit" class="btn primary">Log workout</button>
          </div>
        </form>
      </section>

      <section class="card" aria-labelledby="day-workouts-title">
        <div class="row-end">
          <h2 id="day-workouts-title">This day</h2>
          <span class="tabular muted">{burned} kcal burned</span>
        </div>
        {list.length === 0 ? (
          <p class="muted">No workouts logged for this day.</p>
        ) : (
          <ul class="entry-list">
            {list.map((w) => (
              <li key={w.id} class="entry">
                <div class="entry-main">
                  <span class="entry-name">{label(w.type)}</span>
                  <span class="muted tabular">{w.duration_min} min · {w.kcal === null ? 'no kcal' : `${w.kcal} kcal`}</span>
                </div>
                <button type="button" class="btn ghost danger-text" aria-label={`Delete ${label(w.type)} workout`}
                  onClick={() => void deleteWorkout(w.id).then(() => showToast('Workout deleted.')).catch(() => showToast('Could not delete.'))}>
                  Delete
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
