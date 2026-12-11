// Plan tab: day, week and month views over planner events. View and date live in the hash (#/plan?view=week&date=2026-12-10).
import { useMemo } from 'preact/hooks';
import { detectTimezone } from '../../db/repo';
import { db, type PlannerEvent } from '../../db/schema';
import { addDays, addMonthsStart, monthStartOf, weekStartOf, type WeekStart } from '../../domain/daybound';
import { dayOf, dayWindow, expandRange } from '../../domain/planner';
import { go, type PlanView } from '../../router';
import { Icon } from '../components/Icon';
import { useLiveQuery } from '../hooks/useLiveQuery';
import { useNow } from '../hooks/useNow';
import { MonthGrid } from '../planner/month-grid';
import { TimeGrid } from '../planner/time-grid';
import { clockOf, hourOf, monthYear, shortDay } from '../planner/time';

const VIEWS: { id: PlanView; label: string }[] = [
  { id: 'day', label: 'Day' },
  { id: 'week', label: 'Week' },
  { id: 'month', label: 'Month' },
];

export function PlanScreen({ view, date }: { view: PlanView; date: string | null }) {
  const settings = useLiveQuery(() => db.settings.get('singleton'), []);
  const events = useLiveQuery(() => db.planner_events.toArray(), []);
  const now = useNow();
  const tz = settings?.timezone ?? detectTimezone();
  const weekStart: WeekStart = settings?.week_start ?? 'sat';
  const todayKey = dayOf(now, tz);
  const anchor = date ?? todayKey;

  const layout = useMemo(() => {
    if (view === 'month') {
      const monthStart = monthStartOf(anchor);
      const first = weekStartOf(monthStart, weekStart);
      const cells = Array.from({ length: 42 }, (_, i) => addDays(first, i));
      return { days: cells, cells, monthStart, from: dayWindow(cells[0], tz)[0], to: dayWindow(cells[41], tz)[1] };
    }
    const days = view === 'week'
      ? Array.from({ length: 7 }, (_, i) => addDays(weekStartOf(anchor, weekStart), i))
      : [anchor];
    return { days, cells: days, monthStart: anchor, from: dayWindow(days[0], tz)[0], to: dayWindow(days[days.length - 1], tz)[1] };
  }, [view, anchor, weekStart, tz]);

  const live = (events ?? []).filter((e: PlannerEvent) => !e.deleted_at);
  const eventsById = useMemo(() => new Map(live.map((e) => [e.id, e])), [events]);
  const occurrences = useMemo(() => expandRange(live, layout.from, layout.to), [events, layout.from, layout.to]);

  const step = (dir: -1 | 1) => {
    const next = view === 'month' ? addMonthsStart(anchor, dir) : addDays(anchor, dir * (view === 'week' ? 7 : 1));
    go(`#/plan?view=${view}&date=${next}`);
  };
  const setView = (v: PlanView) => go(`#/plan?view=${v}&date=${anchor}`);
  const label = view === 'month'
    ? monthYear(anchor)
    : view === 'week'
      ? `Week of ${shortDay(layout.days[0])}`
      : `${anchor === todayKey ? 'Today, ' : ''}${shortDay(anchor)}`;
  const defaultHour = anchor === todayKey ? Math.min(23, hourOf(now, tz) + 1) : 9;
  const newHref = `#/event/new?date=${anchor}&hour=${defaultHour}`;

  return (
    <section class="screen plan" aria-labelledby="plan-title">
      <header class="page-head">
        <h1 id="plan-title">Plan</h1>
        <a class="btn primary" href={newHref}>
          <Icon name="plus" size={20} /> Add event
        </a>
      </header>

      <div class="plan-bar">
        <div class="seg" role="group" aria-label="View">
          {VIEWS.map((v) => (
            <button key={v.id} type="button" aria-pressed={view === v.id} onClick={() => setView(v.id)}>
              {v.label}
            </button>
          ))}
        </div>
        <div class="plan-nav">
          <button type="button" class="round-btn" aria-label={view === 'month' ? 'Previous month' : view === 'week' ? 'Previous week' : 'Previous day'} onClick={() => step(-1)}>
            <Icon name="back" />
          </button>
          <strong class="plan-label" aria-live="polite">{label}</strong>
          <button type="button" class="round-btn" aria-label={view === 'month' ? 'Next month' : view === 'week' ? 'Next week' : 'Next day'} onClick={() => step(1)}>
            <Icon name="next" />
          </button>
          <a class="btn ghost" href={`#/plan?view=${view}`}>Today</a>
        </div>
      </div>

      {events === undefined || settings === undefined ? (
        <p class="empty muted">Loading...</p>
      ) : view === 'month' ? (
        <MonthGrid
          cells={layout.cells}
          monthStart={layout.monthStart}
          occurrences={occurrences}
          eventsById={eventsById}
          tz={tz}
          todayKey={todayKey}
        />
      ) : (
        <div class={`plan-body${view === 'day' ? ' day' : ''}`}>
          <TimeGrid
            days={layout.days}
            occurrences={occurrences}
            eventsById={eventsById}
            tz={tz}
            todayKey={todayKey}
            nowMs={now}
            compact={view === 'week'}
            onSlot={(day, hour) => go(`#/event/new?date=${day}&hour=${hour}`)}
          />
          {view === 'day' && (
            <aside class="plan-side card" aria-labelledby="plan-side-title">
              <h2 id="plan-side-title">Day list</h2>
              {occurrences.length === 0 ? (
                <p class="muted">Nothing planned this day.</p>
              ) : (
                <ol class="plan-side-list">
                  {[...occurrences].sort((a, b) => a.startMs - b.startMs).map((o) => {
                    const ev = eventsById.get(o.eventId);
                    if (!ev) return null;
                    return (
                      <li key={o.key}>
                        <a class="next-item" href={`#/event/${ev.id}`} style={{ '--ev': ev.color }}>
                          <span class="next-time">{ev.all_day ? 'All day' : clockOf(o.startMs, tz)}</span>
                          <span class="next-title">{ev.title}</span>
                        </a>
                      </li>
                    );
                  })}
                </ol>
              )}
            </aside>
          )}
        </div>
      )}

      {events !== undefined && live.length === 0 && (
        <div class="empty">
          <p>No events yet.</p>
          <a class="btn primary" href={newHref}>Add event</a>
        </div>
      )}
    </section>
  );
}
