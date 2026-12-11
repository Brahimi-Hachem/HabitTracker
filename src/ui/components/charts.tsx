// Lightweight SVG charts for Stats (v1.2). No chart library. Colours come from CSS variables.
import { heatLevel, type DayTally, type TrendPoint, type WeekdayStat } from '../../domain/stats';

const shortDate = (day: string) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });

const DOW_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** Bars for percentages (0-100). Null = nothing due, drawn as a gap. */
export function TrendBars({ points, label, labelOf }: { points: TrendPoint[]; label: string; labelOf: (p: TrendPoint) => string }) {
  const w = 320;
  const h = 130;
  const pad = 22;
  const n = Math.max(points.length, 1);
  const slot = (w - 8) / n;
  const bar = slot * 0.6;
  // At most ~6 axis labels so weekly and monthly text never collides on a 390px phone.
  const step = Math.max(1, Math.ceil(n / 6));
  const known = points.filter((p) => p.pct !== null);
  const avg = known.length ? Math.round(known.reduce((s, p) => s + (p.pct ?? 0), 0) / known.length) : null;
  const summary = points
    .map((p) => `${labelOf(p)}: ${p.pct === null ? 'nothing due' : `${p.pct}%`}`)
    .join('; ');
  return (
    <figure class="chart">
      <svg viewBox={`0 0 ${w} ${h}`} role="img" aria-label={`${label}. ${summary}`} class="chart-svg" preserveAspectRatio="xMidYMid meet">
        <line x1="0" x2={w} y1={h - pad} y2={h - pad} class="chart-axis" />
        {points.map((p, i) => {
          const x = 4 + i * slot + (slot - bar) / 2;
          const barH = p.pct === null ? 0 : ((h - pad - 14) * p.pct) / 100;
          return (
            <g key={p.start}>
              <title>{`${labelOf(p)}: ${p.pct === null ? 'nothing due' : `${p.pct}%`}`}</title>
              <rect x={x} y={h - pad - barH} width={bar} height={barH} rx="2" class="chart-bar" />
              {p.pct === null && <rect x={x} y={h - pad - 2} width={bar} height="2" class="chart-gap" />}
              {i % step === 0 && <text x={x + bar / 2} y={h - 6} text-anchor="middle" class="chart-label">
                {labelOf(p)}
              </text>}
            </g>
          );
        })}
      </svg>
      <figcaption class="muted small">
        {avg === null ? 'No data yet.' : `Average ${avg}% over ${known.length} shown.`}
      </figcaption>
    </figure>
  );
}

/** Year calendar. cols = weeks of 7 cells (null = outside range). */
export function Heatmap({
  cols,
  tallies,
  label,
  summary,
}: {
  cols: (string | null)[][];
  tallies: Map<string, DayTally>;
  label: string;
  summary: string;
}) {
  const cell = 11;
  const gap = 2;
  const left = 0;
  const top = 0;
  const w = left + cols.length * (cell + gap);
  const h = top + 7 * (cell + gap);
  return (
    <figure class="chart heatmap">
      <div class="heatmap-scroll" role="region" tabIndex={0} aria-label={`${label}, scrolls sideways`}>
        <svg viewBox={`0 0 ${w} ${h}`} role="img" aria-label={`${label}. ${summary}`} class="heatmap-svg" width={w} height={h}>
          {cols.map((col, x) =>
            col.map((day, y) => {
              if (!day) return null;
              const t = tallies.get(day);
              const lvl = heatLevel(t);
              const cls = lvl === null ? 'heat-none' : `heat-${lvl}`;
              const tip = t && t.due ? `${shortDate(day)}: ${t.done} of ${t.due} done` : `${shortDate(day)}: nothing due`;
              return (
                <rect key={day} x={left + x * (cell + gap)} y={top + y * (cell + gap)} width={cell} height={cell} rx="2" class={`heat-cell ${cls}`}>
                  <title>{tip}</title>
                </rect>
              );
            }),
          )}
        </svg>
      </div>
      <figcaption class="heat-legend muted small">
        <span>Less</span>
        {[0, 1, 2, 3, 4].map((l) => (
          <span key={l} class={`heat-swatch heat-${l}`} aria-hidden="true" />
        ))}
        <span>More</span>
      </figcaption>
    </figure>
  );
}

/** Completion per weekday, in the order shown by the week start. */
export function WeekdayBars({ rows, order, label }: { rows: WeekdayStat[]; order: number[]; label: string }) {
  const w = 320;
  const h = 110;
  const pad = 20;
  const slot = (w - 8) / 7;
  const bar = slot * 0.6;
  const summary = order.map((d) => `${DOW_NAMES[d]}: ${rows[d].pct === null ? 'nothing due' : `${rows[d].pct}%`}`).join('; ');
  return (
    <figure class="chart">
      <svg viewBox={`0 0 ${w} ${h}`} role="img" aria-label={`${label}. ${summary}`} class="chart-svg">
        <line x1="0" x2={w} y1={h - pad} y2={h - pad} class="chart-axis" />
        {order.map((d, i) => {
          const r = rows[d];
          const x = 4 + i * slot + (slot - bar) / 2;
          const barH = r.pct === null ? 0 : ((h - pad - 14) * r.pct) / 100;
          return (
            <g key={d}>
              <title>{`${DOW_NAMES[d]}: ${r.pct === null ? 'nothing due' : `${r.pct}% (${r.done} of ${r.due})`}`}</title>
              <rect x={x} y={h - pad - barH} width={bar} height={barH} rx="2" class="chart-bar" />
              <text x={x + bar / 2} y={h - 5} text-anchor="middle" class="chart-label">
                {DOW_NAMES[d]}
              </text>
            </g>
          );
        })}
      </svg>
    </figure>
  );
}
