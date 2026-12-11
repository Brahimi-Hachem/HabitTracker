// Timer habits (v1.2): elapsed seconds from a stored start timestamp, so a reload
// or closed app resumes correctly. Pure, no DB, no UI.

export interface RunningTimer {
  habitId: string;
  date: string;
  startedAt: number; // epoch ms
}

export function elapsedSeconds(startedAtMs: number, nowMs: number): number {
  return Math.max(0, Math.floor((nowMs - startedAtMs) / 1000));
}

export function timerReached(target: number | null, seconds: number): boolean {
  return target !== null && seconds >= target;
}

/** 'm:ss' under an hour, 'h:mm:ss' from one hour. */
export function formatTimer(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(sec)}` : `${m}:${pad(sec)}`;
}

/** Parses the stored running timer. Anything malformed returns null (timer is dropped). */
export function parseRunningTimer(raw: string | null): RunningTimer | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<RunningTimer>;
    if (typeof v.habitId !== 'string' || typeof v.date !== 'string' || typeof v.startedAt !== 'number') return null;
    if (!Number.isFinite(v.startedAt)) return null;
    return { habitId: v.habitId, date: v.date, startedAt: v.startedAt };
  } catch {
    return null;
  }
}
