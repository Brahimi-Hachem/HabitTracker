import { db } from '../../db/schema';
import type { Route } from '../../router';
import { parentHash } from '../../router';
import { logicalDay } from '../../domain/daybound';
import { HabitForm } from './habit-form';
import { useLiveQuery } from '../hooks/useLiveQuery';

/** Loads what the form needs (edit target, categories, today) then renders it. */
export function HabitFormScreen({ route }: { route: Route }) {
  const settings = useLiveQuery(() => db.settings.get('singleton'), []);
  const categories = useLiveQuery(() => db.categories.toArray(), []);
  const habit = useLiveQuery(async () => (route.name === 'edit' ? ((await db.habits.get(route.id)) ?? null) : undefined), [route.name, route.name === 'edit' ? route.id : '']);
  const today = logicalDay(new Date(), settings?.day_start_hour ?? 0);
  const cats = (categories ?? []).filter((c) => !c.deleted_at).sort((a, b) => a.position - b.position);

  if (settings === undefined || categories === undefined) return <p class="empty muted">Loading...</p>;
  if (route.name === 'edit' && habit === undefined) return <p class="empty muted">Loading...</p>;
  if (route.name === 'edit' && (habit === null || habit?.deleted_at)) {
    return <p class="empty">This habit was not found.</p>;
  }
  const done = parentHash(route);
  return (
    <HabitForm
      key={route.name === 'edit' ? route.id : 'new'}
      habit={route.name === 'edit' ? habit ?? undefined : undefined}
      today={today}
      categories={cats}
      doneHash={done}
    />
  );
}
