import { useEffect, useState } from 'preact/hooks';
import type { CheckIn, Habit } from '../../db/schema';
import type { StatusWrite } from '../../db/repo';
import { elapsedSeconds, formatTimer, type RunningTimer } from '../../domain/timer';
import { isDoneCheckIn } from '../../domain/streaks';
import { plural } from '../format';
import { Icon, type IconName } from './Icon';

export interface DragHandlers {
  onDragStart: (e: DragEvent) => void;
  onDragOver: (e: DragEvent) => void;
  onDrop: (e: DragEvent) => void;
  onDragEnd: () => void;
}

/** Timer state shared by all rows on Today (one running timer at a time). */
export interface TimerControls {
  running: RunningTimer | null;
  now: number;
  onStart: () => void;
  onStop: () => void;
}

interface Props {
  habit: Habit;
  checkin: CheckIn | undefined;
  streak: number;
  canUp: boolean;
  canDown: boolean;
  /** Freezes left this month (setting minus used). */
  freezeLeft: number;
  onCheck: (done: boolean) => void;
  onCount: (value: number) => void;
  onStatus: (status: StatusWrite | null) => void;
  onNote: (note: string | null) => void;
  onMove: (dir: -1 | 1) => void;
  timer?: TimerControls;
  drag?: DragHandlers;
  dragging?: boolean;
  /** Name of the habit this one is stacked after (habit science). */
  after?: string | null;
}

export function HabitRow(p: Props) {
  const { habit: h, checkin } = p;
  const status = checkin && !checkin.deleted_at ? checkin.status : null;
  const done = isDoneCheckIn(h, checkin);
  const isQuit = h.kind === 'quit';
  const isTimer = h.type === 'timer';
  const value = checkin && !checkin.deleted_at ? (checkin.value ?? 0) : 0;
  const [noteOpen, setNoteOpen] = useState(false);
  const [draft, setDraft] = useState(checkin?.note ?? '');
  const [countText, setCountText] = useState(String(value));

  useEffect(() => setCountText(String(value)), [value]);
  useEffect(() => setDraft(checkin?.note ?? ''), [checkin?.note]);

  const commitCount = (n: number) => {
    const clean = Number.isInteger(n) && n >= 0 ? n : value;
    setCountText(String(clean));
    if (clean !== value) p.onCount(clean);
  };

  const running = p.timer?.running && p.timer.running.habitId === h.id ? p.timer.running : null;
  const elsewhere = !!p.timer?.running && !running;
  const liveSeconds = running && p.timer ? elapsedSeconds(running.startedAt, p.timer.now) : 0;
  const totalSeconds = value + liveSeconds;

  const meta: string[] = [];
  if (isQuit) meta.push(status === 'slip' ? 'Slipped today' : 'Clean today');
  if (status === 'skip') meta.push('Skipped');
  if (status === 'freeze') meta.push('Frozen');
  meta.push(p.streak > 0 ? `${isQuit ? 'Clean streak' : 'Streak'} ${plural(p.streak, 'day')}` : 'No streak yet');
  if (h.type === 'count') meta.push(`${value} / ${h.target}${h.unit ? ` ${h.unit}` : ''}`);
  if (isTimer) meta.push(h.target ? `${formatTimer(totalSeconds)} / ${formatTimer(h.target)}` : formatTimer(totalSeconds));

  const slipped = status === 'slip';

  return (
    <li
      class={`habit-row${done ? ' is-done' : ''}${p.dragging ? ' is-dragging' : ''}`}
      style={{ '--habit': h.color }}
      draggable={!!p.drag}
      onDragStart={p.drag?.onDragStart}
      onDragOver={p.drag?.onDragOver}
      onDrop={p.drag?.onDrop}
      onDragEnd={p.drag?.onDragEnd}
    >
      <div class="habit-main">
        <span class="habit-badge" aria-hidden="true">
          <Icon name={h.icon as IconName} />
        </span>
        <div class="habit-text">
          <a class="habit-name" href={`#/habit/${encodeURIComponent(h.id)}`}>
            {h.name}
          </a>
          <div class="habit-meta">{meta.join(' · ')}</div>
          {p.after && <div class="habit-stack">After: {p.after}</div>}
        </div>

        {isQuit ? (
          <button
            type="button"
            class="btn slip-btn"
            aria-pressed={slipped}
            onClick={() => p.onStatus(slipped ? null : 'slip')}
          >
            {slipped ? 'Undo slip' : 'Log slip'}
          </button>
        ) : h.type === 'check' ? (
          <button
            type="button"
            class="check-btn"
            aria-pressed={done}
            aria-label={h.name}
            onClick={() => p.onCheck(!done)}
          >
            {done && <Icon name="check" size={28} />}
          </button>
        ) : isTimer ? (
          p.timer && (
            <button
              type="button"
              class={`btn ${running ? 'danger' : ''}`}
              aria-label={running ? `Stop timer for ${h.name}` : `Start timer for ${h.name}`}
              disabled={elsewhere}
              title={elsewhere ? 'Stop the running timer first' : undefined}
              onClick={() => (running ? p.timer?.onStop() : p.timer?.onStart())}
            >
              {running ? 'Stop' : 'Start'}
            </button>
          )
        ) : (
          <div class="count-ctl" role="group" aria-label={`Count for ${h.name}`}>
            <button type="button" class="round-btn" aria-label={`Decrease ${h.name}`} disabled={value <= 0} onClick={() => commitCount(value - 1)}>
              <Icon name="minus" />
            </button>
            <input
              class="count-input"
              type="number"
              inputMode="numeric"
              min={0}
              step={1}
              aria-label={`Value for ${h.name}`}
              value={countText}
              onInput={(e) => setCountText((e.target as HTMLInputElement).value)}
              onBlur={() => commitCount(Number(countText))}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitCount(Number(countText));
              }}
            />
            <button type="button" class="round-btn" aria-label={`Increase ${h.name}`} onClick={() => commitCount(value + 1)}>
              <Icon name="plus" />
            </button>
          </div>
        )}
      </div>

      {checkin?.note && !noteOpen && <p class="habit-note">{checkin.note}</p>}

      <div class="habit-tools">
        <button type="button" class="tool-btn" aria-expanded={noteOpen} onClick={() => setNoteOpen((o) => !o)}>
          <Icon name="note" size={18} />
          <span>{checkin?.note ? 'Edit note' : 'Add note'}</span>
        </button>
        {!isQuit && (
          <>
            <button
              type="button"
              class="tool-btn"
              aria-pressed={status === 'skip'}
              onClick={() => p.onStatus(status === 'skip' ? null : 'skip')}
            >
              <span>{status === 'skip' ? 'Unskip' : 'Skip'}</span>
            </button>
            <button
              type="button"
              class="tool-btn"
              aria-pressed={status === 'freeze'}
              disabled={status !== 'freeze' && p.freezeLeft <= 0}
              onClick={() => p.onStatus(status === 'freeze' ? null : 'freeze')}
              aria-label={status === 'freeze' ? `Unfreeze ${h.name}` : `Freeze (${p.freezeLeft}) ${h.name}, ${p.freezeLeft} left this month`}
              title={`${p.freezeLeft} freezes left this month`}
            >
              <span>{status === 'freeze' ? 'Unfreeze' : `Freeze (${p.freezeLeft})`}</span>
            </button>
          </>
        )}
        <span class="spacer" />
        <button type="button" class="round-btn small" aria-label={`Move ${h.name} up`} disabled={!p.canUp} onClick={() => p.onMove(-1)}>
          <Icon name="up" />
        </button>
        <button type="button" class="round-btn small" aria-label={`Move ${h.name} down`} disabled={!p.canDown} onClick={() => p.onMove(1)}>
          <Icon name="down" />
        </button>
      </div>

      {noteOpen && (
        <form
          class="note-form"
          onSubmit={(e) => {
            e.preventDefault();
            p.onNote(draft.trim() || null);
            setNoteOpen(false);
          }}
        >
          <label class="sr-only" for={`note-${h.id}`}>
            Note for {h.name}
          </label>
          <textarea id={`note-${h.id}`} maxLength={280} rows={2} value={draft} onInput={(e) => setDraft((e.target as HTMLTextAreaElement).value)} placeholder="Optional, up to 280 characters" />
          <div class="row-end">
            <button type="button" class="btn ghost" onClick={() => { p.onNote(null); setDraft(''); setNoteOpen(false); }}>
              Remove note
            </button>
            <button type="submit" class="btn">Save note</button>
          </div>
        </form>
      )}
    </li>
  );
}
