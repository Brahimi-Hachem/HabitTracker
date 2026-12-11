import { useMemo, useState } from 'preact/hooks';
import { addTimerSeconds, detectTimezone, reorderHabits, setCheck, setCount, setNote, setStatus, type StatusWrite } from '../../db/repo';
import { db, type CheckIn, type Habit } from '../../db/schema';
import { addDays, type WeekStart } from '../../domain/daybound';
import { freezesRemaining } from '../../domain/freeze';
import { isDue } from '../../domain/schedule';
import { computeStreaks, dayOutcome } from '../../domain/streaks';
import { dayLabel, longDay } from '../format';
import { HabitRow, type DragHandlers } from '../components/HabitRow';
import { NextUp } from '../planner/next-up';
import { WeeklyReview } from '../components/HabitScience';
import { Icon } from '../components/Icon';
import { showToast } from '../components/Toast';
import { ensurePersistent, safely } from '../storage';
import { useLiveQuery } from '../hooks/useLiveQuery';
import { useLogicalToday } from '../hooks/useEnv';
import { useRunningTimer } from '../hooks/useRunningTimer';

const BACKUP_DAYS = 14;

export function TodayScreen({ desktop }: { desktop: boolean }) {
  const settings = useLiveQuery(() => db.settings.get('singleton'), []);
  const habits = useLiveQuery(() => db.habits.toArray(), []);
  const checks = useLiveQuery(() => db.check_ins.toArray(), []);
  const today = useLogicalToday(settings?.day_start_hour ?? 0);
  const weekStart: WeekStart = settings?.week_start ?? 'sat';
  const allowance = settings?.freeze_allowance_per_month ?? 2;
  const timer = useRunningTimer();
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
  // Excused (skip/freeze) days leave the progress count. Quit habits count as done while clean.
  const counted = due.filter((h) => dayOutcome(h, byHabit.get(h.id)?.get(day)) !== 'excused');
  const doneCount = counted.filter((h) => dayOutcome(h, byHabit.get(h.id)?.get(day)) === 'done').length;
  const freezeLeft = freezesRemaining(allowance, checks ?? [], day);
  const lastExport = settings?.backup_reminder_last_export ?? null;
  const backupDue = !!active.length && (!lastExport || Date.now() - Date.parse(lastExport) > BACKUP_DAYS * 86_400_000);

  const streakOf = (h: Habit) => computeStreaks(h, byHabit.get(h.id) ?? new Map(), today, today, weekStart).current;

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

  const setDayStatus = async (h: Habit, s: StatusWrite | null) => {
    const ok = await safely(() => setStatus(h.id, day, s));
    if (ok && s) ensurePersistent();
  };

  const startTimer = (h: Habit) => {
    if (!timer.start(h.id, day)) showToast('Stop the running timer first.');
  };

  const stopTimer = async () => {
    const run = timer.stop();
    if (run) await safely(() => addTimerSeconds(run.habitId, run.date, Math.max(1, run.seconds)));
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

      {counted.length > 0 && (
        <div class="progress" role="progressbar" aria-label="Habits done" aria-valuemin={0} aria-valuemax={counted.length} aria-valuenow={doneCount}>
          <span class="progress-text">{doneCount} of {counted.length} done</span>
          <span class="bar"><span style={{ width: `${(doneCount / counted.length) * 100}%` }} /></span>
        </div>
      )}

      {active.length === 0 && (
        <div class="empty">
          <p>No habits yet.</p>
          <a class="btn primary" href="#/habit/new">Add your first habit</a>
        </div>
      )}
      {day === today && <WeeklyReview today={today} habits={habits ?? []} checks={checks ?? []} tz={settings?.timezone ?? detectTimezone()} />}
      {day === today && !desktop && <NextUp tz={settings?.timezone} />}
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
            freezeLeft={freezeLeft}
            onCheck={(done) => void toggle(h, done)}
            onCount={(v) => void safely(() => setCount(h.id, day, v)).then((ok) => ok && ensurePersistent())}
            onStatus={(s) => void setDayStatus(h, s)}
            onNote={(n) => void safely(() => setNote(h.id, day, n))}
            onMove={(dir) => moveBy(h, dir)}
            timer={
              h.type === 'timer'
                ? { running: timer.running, now: timer.now, onStart: () => startTimer(h), onStop: () => void stopTimer() }
                : undefined
            }
            drag={dragFor(h)}
            dragging={dragId === h.id}
            after={h.stack_after_habit_id ? (habits ?? []).find((x) => x.id === h.stack_after_habit_id && !x.deleted_at)?.name ?? null : null}
          />
        ))}
      </ul>
    </section>
  );
}
