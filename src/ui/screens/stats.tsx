import { useMemo } from 'preact/hooks';
import { db, type CheckIn, type Habit } from '../../db/schema';
import { logicalDay } from '../../domain/daybound';
import { completion, lastNDays } from '../../domain/stats';
import { computeStreaks } from '../../domain/streaks';
import { plural } from '../format';
import { Icon, type IconName } from '../components/Icon';
import { useLiveQuery } from '../hooks/useLiveQuery';
import { useLogicalToday } from '../hooks/useEnv';

export function StatsScreen() {
  const settings = useLiveQuery(() => db.settings.get('singleton'), []);
  const habits = useLiveQuery(() => db.habits.toArray(), []);
  const checks = useLiveQuery(() => db.check_ins.toArray(), []);
  const dayStart = settings?.day_start_hour ?? 0;
  const today = useLogicalToday(dayStart);

  const byHabit = useMemo(() => {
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

  // Totals across active habits: done / due over the range (skip days excluded).
  const totals = (days: number) => {
    let done = 0;
    let due = 0;
    for (const h of live) {
      const c = lastNDays(h, byHabit.get(h.id) ?? new Map(), today, days);
      done += c.done;
      due += c.due;
    }
    return due ? Math.round((done / due) * 100) : null;
  };

  if (habits === undefined) return <p class="empty muted">Loading...</p>;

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

      <section class="card" aria-labelledby="active-title">
        <h2 id="active-title">Habits</h2>
        {live.length === 0 && <p class="muted">No active habits.</p>}
        <ul class="stat-list">
          {live.map((h) => (
            <StatRow key={h.id} habit={h} checks={byHabit.get(h.id) ?? new Map()} today={today} asOf={today} />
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
                today={today}
                asOf={logicalDay(new Date(h.archived_at as string), dayStart)}
              />
            ))}
          </ul>
        </section>
      )}
    </section>
  );
}

function StatRow({ habit: h, checks, today, asOf }: { habit: Habit; checks: Map<string, CheckIn>; today: string; asOf: string }) {
  const streak = computeStreaks(h, checks, asOf, today);
  const d7 = lastNDays(h, checks, asOf, 7).pct;
  const d30 = lastNDays(h, checks, asOf, 30).pct;
  const all = completion(h, checks, h.start_date, asOf).pct;
  const isArchived = !!h.archived_at;
  return (
    <li class="stat-row" style={{ '--habit': h.color }}>
      <span class="habit-badge" aria-hidden="true">
        <Icon name={h.icon as IconName} size={20} />
      </span>
      <a class="stat-name" href={`#/habit/${encodeURIComponent(h.id)}`}>
        {h.name}
      </a>
      <dl class="stat-nums">
        <div><dt>Current</dt><dd>{plural(streak.current, 'day')}</dd></div>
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
    </li>
  );
}
