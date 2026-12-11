// Month view: 6 x 7 grid, up to 3 colour dots per day, tap a day to open its Day view.
import type { PlannerEvent } from '../../db/schema';
import { dayOf, type Occurrence } from '../../domain/planner';
import { weekdayShort } from './time';

interface MonthProps {
  cells: string[]; // 42 consecutive days, starting on the week start
  monthStart: string; // YYYY-MM-01 of the shown month
  occurrences: Occurrence[];
  eventsById: Map<string, PlannerEvent>;
  tz: string;
  todayKey: string;
}

export function MonthGrid({ cells, monthStart, occurrences, eventsById, tz, todayKey }: MonthProps) {
  const monthPrefix = monthStart.slice(0, 7);
  const byDay = new Map<string, Occurrence[]>();
  for (const o of occurrences) {
    const day = eventsById.get(o.eventId)?.all_day ? o.day : dayOf(o.startMs, tz);
    const list = byDay.get(day) ?? [];
    list.push(o);
    byDay.set(day, list);
  }

  return (
    <div class="mo" aria-label="Month">
      <div class="mo-row mo-head">
        {cells.slice(0, 7).map((d) => (
          <span key={d} class="mo-name">{weekdayShort(d)}</span>
        ))}
      </div>
      {Array.from({ length: 6 }, (_, w) => (
        <div key={w} class="mo-row">
          {cells.slice(w * 7, w * 7 + 7).map((day) => {
            const list = byDay.get(day) ?? [];
            const colors = [...new Set(list.map((o) => eventsById.get(o.eventId)?.color ?? 'var(--accent)'))].slice(0, 3);
            const isToday = day === todayKey;
            const outside = !day.startsWith(monthPrefix);
            const count = list.length;
            return (
              <a
                key={day}
                href={`#/plan?view=day&date=${day}`}
                class={`mo-cell${outside ? ' is-outside' : ''}${isToday ? ' is-today' : ''}`}
                aria-current={isToday ? 'date' : undefined}
                aria-label={`${Number(day.slice(8, 10))} ${weekdayShort(day)}${count ? `, ${count} ${count === 1 ? 'event' : 'events'}` : ''}${isToday ? ', today' : ''}`}
              >
                <span class="mo-num">{Number(day.slice(8, 10))}</span>
                <span class="mo-dots" aria-hidden="true">
                  {colors.map((c) => (
                    <span key={c} class="mo-dot" style={{ background: c }} />
                  ))}
                </span>
              </a>
            );
          })}
        </div>
      ))}
    </div>
  );
}
