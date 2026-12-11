// Weight: one weigh-in per day, 7-day moving average chart, delta over a week.
import { useState } from 'preact/hooks';
import { deleteWeight, setWeight, ValidationError } from '../../db/repo';
import { db } from '../../db/schema';
import { weightTrend } from '../../domain/energy';
import { DAY_MS } from '../../domain/planner';
import { addDays } from '../../domain/daybound';
import { showToast } from '../components/Toast';
import { useLiveQuery } from '../hooks/useLiveQuery';

const RANGES = [7, 30, 90] as const;

export function WeightTab({ date, today }: { date: string; today: string }) {
  const weights = useLiveQuery(() => db.weights.toArray(), []);
  const [kg, setKg] = useState('');
  const [range, setRange] = useState<(typeof RANGES)[number]>(30);
  const [error, setError] = useState<string | null>(null);
  if (weights === undefined) return <p class="empty muted">Loading...</p>;

  const live = weights.filter((w) => !w.deleted_at).sort((a, b) => (a.date < b.date ? -1 : 1));
  const from = addDays(today, -(range - 1));
  const shown = live.filter((w) => w.date >= from && w.date <= today);
  const trend = weightTrend(live).filter((p) => p.date >= from);
  const latest = live[live.length - 1];
  const weekAgo = live.filter((w) => w.date <= addDays(latest?.date ?? today, -7)).pop();
  const delta = latest && weekAgo ? Math.round((latest.kg - weekAgo.kg) * 10) / 10 : null;

  const save = async () => {
    const n = Number(kg.replace(',', '.'));
    try {
      await setWeight(date, n);
      setKg('');
      setError(null);
      showToast(`Saved ${n} kg for ${date === today ? 'today' : date}.`);
    } catch (e) {
      setError(e instanceof ValidationError ? Object.values(e.fields)[0] : 'Could not save the weight.');
    }
  };

  return (
    <div class="log-weight">
      <section class="card" aria-labelledby="weigh-title">
        <h2 id="weigh-title">Weigh-in for {date === today ? 'today' : date}</h2>
        <form class="form" noValidate onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <div class="field-row">
            <div class="field grow">
              <label for="weight-kg">Weight (kg)</label>
              <input id="weight-kg" type="number" inputMode="decimal" step={0.1} min={20} max={400} value={kg} onInput={(e) => setKg((e.target as HTMLInputElement).value)} aria-describedby={error ? 'weight-err' : undefined} />
            </div>
            <button type="submit" class="btn primary" disabled={!kg}>Save weight</button>
          </div>
          {error && <p class="field-error" id="weight-err" role="alert">{error}</p>}
        </form>
      </section>

      <section class="card" aria-labelledby="trend-title">
        <div class="row-end">
          <h2 id="trend-title">Trend</h2>
          <div class="seg" role="group" aria-label="Range">
            {RANGES.map((r) => (
              <button key={r} type="button" aria-pressed={range === r} onClick={() => setRange(r)}>{r} days</button>
            ))}
          </div>
        </div>
        {latest ? (
          <p class="summary-main">
            {latest.kg} kg
            <span class="muted"> {delta === null ? '' : `· ${delta > 0 ? '+' : ''}${delta} kg vs 7 days ago`}</span>
          </p>
        ) : (
          <p class="muted">No weigh-ins yet.</p>
        )}
        <WeightChart points={shown} trend={trend.filter((p) => p.date <= today)} label={`Weight, last ${range} days`} />
      </section>

      <section class="card" aria-labelledby="log-weights-title">
        <h2 id="log-weights-title">Recent weigh-ins</h2>
        <ul class="entry-list">
          {[...shown].reverse().slice(0, 14).map((w) => (
            <li key={w.id} class="entry">
              <span class="entry-name">{w.date}</span>
              <span class="tabular">{w.kg} kg</span>
              <button type="button" class="btn ghost danger-text" aria-label={`Delete weigh-in of ${w.date}`}
                onClick={() => void deleteWeight(w.id).then(() => showToast('Weigh-in deleted.')).catch(() => showToast('Could not delete.'))}>
                Delete
              </button>
            </li>
          ))}
          {shown.length === 0 && <li class="muted">Nothing in this range.</li>}
        </ul>
      </section>
    </div>
  );
}

/** Dots for weigh-ins, dashed 7-day average. Text summary for screen readers. */
function WeightChart({ points, trend, label }: { points: { date: string; kg: number }[]; trend: { date: string; avg7: number }[]; label: string }) {
  if (points.length === 0) return null;
  const w = 320;
  const h = 130;
  const pad = 14;
  const all = [...points.map((p) => p.kg), ...trend.map((t) => t.avg7)];
  const lo = Math.min(...all) - 0.5;
  const hi = Math.max(...all) + 0.5;
  const t0 = Date.parse(`${points[0].date}T00:00:00Z`);
  const t1 = Date.parse(`${points[points.length - 1].date}T00:00:00Z`);
  const span = Math.max(DAY_MS, t1 - t0);
  const x = (d: string) => pad + ((Date.parse(`${d}T00:00:00Z`) - t0) / span) * (w - pad * 2);
  const y = (kg: number) => pad + (1 - (kg - lo) / (hi - lo)) * (h - pad * 2);
  const summary = points.map((p) => `${p.date}: ${p.kg} kg`).join('; ');
  const line = trend.map((t) => `${x(t.date).toFixed(1)},${y(t.avg7).toFixed(1)}`).join(' ');
  return (
    <figure class="chart">
      <svg viewBox={`0 0 ${w} ${h}`} class="chart-svg" role="img" aria-label={`${label}. ${summary}`}>
        {trend.length > 1 && <polyline points={line} fill="none" stroke="var(--muted)" stroke-width="1.5" stroke-dasharray="4 3" />}
        {points.map((p) => (
          <circle key={p.date} cx={x(p.date)} cy={y(p.kg)} r="3.5" fill="var(--accent)" />
        ))}
      </svg>
      <figcaption class="muted small">Dots: weigh-ins. Dashed: 7-day average.</figcaption>
    </figure>
  );
}
