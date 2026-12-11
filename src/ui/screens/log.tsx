// Log tab: Food, Weight, Workouts. Tab and day live in the hash (#/log?tab=food&date=YYYY-MM-DD).
import { db } from '../../db/schema';
import { addDays } from '../../domain/daybound';
import { detectTimezone } from '../../db/repo';
import { dayOf } from '../../domain/planner';
import { go, type LogTab } from '../../router';
import { useLiveQuery } from '../hooks/useLiveQuery';
import { useNow } from '../hooks/useNow';
import { FoodTab } from '../log/food-tab';
import { WeightTab } from '../log/weight-tab';
import { WorkoutTab } from '../log/workout-tab';
import { longDay } from '../format';

const TABS: { id: LogTab; label: string }[] = [
  { id: 'food', label: 'Food' },
  { id: 'weight', label: 'Weight' },
  { id: 'workouts', label: 'Workouts' },
];

export function LogScreen({ tab, date }: { tab: LogTab; date: string | null }) {
  const settings = useLiveQuery(() => db.settings.get('singleton'), []);
  const now = useNow();
  const tz = settings?.timezone ?? detectTimezone();
  const today = dayOf(now, tz);
  const day = date ?? today;
  const goTo = (t: LogTab, d: string) => go(`#/log?tab=${t}&date=${d}`);

  return (
    <section class="screen log" aria-labelledby="log-title">
      <header class="page-head">
        <h1 id="log-title">Log</h1>
      </header>

      <div class="plan-bar">
        <div class="seg" role="group" aria-label="Log section">
          {TABS.map((t) => (
            <button key={t.id} type="button" aria-pressed={tab === t.id} onClick={() => goTo(t.id, day)}>{t.label}</button>
          ))}
        </div>
      </div>

      <div class="plan-nav day-nav">
        <button type="button" class="round-btn" aria-label="Previous day" onClick={() => goTo(tab, addDays(day, -1))}>
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true" focusable="false"><path d="M15 5l-7 7 7 7" /></svg>
        </button>
        <div class="day-label">
          <strong>{day === today ? 'Today' : longDay(day)}</strong>
          {day === today && <span>{longDay(day)}</span>}
        </div>
        <button type="button" class="round-btn" aria-label="Next day" disabled={day >= today} onClick={() => goTo(tab, addDays(day, 1))}>
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true" focusable="false"><path d="M9 5l7 7-7 7" /></svg>
        </button>
        {day !== today && <a class="btn ghost" href={`#/log?tab=${tab}`}>Today</a>}
      </div>

      {tab === 'food' && <FoodTab date={day} />}
      {tab === 'weight' && <WeightTab date={day} today={today} />}
      {tab === 'workouts' && <WorkoutTab date={day} />}
    </section>
  );
}
