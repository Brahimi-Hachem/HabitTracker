// Planner maths: IANA wall-clock <-> UTC, recurrence expansion into a time window, overlap columns.
// Pure functions (no Dexie, no DOM) so they can be unit tested.
import type { PlannerEvent, Recurrence } from '../db/schema';
import { addDays } from './daybound';

export const DAY_MS = 86_400_000;
export const HOUR_MS = 3_600_000;
export const GRID_START_MIN = 6 * 60; // day/week grid shows 06:00-24:00
export const GRID_END_MIN = 24 * 60;

/** Sara's palette: accent (default) + 5 module colours. Stored as the light-theme hex. */
export const PLANNER_COLORS = ['#2f7d6d', '#3b6fb5', '#b7791f', '#b4455a', '#6b5bb5', '#56635c'] as const;
export const REMINDER_OPTIONS = [5, 10, 30, 60, 1440] as const;
export const RECURRENCES: readonly Recurrence[] = ['none', 'daily', 'weekly', 'monthly'];

const WEEKDAY: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(tz: string): Intl.DateTimeFormat {
  let f = formatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      weekday: 'short',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
    formatters.set(tz, f);
  }
  return f;
}

export interface Wall {
  y: number;
  m: number; // 1-12
  d: number;
  h: number;
  mi: number;
  s: number;
  wd: number; // 0 = Sunday
}

/** Wall-clock fields of an instant as seen in `tz`. */
export function wallOf(ms: number, tz: string): Wall {
  const p: Record<string, string> = {};
  for (const part of formatterFor(tz).formatToParts(new Date(ms))) p[part.type] = part.value;
  return {
    y: Number(p.year),
    m: Number(p.month),
    d: Number(p.day),
    h: Number(p.hour),
    mi: Number(p.minute),
    s: Number(p.second),
    wd: weekdayIndex(p.weekday),
  };
}

function weekdayIndex(name: string | undefined): number {
  return name && name in WEEKDAY ? WEEKDAY[name] : 0;
}

const pad = (n: number, w = 2) => String(n).padStart(w, '0');
export const ymd = (y: number, m: number, d: number): string => `${pad(y, 4)}-${pad(m)}-${pad(d)}`;

export function parseYmd(day: string): [number, number, number] {
  const [y, m, d] = day.split('-').map(Number);
  return [y, m, d];
}

/** Offset (ms) of `tz` from UTC at instant `ms`. */
function offsetAt(ms: number, tz: string): number {
  const w = wallOf(ms, tz);
  const asUtc = Date.UTC(w.y, w.m - 1, w.d, w.h, w.mi, w.s);
  return asUtc - Math.floor(ms / 1000) * 1000;
}

/** Local wall clock in `tz` -> UTC epoch ms. Reads the offset twice so DST changes are handled. */
export function zonedToUtcMs(y: number, m: number, d: number, h: number, mi: number, tz: string, s = 0): number {
  const wall = Date.UTC(y, m - 1, d, h, mi, s);
  const first = wall - offsetAt(wall, tz);
  return wall - offsetAt(first, tz);
}

/** Calendar day (YYYY-MM-DD) that contains instant `ms` in `tz`. */
export function dayOf(ms: number, tz: string): string {
  const w = wallOf(ms, tz);
  return ymd(w.y, w.m, w.d);
}

/** [start, end) UTC ms of a calendar day in `tz`. */
export function dayWindow(day: string, tz: string): [number, number] {
  const [y, m, d] = parseYmd(day);
  const start = zonedToUtcMs(y, m, d, 0, 0, tz);
  const next = parseYmd(addDays(day, 1));
  return [start, zonedToUtcMs(next[0], next[1], next[2], 0, 0, tz)];
}

export function durationMs(ev: Pick<PlannerEvent, 'start_at' | 'end_at' | 'all_day'>): number {
  const s = Date.parse(ev.start_at);
  if (ev.end_at) return Math.max(0, Date.parse(ev.end_at) - s);
  return ev.all_day ? DAY_MS : HOUR_MS;
}

export interface Occurrence {
  eventId: string;
  key: string; // eventId + local day, unique per occurrence
  day: string; // local calendar day in the event's timezone
  startMs: number;
  endMs: number;
}

const MAX_STEPS = 2000;

function daysIn(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** Local day of occurrence k. Monthly events on a missing day (31 Feb) return null and are skipped. */
function dayForStep(rec: Recurrence, baseDay: string, base: Wall, k: number): string | null {
  if (k === 0 || rec === 'none') return baseDay;
  if (rec === 'daily') return addDays(baseDay, k);
  if (rec === 'weekly') return addDays(baseDay, 7 * k);
  const total = base.m - 1 + k;
  const y = base.y + Math.floor(total / 12);
  const m = (total % 12) + 1;
  if (base.d > daysIn(y, m)) return null;
  return ymd(y, m, base.d);
}

/**
 * Occurrences of one event that overlap [fromMs, toMs). Recurrence runs on the event's own wall clock,
 * so a 09:00 daily event stays 09:00 across DST changes.
 */
export function expandEvent(ev: PlannerEvent, fromMs: number, toMs: number): Occurrence[] {
  if (ev.deleted_at) return [];
  const tz = ev.timezone;
  const startMs = Date.parse(ev.start_at);
  const dur = durationMs(ev);
  const base = wallOf(startMs, tz);
  const baseDay = ymd(base.y, base.m, base.d);
  const rec = ev.recurrence;

  let k0 = 0;
  if (rec !== 'none') {
    const low = fromMs - dur;
    if (rec === 'daily') k0 = Math.floor((low - startMs) / DAY_MS) - 1;
    else if (rec === 'weekly') k0 = Math.floor((low - startMs) / (7 * DAY_MS)) - 1;
    else {
      const f = wallOf(low, tz);
      k0 = f.y * 12 + f.m - (base.y * 12 + base.m) - 1;
    }
    k0 = Math.max(0, k0);
  }
  const stepEnd = rec === 'none' ? 1 : k0 + MAX_STEPS;

  const out: Occurrence[] = [];
  for (let k = k0; k < stepEnd; k++) {
    const day = dayForStep(rec, baseDay, base, k);
    if (!day) continue;
    const [y, m, d] = parseYmd(day);
    const s = zonedToUtcMs(y, m, d, base.h, base.mi, tz, base.s);
    if (s >= toMs) break;
    if (s + dur > fromMs) out.push({ eventId: ev.id, key: `${ev.id}:${day}`, day, startMs: s, endMs: s + dur });
  }
  return out;
}

/** All live occurrences overlapping [fromMs, toMs), sorted by start. */
export function expandRange(events: readonly PlannerEvent[], fromMs: number, toMs: number): Occurrence[] {
  return events
    .flatMap((ev) => expandEvent(ev, fromMs, toMs))
    .sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs || a.key.localeCompare(b.key));
}

export interface Slot {
  id: string;
  start: number;
  end: number;
}

export interface Column {
  col: number; // 0-based lane
  cols: number; // lanes in the overlap cluster
}

/** Greedy lane packing per overlap cluster: events that touch share lanes, overlapping ones sit side by side. */
export function layoutOverlaps(items: readonly Slot[]): Map<string, Column> {
  const out = new Map<string, Column>();
  const sorted = [...items].sort((a, b) => a.start - b.start || b.end - a.end || a.id.localeCompare(b.id));
  let cluster: Slot[] = [];
  let clusterEnd = -Infinity;

  const flush = () => {
    if (!cluster.length) return;
    const laneEnds: number[] = [];
    const lane = new Map<string, number>();
    for (const it of cluster) {
      let c = laneEnds.findIndex((e) => e <= it.start);
      if (c === -1) {
        c = laneEnds.length;
        laneEnds.push(it.end);
      } else {
        laneEnds[c] = it.end;
      }
      lane.set(it.id, c);
    }
    for (const it of cluster) out.set(it.id, { col: lane.get(it.id) ?? 0, cols: laneEnds.length });
    cluster = [];
  };

  for (const it of sorted) {
    if (cluster.length && it.start >= clusterEnd) flush();
    cluster.push(it);
    clusterEnd = Math.max(clusterEnd, it.end);
  }
  flush();
  return out;
}

/** Minutes from grid top, clipped to the visible 06:00-24:00 grid. Null when fully outside. */
export function gridSpan(startMs: number, endMs: number, dayStartMs: number): { start: number; end: number } | null {
  const toMin = (ms: number) => (ms - dayStartMs) / 60_000;
  const start = Math.max(GRID_START_MIN, toMin(startMs));
  const end = Math.min(GRID_END_MIN, Math.max(toMin(endMs), toMin(startMs) + 15));
  if (start >= GRID_END_MIN || end <= GRID_START_MIN) return null;
  return { start, end: Math.max(end, start + 15) };
}
