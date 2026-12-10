import { useMemo, useState } from 'preact/hooks';
import { reorderHabits, setCheck, setCount, setNote } from '../../db/repo';
import { db, type CheckIn, type Habit } from '../../db/schema';
import { addDays } from '../../domain/daybound';
import { isDue } from '../../domain/schedule';
import { computeStreaks, isDoneCheckIn } from '../../domain/streaks';
import { dayLabel, longDay } from '../format';
import { HabitRow, type DragHandlers } from '../components/HabitRow';
import { Icon } from '../components/Icon';
import { showToast } from '../components/Toast';
import { ensurePersistent, safely } from '../storage';
import { useLiveQuery } from '../hooks/useLiveQuery';
import { useLogicalToday } from '../hooks/useEnv';

const BACKUP_DAYS = 14;

export function TodayScreen({ desktop }: { desktop: boolean }) {
  const settings = useLiveQuery(() => db.settings.get('singleton'), []);
  const habits = useLiveQuery(() => db.habits.toArray(), []);
  const checks = useLiveQuery(() => db.check_ins.toArray(), []);
  const today = useLogicalToday(settings?.day_start_hour ?? 0);
  const [picked, setPicked] = useState<string | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);

  const day = picked && picked <= today ? picked : today;
  const active = useMemo(
    () => (habits ?? []).filter((h) => !h.deleted_at && !h.archived_at).sort((a, b) => a.position - b.position),
    [habits],
  );
  const byHabit = useMemo(() => {
    const m = new Map<string, Map<string, CheckIn>>();
    for (const c of checks ?? []) {
      let inner = m.get(c.habit_id);
      if (!inner) m.set(c.habit_id, (inner = new Map()));
      inner.set(c.date, c);
    }
    return m;
  }, [checks]);
  const due = active.filter((h) => isDue(h, day));
  const doneCount = due.filter((h) => isDoneCheckIn(h, byHabit.get(h.id)?.get(day))).length;
  const lastExport = settings?.backup_reminder_last_export ?? null;
  const backupDue = !!active.length && (!lastExport || Date.now() - Date.parse(lastExport) > BACKUP_DAYS * 86_400_000);

  const streakOf = (h: Habit) => computeStreaks(h, byHabit.get(h.id) ?? new Map(), today, today).current;

  const toggle = async (h: Habit, done: boolean) => {
    if (done) {
      if (await safely(() => setCheck(h.id, day, true))) ensurePersistent();
      return;
    }
    const ok = await safely(() => setCheck(h.id, day, false));
    if (ok) {
      showToast(`Unchecked ${h.name}`, { label: 'Undo', run: () => safely(() => setCheck(h.id, day, true)) });
    }
  };

  const moveBy = (h: Habit, dir: -1 | 1) => {
    const idx = due.findIndex((x) => x.id === h.id);
    const other = due[idx + dir];
    if (!other) return;
    const ids = active.map((x) => x.id);
    const a = ids.indexOf(h.id);
    const b = ids.indexOf(other.id);
    [ids[a], ids[b]] = [ids[b], ids[a]];
    void safely(() => reorderHabits(ids));
  };

  const moveBefore = (fromId: string, toId: string) => {
    const ids = active.map((x) => x.id).filter((x) => x !== fromId);
    ids.splice(ids.indexOf(toId), 0, fromId);
    void safely(() => reorderHabits(ids));
  };

  const dragFor = (h: Habit): DragHandlers | undefined =>
    desktop
      ? {
          onDragStart: (e) => {
            setDragId(h.id);
            e.dataTransfer?.setData('text/plain', h.id);
          },
          onDragOver: (e) => e.preventDefault(),
          onDrop: (e) => {
            e.preventDefault();
            if (dragId && dragId !== h.id) moveBefore(dragId, h.id);
            setDragId(null);
          },
          onDragEnd: () => setDragId(null),
        }
      : undefined;

  return (
    <section class="screen" aria-labelledby="today-title">
      <header class="page-head">
        <h1 id="today-title">Today</h1>
        <a class="btn primary" href="#/habit/new">
          <Icon name="plus" size={20} /> New habit
        </a>
      </header>

      {backupDue && (
        <div class="banner" role="note">
          <span>{lastExport ? 'No backup in 14 days.' : 'You have never exported a backup.'}</span>{' '}
          <a href="#/settings">Export in Settings</a>
        </div>
      )}

      <div class="day-switch">
        <button type="button" class="round-btn" aria-label="Previous day" onClick={() => setPicked(addDays(day, -1))}>
          <Icon name="back" />
        </button>
        <div class="day-label">
          <strong>{dayLabel(day, today)}</strong>
          <span>{longDay(day)}</span>
        </div>
        <button type="button" class="round-btn" aria-label="Next day" disabled={day >= today} onClick={() => setPicked(addDays(day, 1))}>
          <Icon name="next" />
        </button>
      </div>
      {day !== today && (
        <div class="center">
          <button type="button" class="btn ghost" onClick={() => setPicked(null)}>Back to today</button>
        </div>
      )}

      {due.length > 0 && (
        <div class="progress" role="progressbar" aria-label="Habits done" aria-valuemin={0} aria-valuemax={due.length} aria-valuenow={doneCount}>
          <span class="progress-text">{doneCount} of {due.length} done</span>
          <span class="bar"><span style={{ width: `${(doneCount / due.length) * 100}%` }} /></span>
        </div>
      )}

      {active.length === 0 && (
        <div class="empty">
          <p>No habits yet.</p>
          <a class="btn primary" href="#/habit/new">Add your first habit</a>
        </div>
      )}
      {active.length > 0 && due.length === 0 && <p class="empty muted">Nothing due on this day.</p>}

      <ul class="habit-list">
        {due.map((h) => (
          <HabitRow
            key={h.id}
            habit={h}
            checkin={byHabit.get(h.id)?.get(day)}
            streak={streakOf(h)}
            canUp={due.indexOf(h) > 0}
            canDown={due.indexOf(h) < due.length - 1}
            onCheck={(done) => void toggle(h, done)}
            onCount={(v) => void safely(() => setCount(h.id, day, v)).then((ok) => ok && ensurePersistent())}
            onNote={(n) => void safely(() => setNote(h.id, day, n))}
            onMove={(dir) => moveBy(h, dir)}
            drag={dragFor(h)}
            dragging={dragId === h.id}
          />
        ))}
      </ul>
    </section>
  );
}
