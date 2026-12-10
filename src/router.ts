// Hash routing only (GitHub Pages has no SPA fallback).
import { useEffect, useState } from 'preact/hooks';

export type Route =
  | { name: 'today' }
  | { name: 'stats' }
  | { name: 'settings' }
  | { name: 'detail'; id: string }
  | { name: 'new' }
  | { name: 'edit'; id: string };

export function parseRoute(hash: string): Route {
  const [a, b, c] = hash.replace(/^#\/?/, '').split('/').filter(Boolean).map((p) => decodeURIComponent(p));
  if (a === 'stats') return { name: 'stats' };
  if (a === 'settings') return { name: 'settings' };
  if (a === 'habit' && b === 'new') return { name: 'new' };
  if (a === 'habit' && b && c === 'edit') return { name: 'edit', id: b };
  if (a === 'habit' && b) return { name: 'detail', id: b };
  return { name: 'today' };
}

/** Where a back button or closed dialog should go. */
export function parentHash(r: Route): string {
  if (r.name === 'edit') return `#/habit/${encodeURIComponent(r.id)}`;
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
