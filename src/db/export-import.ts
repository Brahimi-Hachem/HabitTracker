// JSON export (read-only) and validated parse for import. Writes go via repo.ts.
import { db } from './schema';
import { nowIso, SCHEMA_VERSION, type ImportBundle } from './repo';

export const EXPORT_FORMAT = 'habit-tracker-export';

export interface ExportFile {
  format: typeof EXPORT_FORMAT;
  schema_version: number;
  exported_at: string;
  data: ImportBundle;
}

export class ImportError extends Error {}

/** Everything except device-local tables (devices, outbox, meta). Tombstones included. */
export async function buildExport(): Promise<ExportFile> {
  const [habits, check_ins, categories, settings] = await Promise.all([
    db.habits.toArray(),
    db.check_ins.toArray(),
    db.categories.toArray(),
    db.settings.toArray(),
  ]);
  return {
    format: EXPORT_FORMAT,
    schema_version: SCHEMA_VERSION,
    exported_at: nowIso(),
    data: { habits, check_ins, categories, settings },
  };
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

function records(v: unknown, name: string): Obj[] {
  if (!Array.isArray(v)) throw new ImportError(`Export is missing "${name}".`);
  for (const r of v) {
    if (!isObj(r) || typeof r.id !== 'string' || typeof r.created_at !== 'string' || typeof r.updated_at !== 'string') {
      throw new ImportError(`A record in "${name}" is malformed. Nothing was imported.`);
    }
  }
  return v as Obj[];
}

/** Throws ImportError (no DB access) on a bad file or unknown schema version. */
export function parseExport(text: string): ImportBundle {
  let obj: unknown;
  try {
    obj = JSON.parse(text);
  } catch {
    throw new ImportError('This file is not valid JSON.');
  }
  if (!isObj(obj) || obj.format !== EXPORT_FORMAT) throw new ImportError('This is not a Habits export file.');
  if (obj.schema_version !== SCHEMA_VERSION) {
    throw new ImportError(`Unknown schema version ${String(obj.schema_version)}. Nothing was imported.`);
  }
  if (!isObj(obj.data)) throw new ImportError('Export has no data section.');
  const d = obj.data;
  return {
    habits: records(d.habits, 'habits') as unknown as ImportBundle['habits'],
    check_ins: records(d.check_ins, 'check_ins') as unknown as ImportBundle['check_ins'],
    categories: records(d.categories, 'categories') as unknown as ImportBundle['categories'],
    settings: records(d.settings, 'settings') as unknown as ImportBundle['settings'],
  };
}
