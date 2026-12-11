// One running timer at a time, stored in localStorage so a reload or closed app resumes it.
// Elapsed time always comes from the stored start timestamp (domain/timer.ts).
import { useEffect, useState } from 'preact/hooks';
import { elapsedSeconds, parseRunningTimer, type RunningTimer } from '../../domain/timer';

const KEY = 'habits.running-timer.v1';

function read(): RunningTimer | null {
  try {
    return parseRunningTimer(localStorage.getItem(KEY));
  } catch {
    return null;
  }
}

function write(t: RunningTimer | null): void {
  try {
    if (t) localStorage.setItem(KEY, JSON.stringify(t));
    else localStorage.removeItem(KEY);
  } catch {
    // Storage blocked: the timer still runs until the page reloads.
  }
}

export interface RunningTimerApi {
  running: RunningTimer | null;
  now: number;
  /** False when another timer is already running. */
  start(habitId: string, date: string): boolean;
  /** Clears the timer and returns the elapsed whole seconds (null if none was running). */
  stop(): { habitId: string; date: string; seconds: number } | null;
}

export function useRunningTimer(): RunningTimerApi {
  const [running, setRunning] = useState<RunningTimer | null>(read);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!running) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [running]);

  return {
    running,
    now,
    start(habitId, date) {
      if (read()) return false;
      const t: RunningTimer = { habitId, date, startedAt: Date.now() };
      write(t);
      setRunning(t);
      return true;
    },
    stop() {
      const cur = read();
      write(null);
      setRunning(null);
      if (!cur) return null;
      return { habitId: cur.habitId, date: cur.date, seconds: elapsedSeconds(cur.startedAt, Date.now()) };
    },
  };
}
