// CSV export of check-ins (v1.2): one row per active check-in. Pure, no DB, no UI.
// Excel-friendly: UTF-8 BOM, CRLF line endings. Tombstones (deleted_at) are skipped.

export const CSV_HEADER = ['date', 'habit', 'value', 'status', 'note'] as const;

export interface CsvSourceHabit {
  id: string;
  name: string;
  deleted_at: string | null;
}

export interface CsvSourceCheck {
  habit_id: string;
  date: string;
  status: string;
  value: number | null;
  note: string | null;
  deleted_at: string | null;
}

export interface CsvRow {
  date: string;
  habit: string;
  value: number | null;
  status: string;
  note: string | null;
}

/** Text starting with a formula trigger is prefixed with ' so Excel shows it as text. */
export function neutraliseFormula(text: string): string {
  return /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
}

export function escapeCsvField(v: string | number | null): string {
  if (v === null || v === undefined) return '';
  const s = typeof v === 'number' ? String(v) : neutraliseFormula(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Active check-ins of active habits, sorted by date then habit name. */
export function buildCsvRows(habits: readonly CsvSourceHabit[], checks: readonly CsvSourceCheck[]): CsvRow[] {
  const names = new Map<string, string>();
  for (const h of habits) if (!h.deleted_at) names.set(h.id, h.name);
  const rows: CsvRow[] = [];
  for (const c of checks) {
    const name = names.get(c.habit_id);
    if (c.deleted_at || name === undefined) continue;
    rows.push({ date: c.date, habit: name, value: c.value, status: c.status, note: c.note });
  }
  return rows.sort((a, b) => (a.date === b.date ? a.habit.localeCompare(b.habit) : a.date < b.date ? -1 : 1));
}

export function rowsToCsv(rows: readonly CsvRow[]): string {
  const lines = [CSV_HEADER.join(',')];
  for (const r of rows) {
    lines.push([r.date, r.habit, r.value, r.status, r.note].map((v) => escapeCsvField(v as string | number | null)).join(','));
  }
  return `﻿${lines.join('\r\n')}\r\n`;
}

export function checkInsToCsv(habits: readonly CsvSourceHabit[], checks: readonly CsvSourceCheck[]): string {
  return rowsToCsv(buildCsvRows(habits, checks));
}
