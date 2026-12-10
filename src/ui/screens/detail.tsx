import { deleteHabit, restoreHabit, setHabitArchived } from '../../db/repo';
import { go } from '../../router';
import { db, type CheckIn, type Habit } from '../../db/schema';
import { addDays, logicalDay } from '../../domain/daybound';
import { dayStatus, lastNDays, type DayStatus } from '../../domain/stats';
import { computeStreaks } from '../../domain/streaks';
import { dayOfMonth, longDay, plural, scheduleLabel } from '../format';
import { Icon, type IconName } from '../components/Icon';
import { showToast } from '../components/Toast';
import { safely } from '../storage';
import { useLiveQuery } from '../hooks/useLiveQuery';
import { useLogicalToday } from '../hooks/useEnv';

const STATUS_LABEL: Record<DayStatus, string> = {
  done: 'Done',
  missed: 'Missed',
  excused: 'Skipped',
  open: 'Open',
  off: 'Not scheduled',
};

export function DetailScreen({ id, desktop }: { id: string; desktop: boolean }) {
  const settings = useLiveQuery(() => db.settings.get('singleton'), []);
  const habit = useLiveQuery(async () => (await db.habits.get(id)) ?? null, [id]);
  const rows = useLiveQuery(() => db.check_ins.filter((c) => c.habit_id === id).toArray(), [id]);
  const dayStart = settings?.day_start_hour ?? 0;
  const today = useLogicalToday(dayStart);

  if (habit === undefined || rows === undefined) return <p class="empty muted">Loading...</p>;
  if (habit === null || habit.deleted_at) {
    return (
      <section class="screen">
        <p class="empty">This habit was not found.</p>
        <a class="btn" href="#/today">Back to Today</a>
      </section>
    );
  }
  return <Detail habit={habit} checks={rows} today={today} dayStart={dayStart} desktop={desktop} />;
}

function Detail({ habit: h, checks, today, dayStart, desktop }: { habit: Habit; checks: CheckIn[]; today: string; dayStart: number; desktop: boolean }) {
  const map = new Map<string, CheckIn>();
  for (const c of checks) map.set(c.date, c);
  // Archived habits stop counting at their archive day.
  const asOf = h.archived_at ? logicalDay(new Date(h.archived_at), dayStart) : today;
  const streak = computeStreaks(h, map, asOf, today);
  const s30 = lastNDays(h, map, asOf, 30);
  const strip: { day: string; status: DayStatus }[] = [];
  for (let d = addDays(today, -29); d <= today; d = addDays(d, 1)) {
    strip.push({ day: d, status: dayStatus(h, map.get(d), d, today) });
  }
  const remove = async () => {
    if (!window.confirm(`Move "${h.name}" to Trash? You can restore it for 30 days.`)) return;
    if (await safely(() => deleteHabit(h.id))) {
      go('#/today');
      showToast('Moved to Trash.', { label: 'Undo', run: () => safely(() => restoreHabit(h.id)) });
    }
  };
  const archive = async (archived: boolean) => {
    const ok = await safely(() => setHabitArchived(h.id, archived));
    if (ok) showToast(archived ? 'Habit archived. It is kept in Stats.' : 'Habit restored.');
  };

  return (
    <section class="screen" aria-labelledby="detail-title">
      {!desktop && (
        <header class="page-head">
          <a class="btn ghost back-btn" href="#/today">
            <Icon name="back" /> <span>Back</span>
          </a>
        </header>
      )}

      <div class="detail-title" style={{ '--habit': h.color }}>
        <span class="habit-badge big" aria-hidden="true">
          <Icon name={h.icon as IconName} size={30} />
        </span>
        <div>
          <h1 id="detail-title">{h.name}</h1>
          <p class="muted">
            {scheduleLabel(h)} · since {longDay(h.start_date)}
            {h.type === 'count' && h.target ? ` · goal ${h.target}${h.unit ? ` ${h.unit}` : ''}` : ''}
          </p>
          {h.archived_at && <p class="tag">Archived</p>}
        </div>
      </div>

      <dl class="stat-cards">
        <div>
          <dt>Current streak</dt>
          <dd>{plural(streak.current, 'day')}</dd>
        </div>
        <div>
          <dt>Best streak</dt>
          <dd>{plural(streak.best, 'day')}</dd>
        </div>
        <div>
          <dt>Last 30 days</dt>
          <dd>{s30.pct === null ? '-' : `${s30.pct}%`}</dd>
        </div>
      </dl>

      <section class="card" aria-labelledby="strip-title">
        <h2 id="strip-title">Last 30 days</h2>
        <ol class="strip" aria-label="Last 30 days">
          {strip.map((s) => (
            <li class={`cell ${s.status}`} aria-label={`${s.day}: ${STATUS_LABEL[s.status]}`} title={`${s.day}: ${STATUS_LABEL[s.status]}`}>
              {dayOfMonth(s.day)}
            </li>
          ))}
        </ol>
        <p class="legend muted">
          <span class="dot done" /> Done <span class="dot missed" /> Missed <span class="dot off" /> Not scheduled
        </p>
      </section>

      {h.notes && (
        <section class="card">
          <h2>Notes</h2>
          <p class="pre-wrap">{h.notes}</p>
        </section>
      )}

      <div class="form-actions wrap">
        <a class="btn" href={`#/habit/${encodeURIComponent(h.id)}/edit`}>
          <Icon name="edit" size={20} /> Edit
        </a>
        {h.archived_at ? (
          <button type="button" class="btn" onClick={() => void archive(false)}>
            <Icon name="restore" size={20} /> Restore
          </button>
        ) : (
          <button type="button" class="btn" onClick={() => void archive(true)}>
            <Icon name="archive" size={20} /> Archive
          </button>
        )}
        <button type="button" class="btn danger" onClick={() => void remove()}>
          <Icon name="trash" size={20} /> Delete
        </button>
      </div>
    </section>
  );
}
