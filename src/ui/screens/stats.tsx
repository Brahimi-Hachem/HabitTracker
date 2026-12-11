// Stats (v1.2): trends, year heatmap (overall or per habit), per-habit detail, CSV export.
// Self-contained so it can move behind the header icon later. Reads Dexie only.
import { useMemo, useState } from 'preact/hooks';
import { db, type CheckIn, type Habit } from '../../db/schema';
import { logicalDay, type WeekStart } from '../../domain/daybound';
import {
  completion, dayTallies, lastNDays, monthlyTrend, weekdayBreakdown, weeklyTrend, yearGrid, weekRowOrder,
  type ChecksByHabit, type IdHabit,
} from '../../domain/stats';
import { computeStreaks, type CheckLike } from '../../domain/streaks';
import { plural } from '../format';
import { Icon, type IconName } from '../components/Icon';
import { Heatmap, TrendBars, WeekdayBars } from '../components/charts';
import { useLiveQuery } from '../hooks/useLiveQuery';
import { useLogicalToday } from '../hooks/useEnv';
import { safely } from '../storage';
import { downloadCheckInsCsv } from '../csv-download';

const TREND_WEEKS = 12;
const TREND_MONTHS = 12;

const monthLabel = (day: string) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', year: '2-digit', timeZone: 'UTC' });
const weekLabel = (day: string) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });

export function StatsScreen() {
  const settings = useLiveQuery(() => db.settings.get('singleton'), []);
  const habits = useLiveQuery(() => db.habits.toArray(), []);
  const checks = useLiveQuery(() => db.check_ins.toArray(), []);
  const dayStart = settings?.day_start_hour ?? 0;
  const weekStart: WeekStart = settings?.week_start ?? 'sat';
  const today = useLogicalToday(dayStart);

  const [year, setYear] = useState<number | null>(null);
  const [heatHabit, setHeatHabit] = useState<string>('all');

  const byHabit: ChecksByHabit = useMemo(() => {
    const m = new Map<string, Map<string, CheckIn>>();
    for (const c of checks ?? []) {
      let inner = m.get(c.habit_id);
      if (!inner) m.set(c.habit_id, (inner = new Map()));
      inner.set(c.date, c);
    }
    return m;
  }, [checks]);

  const live = (habits ?? []).filter((h) => !h.deleted_at && !h.archived_at).sort((a, b) => a.position - b.position);
  const archived = (habits ?? [])
    .filter((h) => !h.deleted_at && h.archived_at)
    .sort((a, b) => (b.archived_at ?? '').localeCompare(a.archived_at ?? ''));
  const liveIds = live as unknown as IdHabit[];

  const currentYear = Number(today.slice(0, 4));
  const shownYear = year ?? currentYear;
  const earliestYear = Math.min(currentYear, ...live.map((h) => Number(h.start_date.slice(0, 4))));

  const totals = (days: number) => {
    let done = 0;
    let due = 0;
    for (const h of live) {
      const c = lastNDays(h, byHabit.get(h.id) ?? new Map(), today, days, weekStart);
      done += c.done;
      due += c.due;
    }
    return due ? Math.round((done / due) * 100) : null;
  };

  const heatHabits: IdHabit[] = heatHabit === 'all' ? liveIds : liveIds.filter((h) => h.id === heatHabit);
  const yearEnd = `${shownYear}-12-31` < today ? `${shownYear}-12-31` : today;
  const yearTallies = useMemo(
    () => dayTallies(heatHabits, byHabit, `${shownYear}-01-01`, yearEnd),
    [heatHabits.length, heatHabit, byHabit, shownYear, yearEnd],
  );
  const yearDone = [...yearTallies.values()].reduce((s, t) => s + t.done, 0);
  const yearDue = [...yearTallies.values()].reduce((s, t) => s + t.due, 0);

  if (habits === undefined || checks === undefined) return <p class="empty muted">Loading...</p>;

  const weeks = weeklyTrend(liveIds, byHabit, today, TREND_WEEKS, weekStart);
  const months = monthlyTrend(liveIds, byHabit, today, TREND_MONTHS, weekStart);
  const cols = yearGrid(shownYear, today, weekStart);

  const exportCsv = () => safely(() => downloadCheckInsCsv(today));

  return (
    <section class="screen" aria-labelledby="stats-title">
      <header class="page-head">
        <h1 id="stats-title">Stats</h1>
      </header>

      <dl class="stat-cards">
        <div>
          <dt>Active habits</dt>
          <dd>{live.length}</dd>
        </div>
        <div>
          <dt>7-day completion</dt>
          <dd>{totals(7) === null ? '-' : `${totals(7)}%`}</dd>
        </div>
        <div>
          <dt>30-day completion</dt>
          <dd>{totals(30) === null ? '-' : `${totals(30)}%`}</dd>
        </div>
      </dl>

      <section class="card" aria-labelledby="trend-title">
        <h2 id="trend-title">Trends</h2>
        <h3 class="small-heading">Weekly, last {TREND_WEEKS} weeks</h3>
        {live.length === 0 ? (
          <p class="muted">No active habits.</p>
        ) : (
          <TrendBars points={weeks} label="Weekly completion" labelOf={(p) => weekLabel(p.start)} />
        )}
        <h3 class="small-heading">Monthly, last {TREND_MONTHS} months</h3>
        {live.length > 0 && <TrendBars points={months} label="Monthly completion" labelOf={(p) => monthLabel(p.start)} />}
      </section>

      <section class="card" aria-labelledby="heat-title">
        <h2 id="heat-title">Calendar</h2>
        <div class="stat-controls">
          <button class="btn ghost" type="button" disabled={shownYear <= earliestYear} onClick={() => setYear(shownYear - 1)} aria-label="Previous year">
            <Icon name="back" size={18} />
          </button>
          <span aria-live="polite">{shownYear}</span>
          <button class="btn ghost" type="button" disabled={shownYear >= currentYear} onClick={() => setYear(shownYear + 1)} aria-label="Next year">
            <Icon name="next" size={18} />
          </button>
          <label>
            <span class="muted">Show</span>
            <select value={heatHabit} onChange={(e) => setHeatHabit((e.target as HTMLSelectElement).value)}>
              <option value="all">All habits</option>
              {live.map((h) => (
                <option key={h.id} value={h.id}>{h.name}</option>
              ))}
            </select>
          </label>
        </div>
        {live.length === 0 ? (
          <p class="muted">No active habits to show.</p>
        ) : (
          <>
            <Heatmap
              cols={cols}
              tallies={yearTallies}
              label={`Calendar ${shownYear}`}
              summary={`${yearDone} of ${yearDue} due check-ins done in ${shownYear}`}
            />
            <p class="muted small">{`${yearDone} of ${yearDue} due check-ins done in ${shownYear}.`}</p>
          </>
        )}
      </section>

      <section class="card" aria-labelledby="active-title">
        <h2 id="active-title">Habits</h2>
        {live.length === 0 && <p class="muted">No active habits.</p>}
        <ul class="stat-list">
          {live.map((h) => (
            <StatRow key={h.id} habit={h} checks={byHabit.get(h.id) ?? new Map()} byHabit={byHabit} today={today} asOf={today} weekStart={weekStart} />
          ))}
        </ul>
      </section>

      {archived.length > 0 && (
        <section class="card" aria-labelledby="archived-title">
          <h2 id="archived-title">Archived</h2>
          <ul class="stat-list">
            {archived.map((h) => (
              <StatRow
                key={h.id}
                habit={h}
                checks={byHabit.get(h.id) ?? new Map()}
                byHabit={byHabit}
                today={today}
                asOf={logicalDay(new Date(h.archived_at as string), dayStart)}
                weekStart={weekStart}
              />
            ))}
          </ul>
        </section>
      )}

      <section class="card" aria-labelledby="export-title">
        <h2 id="export-title">Export check-ins</h2>
        <p class="muted">One row per check-in: date, habit, value, status, note. Opens in Excel.</p>
        <button class="btn" type="button" onClick={exportCsv}>Download CSV</button>
      </section>
    </section>
  );
}

function StatRow({
  habit: h,
  checks,
  byHabit,
  today,
  asOf,
  weekStart,
}: {
  habit: Habit;
  checks: ReadonlyMap<string, CheckLike>;
  byHabit: ChecksByHabit;
  today: string;
  asOf: string;
  weekStart: WeekStart;
}) {
  const streak = computeStreaks(h, checks, asOf, today, weekStart);
  const d7 = lastNDays(h, checks, asOf, 7, weekStart).pct;
  const d30 = lastNDays(h, checks, asOf, 30, weekStart).pct;
  const all = completion(h, checks, h.start_date, asOf, weekStart).pct;
  const isArchived = !!h.archived_at;
  const isQuit = h.kind === 'quit';
  const habitForCharts: IdHabit = { ...h };
  const weekdays = weekdayBreakdown(habitForCharts, byHabit, h.start_date, asOf);
  const trend = weeklyTrend([habitForCharts], byHabit, asOf, TREND_WEEKS, weekStart);
  return (
    <li class="stat-row" style={{ '--habit': h.color }}>
      <span class="habit-badge" aria-hidden="true">
        <Icon name={h.icon as IconName} size={20} />
      </span>
      <a class="stat-name" href={`#/habit/${encodeURIComponent(h.id)}`}>
        {h.name}
      </a>
      <dl class="stat-nums">
        <div><dt>{isQuit ? 'Clean now' : 'Current'}</dt><dd>{plural(streak.current, 'day')}</dd></div>
        <div><dt>Best</dt><dd>{plural(streak.best, 'day')}</dd></div>
        {isArchived ? (
          <div><dt>Completion</dt><dd>{all === null ? '-' : `${all}%`}</dd></div>
        ) : (
          <>
            <div><dt>7 days</dt><dd>{d7 === null ? '-' : `${d7}%`}</dd></div>
            <div><dt>30 days</dt><dd>{d30 === null ? '-' : `${d30}%`}</dd></div>
          </>
        )}
      </dl>
      <details class="stat-details">
        <summary>Charts for {h.name}</summary>
        <h3 class="small-heading">By weekday</h3>
        <WeekdayBars rows={weekdays} order={weekRowOrder(weekStart)} label={`${h.name} by weekday`} />
        <h3 class="small-heading">Weekly, last {TREND_WEEKS} weeks</h3>
        <TrendBars points={trend} label={`${h.name} weekly`} labelOf={(p) => weekLabel(p.start)} />
      </details>
    </li>
  );
}
