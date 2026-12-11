// Hash routing only (GitHub Pages has no SPA fallback).
import { useEffect, useState } from 'preact/hooks';

export type PlanView = 'day' | 'week' | 'month';
export type LogTab = 'food' | 'weight' | 'workouts';

export type Route =
  | { name: 'today' }
  | { name: 'habits' }
  | { name: 'plan'; view: PlanView; date: string | null }
  | { name: 'log'; tab: LogTab; date: string | null }
  | { name: 'notes' }
  | { name: 'note'; id: string }
  | { name: 'stats' }
  | { name: 'settings' }
  | { name: 'detail'; id: string }
  | { name: 'new' }
  | { name: 'edit'; id: string }
  | { name: 'event'; id: string; date: string | null; hour: number | null };

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

export function parseRoute(hash: string): Route {
  const [path = '', query = ''] = hash.replace(/^#\/?/, '').split('?');
  const [a, b, c] = path.split('/').filter(Boolean).map((p) => decodeURIComponent(p));
  const q = new URLSearchParams(query);
  const date = q.get('date');
  const validDate = date && DAY_RE.test(date) ? date : null;
  if (a === 'habits') return { name: 'habits' };
  if (a === 'plan') {
    const view = q.get('view');
    return { name: 'plan', view: view === 'week' || view === 'month' ? view : 'day', date: validDate };
  }
  if (a === 'log') {
    const tab = q.get('tab');
    return { name: 'log', tab: tab === 'weight' || tab === 'workouts' ? tab : 'food', date: validDate };
  }
  if (a === 'notes' && b) return { name: 'note', id: b };
  if (a === 'notes') return { name: 'notes' };
  if (a === 'stats') return { name: 'stats' };
  if (a === 'settings') return { name: 'settings' };
  if (a === 'habit' && b === 'new') return { name: 'new' };
  if (a === 'habit' && b && c === 'edit') return { name: 'edit', id: b };
  if (a === 'habit' && b) return { name: 'detail', id: b };
  if (a === 'event' && b) {
    const hour = Number(q.get('hour'));
    const validHour = q.has('hour') && Number.isInteger(hour) && hour >= 0 && hour <= 23;
    return { name: 'event', id: b, date: validDate, hour: validHour ? hour : null };
  }
  return { name: 'today' };
}

/** Where a back button or closed dialog should go. */
export function parentHash(r: Route): string {
  if (r.name === 'edit') return `#/habit/${encodeURIComponent(r.id)}`;
  if (r.name === 'event') return r.date ? `#/plan?view=day&date=${r.date}` : '#/plan';
  return '#/today';
}

export function go(hash: string): void {
  if (location.hash !== hash) location.hash = hash;
}

export function useRoute(): Route {
  const [route, setRoute] = useState<Route>(() => parseRoute(location.hash));
  useEffect(() => {
    const onChange = () => setRoute(parseRoute(location.hash));
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return route;
}
