// Habits tab: every active habit in one list. Today keeps the daily checkoff; this is the overview.
import { useMemo } from 'preact/hooks';
import { db, type CheckIn } from '../../db/schema';
import { computeStreaks, type CheckLike } from '../../domain/streaks';
import { milestones } from '../../domain/science';
import { scheduleLabel } from '../format';
import { Icon } from '../components/Icon';
import { useLiveQuery } from '../hooks/useLiveQuery';

export function HabitsScreen() {
  const habits = useLiveQuery(() => db.habits.toArray(), []);
  const checks = useLiveQuery(() => db.check_ins.toArray(), []);
  const settings = useLiveQuery(() => db.settings.get('singleton'), []);
  const today = useMemo(() => {
    const d = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }, []);
  if (habits === undefined) return <p class="empty muted">Loading...</p>;
  const active = habits
    .filter((h) => !h.deleted_at && !h.archived_at)
    .sort((a, b) => a.position - b.position);

  const byHabit = new Map<string, Map<string, CheckLike>>();
  for (const c of (checks ?? []) as CheckIn[]) {
    if (c.deleted_at) continue;
    let m = byHabit.get(c.habit_id);
    if (!m) byHabit.set(c.habit_id, (m = new Map()));
    m.set(c.date, c);
  }

  return (
    <section class="screen" aria-labelledby="habits-title">
      <header class="page-head">
        <h1 id="habits-title">Habits</h1>
        <a class="btn primary" href="#/habit/new">
          <Icon name="plus" size={20} /> New habit
        </a>
      </header>
      {active.length === 0 && (
        <div class="empty">
          <p>No habits yet.</p>
          <a class="btn primary" href="#/habit/new">Add your first habit</a>
        </div>
      )}
      <ul class="habit-index">
        {active.map((h) => {
          const s = computeStreaks(h, byHabit.get(h.id) ?? new Map(), today, today, settings?.week_start ?? 'sat');
          const earned = milestones(s.best, s.current).filter((m) => m.earned);
          return (
            <li key={h.id}>
              <a class="habit-index-link" href={`#/habit/${encodeURIComponent(h.id)}`}>
                <span class="habit-index-name">{h.name}</span>
                <span class="muted">{scheduleLabel(h)}</span>
                {earned.length > 0 && <span class="chip-badge">{earned[earned.length - 1].days}-day milestone</span>}
              </a>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
