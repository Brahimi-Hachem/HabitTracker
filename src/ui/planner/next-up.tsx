// Today tab card: the next planner events of today (ongoing or upcoming), max 3.
import { detectTimezone } from '../../db/repo';
import { db } from '../../db/schema';
import { dayOf, dayWindow, expandRange } from '../../domain/planner';
import { useLiveQuery } from '../hooks/useLiveQuery';
import { useNow } from '../hooks/useNow';
import { clockOf } from './time';

const MAX_ITEMS = 3;

export function NextUp({ tz: tzSetting }: { tz?: string | null }) {
  const events = useLiveQuery(() => db.planner_events.toArray(), []);
  const now = useNow();
  if (events === undefined) return null;
  const tz = tzSetting ?? detectTimezone();
  const today = dayOf(now, tz);
  const [from, to] = dayWindow(today, tz);
  const items = expandRange(events, from, to)
    .filter((o) => o.endMs > now)
    .slice(0, MAX_ITEMS);
  const byId = new Map(events.map((e) => [e.id, e]));

  return (
    <section class="card next-up" aria-labelledby="next-up-title">
      <h2 id="next-up-title">Next up</h2>
      {items.length === 0 ? (
        <p class="muted">Nothing else planned today. <a href="#/plan?view=day">Open Plan</a></p>
      ) : (
        <ol class="next-list">
          {items.map((o) => {
            const ev = byId.get(o.eventId);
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
    </section>
  );
}
