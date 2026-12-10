import { useEffect, useState } from 'preact/hooks';
import { logicalDay } from '../../domain/daybound';

export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const mql = window.matchMedia(query);
    const onChange = () => setMatches(mql.matches);
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  }, [query]);
  return matches;
}

/** Logical today; refreshes every 30 s and when the tab becomes visible (midnight rollover). */
export function useLogicalToday(dayStartHour: number): string {
  const [today, setToday] = useState(() => logicalDay(new Date(), dayStartHour));
  useEffect(() => {
    const tick = () => setToday(logicalDay(new Date(), dayStartHour));
    tick();
    const id = window.setInterval(tick, 30_000);
    document.addEventListener('visibilitychange', tick);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [dayStartHour]);
  return today;
}

interface InstallEvent extends Event {
  prompt(): Promise<void>;
}

let deferred: InstallEvent | null = null;
const installListeners = new Set<() => void>();
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferred = e as InstallEvent;
    installListeners.forEach((f) => f());
  });
  window.addEventListener('appinstalled', () => {
    deferred = null;
    installListeners.forEach((f) => f());
  });
}

/** Chrome/Edge install prompt. Null when the browser offers none (use its menu instead). */
export function useInstallPrompt(): { canInstall: boolean; install: () => Promise<void> } {
  const [, bump] = useState(0);
  useEffect(() => {
    const f = () => bump((n) => n + 1);
    installListeners.add(f);
    return () => {
      installListeners.delete(f);
    };
  }, []);
  return {
    canInstall: deferred !== null,
    install: async () => {
      if (!deferred) return;
      await deferred.prompt();
      deferred = null;
      installListeners.forEach((f) => f());
    },
  };
}
