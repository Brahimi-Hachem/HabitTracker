// Day and week time grid (06:00-24:00). Pure layout comes from domain/planner.ts; this file only draws.
import { useEffect, useRef } from 'preact/hooks';
import type { PlannerEvent } from '../../db/schema';
import { dayWindow, gridSpan, GRID_END_MIN, GRID_START_MIN, layoutOverlaps, type Occurrence, type Slot } from '../../domain/planner';
import { clockOf, minuteOfDay, shortDay, weekdayShort } from './time';

const ROW = 56; // px per hour
const HOURS = Array.from({ length: (GRID_END_MIN - GRID_START_MIN) / 60 }, (_, i) => GRID_START_MIN / 60 + i); // 6..23
const TOTAL = HOURS.length * ROW;
const MIN_BLOCK = 28;
const pad = (n: number) => String(n).padStart(2, '0');
const topOf = (min: number) => ((min - GRID_START_MIN) / 60) * ROW;

interface GridProps {
  days: string[];
  occurrences: Occurrence[];
  eventsById: Map<string, PlannerEvent>;
  tz: string;
  todayKey: string;
  nowMs: number;
  onSlot: (day: string, hour: number) => void;
  /** Week view: hide slot buttons from the tab order (keyboard users use the + Event button). */
  compact: boolean;
}

export function TimeGrid({ days, occurrences, eventsById, tz, todayKey, nowMs, onSlot, compact }: GridProps) {
  const scroller = useRef<HTMLDivElement>(null);

  // Open on "now minus 1h" when today is shown, else on 08:00.
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const anchorMin = days.includes(todayKey) ? minuteOfDay(nowMs, tz) - 60 : 8 * 60;
    el.scrollTop = Math.max(0, topOf(Math.max(GRID_START_MIN, anchorMin)));
    // Only on mount: scrolling must not jump back every minute.
  }, []);

  const dayCols = days.map((day) => {
    const [from, to] = dayWindow(day, tz);
    const inDay = occurrences.filter((o) => o.startMs < to && o.endMs > from);
    const timed = inDay.filter((o) => !eventsById.get(o.eventId)?.all_day);
    const allDay = inDay.filter((o) => eventsById.get(o.eventId)?.all_day);
    const slots: (Slot & { occ: Occurrence })[] = [];
    for (const o of timed) {
      const span = gridSpan(o.startMs, o.endMs, from);
      if (span) slots.push({ id: o.key, start: span.start, end: span.end, occ: o });
    }
    const lanes = layoutOverlaps(slots);
    return { day, allDay, slots, lanes };
  });

  const nowMin = minuteOfDay(nowMs, tz);
  const nowVisible = nowMin >= GRID_START_MIN && nowMin < GRID_END_MIN;
  const headLabel = (day: string) => (days.length === 1 ? shortDay(day) : weekdayShort(day));

  return (
    <div class={`tg${days.length > 1 ? ' tg-week' : ''}`} role="region" aria-label={days.length > 1 ? 'Week' : 'Day'}>
      <div class="tg-head">
        <span class="tg-gutter-head" aria-hidden="true" />
        {days.map((day) => (
          <a key={day} class={`tg-dayhead${day === todayKey ? ' is-today' : ''}`} href={`#/plan?view=day&date=${day}`} aria-label={`${shortDay(day)}${day === todayKey ? ', today' : ''}, open day`}>
            <span>{headLabel(day)}</span>
            <strong>{Number(day.slice(8, 10))}</strong>
          </a>
        ))}
      </div>

      {dayCols.some((c) => c.allDay.length > 0) && (
        <div class="tg-allday">
          <span class="tg-gutter-head">All day</span>
          {dayCols.map((c) => (
            <div key={c.day} class="tg-allday-col">
              {c.allDay.map((o) => (
                <a key={o.key} class="chip-ev" href={`#/event/${o.eventId}`} style={{ '--ev': eventsById.get(o.eventId)?.color ?? 'var(--accent)' }}>
                  {eventsById.get(o.eventId)?.title ?? 'Event'}
                </a>
              ))}
            </div>
          ))}
        </div>
      )}

      <div class="tg-scroll" ref={scroller}>
        <div class="tg-body" style={{ height: `${TOTAL}px` }}>
          <div class="tg-gutter" aria-hidden="true">
            {HOURS.map((h) => (
              <span key={h} class="tg-hour" style={{ top: `${topOf(h * 60)}px` }}>{pad(h)}:00</span>
            ))}
          </div>
          {dayCols.map((c) => (
            <div key={c.day} class={`tg-col${c.day === todayKey ? ' is-today' : ''}`} data-day={c.day}>
              {HOURS.map((h) => (
                <button
                  key={h}
                  type="button"
                  class="tg-slot"
                  tabIndex={compact ? -1 : 0}
                  style={{ top: `${topOf(h * 60)}px`, height: `${ROW}px` }}
                  aria-label={`Add event ${pad(h)}:00, ${shortDay(c.day)}`}
                  onClick={() => onSlot(c.day, h)}
                />
              ))}
              {c.slots.map((s) => {
                const ev = eventsById.get(s.occ.eventId);
                if (!ev) return null;
                const lane = c.lanes.get(s.id) ?? { col: 0, cols: 1 };
                const startMs = s.occ.startMs;
                const endMs = s.occ.endMs;
                const height = Math.max(MIN_BLOCK, ((s.end - s.start) / 60) * ROW);
                return (
                  <a
                    key={s.id}
                    class="ev"
                    href={`#/event/${ev.id}`}
                    style={{
                      top: `${topOf(s.start)}px`,
                      height: `${height}px`,
                      left: `calc(${(lane.col / lane.cols) * 100}% + 2px)`,
                      width: `calc(${100 / lane.cols}% - 4px)`,
                      '--ev': ev.color,
                    }}
                    aria-label={`${ev.title}, ${clockOf(startMs, tz)} to ${clockOf(endMs, tz)}${ev.recurrence !== 'none' ? ', repeats' : ''}`}
                  >
                    {!compact && <span class="ev-time">{clockOf(startMs, tz)}</span>}
                    <span class="ev-title">{ev.title}</span>
                  </a>
                );
              })}
              {nowVisible && c.day === todayKey && (
                <div class="now" style={{ top: `${topOf(nowMin)}px` }} aria-hidden="true">
                  <span class="now-dot" />
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
