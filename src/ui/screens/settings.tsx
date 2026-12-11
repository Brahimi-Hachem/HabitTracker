import { useState } from 'preact/hooks';
import { buildExport, parseExport, ImportError } from '../../db/export-import';
import { createCategory, deleteCategory, emptyTrash, importBundle, recordExport, restoreHabit, updateCategory, updateSettings } from '../../db/repo';
import { trashDaysLeft } from '../../domain/trash';
import { plural } from '../format';
import { db, type Category } from '../../db/schema';
import { HABIT_COLORS } from '../presets';
import { Icon } from '../components/Icon';
import { SyncPanel } from '../components/SyncPanel';
import { NotifyToggle } from '../components/NotifyToggle';
import { ProfileCard } from '../log/profile-card';
import { showToast } from '../components/Toast';
import { safely } from '../storage';
import { useLiveQuery } from '../hooks/useLiveQuery';
import { useInstallPrompt } from '../hooks/useEnv';
import { longDay } from '../format';

export function SettingsScreen() {
  const settings = useLiveQuery(() => db.settings.get('singleton'), []);
  const categories = useLiveQuery(() => db.categories.toArray(), []);
  const habits = useLiveQuery(() => db.habits.toArray(), []);
  const install = useInstallPrompt();
  const [newName, setNewName] = useState('');
  const [newColor, setNewColor] = useState(HABIT_COLORS[0]);

  if (!settings) return <p class="empty muted">Loading...</p>;
  const cats = (categories ?? []).filter((c) => !c.deleted_at).sort((a, b) => a.position - b.position);

  const exportData = async () => {
    try {
      const file = await buildExport();
      const blob = new Blob([JSON.stringify(file, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `habits-${file.exported_at.slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      await recordExport();
      showToast('Backup file downloaded.');
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Export failed.');
    }
  };

  const importFile = async (input: HTMLInputElement) => {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    try {
      const bundle = parseExport(await file.text());
      const counts = await importBundle(bundle);
      showToast(`Imported ${counts.applied} records. ${counts.kept_existing} kept (this device has a newer copy).`);
    } catch (e) {
      showToast(e instanceof ImportError || e instanceof Error ? e.message : 'Import failed. Nothing was changed.');
    }
  };

  const trashNow = Date.now();
  const trashed = (habits ?? [])
    .map((h) => ({ h, left: trashDaysLeft(h.deleted_at, settings.trash_days, trashNow) }))
    .filter((x): x is { h: (typeof x)['h']; left: number } => x.left !== null);

  const emptyAll = () => {
    if (!window.confirm(`Remove ${plural(trashed.length, 'habit')} from Trash? They cannot be restored after this.`)) return;
    void safely(() => emptyTrash()).then((ok) => ok && showToast('Trash emptied.'));
  };

  const addCategory = async (e: Event) => {
    e.preventDefault();
    if (await safely(() => createCategory(newName, newColor))) setNewName('');
  };

  const removeCategory = (c: Category) => {
    if (!window.confirm(`Delete the category "${c.name}"? Its habits stay and show "None".`)) return;
    void safely(() => deleteCategory(c.id));
  };

  return (
    <section class="screen" aria-labelledby="settings-title">
      <header class="page-head">
        <h1 id="settings-title">Settings</h1>
      </header>

      <SyncPanel />

      <section class="card" aria-labelledby="day-title">
        <h2 id="day-title">Day and week</h2>
        <div class="field">
          <label for="day-start">Day starts at</label>
          <select id="day-start" value={String(settings.day_start_hour)} onChange={(e) => void safely(() => updateSettings({ day_start_hour: Number((e.target as HTMLSelectElement).value) }))}>
            {[0, 1, 2, 3, 4, 5, 6].map((h) => (
              <option value={String(h)}>{`${String(h).padStart(2, '0')}:00`}</option>
            ))}
          </select>
          <p class="hint">Check-ins before this hour count for the previous day.</p>
        </div>
        <fieldset class="field">
          <legend>Week starts on</legend>
          <div class="segmented">
            {([['sat', 'Saturday'], ['sun', 'Sunday'], ['mon', 'Monday']] as const).map(([v, label]) => (
              <label><input type="radio" name="week" checked={settings.week_start === v} onChange={() => void safely(() => updateSettings({ week_start: v }))} /> {label}</label>
            ))}
          </div>
        </fieldset>
        <div class="field">
          <label for="freeze-allowance">Freezes per month</label>
          <input
            id="freeze-allowance"
            type="number"
            inputMode="numeric"
            min={0}
            max={31}
            step={1}
            value={String(settings.freeze_allowance_per_month)}
            aria-describedby="freeze-allowance-hint"
            onChange={(e) => void safely(() => updateSettings({ freeze_allowance_per_month: Number((e.target as HTMLInputElement).value) }))}
          />
          <p class="hint" id="freeze-allowance-hint">A freeze keeps a streak safe on one day. Resets on the 1st. Skip is unlimited.</p>
        </div>
      </section>

      <section class="card" aria-labelledby="theme-title">
        <h2 id="theme-title">Appearance</h2>
        <fieldset class="field">
          <legend>Theme</legend>
          <div class="segmented">
            {(['system', 'light', 'dark'] as const).map((t) => (
              <label>
                <input type="radio" name="theme" checked={settings.theme === t} onChange={() => void safely(() => updateSettings({ theme: t }))} />{' '}
                {t[0].toUpperCase() + t.slice(1)}
              </label>
            ))}
          </div>
        </fieldset>
      </section>

      <section class="card" aria-labelledby="notify-title">
        <h2 id="notify-title">Notifications</h2>
        <NotifyToggle />
      </section>

      <section class="card" aria-labelledby="profile-title">
        <h2 id="profile-title">Body profile and target</h2>
        <ProfileCard />
      </section>

      <section class="card" aria-labelledby="cat-title">
        <h2 id="cat-title">Categories</h2>
        <ul class="cat-list">
          {cats.map((c) => (
            <li class="cat-row" key={c.id}>
              <span class="swatch-static" style={{ background: c.color }} aria-hidden="true" />
              <input
                class="cat-name"
                type="text"
                maxLength={30}
                aria-label={`Name for category ${c.name}`}
                value={c.name}
                onChange={(e) => {
                  const v = (e.target as HTMLInputElement).value;
                  void safely(() => updateCategory(c.id, { name: v }));
                }}
              />
              <div class="swatches small" role="radiogroup" aria-label={`Colour for ${c.name}`}>
                {HABIT_COLORS.map((col) => (
                  <button type="button" role="radio" aria-checked={c.color === col} aria-label={col} class="swatch" style={{ background: col }} onClick={() => void safely(() => updateCategory(c.id, { color: col }))} />
                ))}
              </div>
              <button type="button" class="btn danger" onClick={() => removeCategory(c)}>Delete</button>
            </li>
          ))}
        </ul>
        {cats.length === 0 && <p class="muted">No categories. Habits show "None".</p>}
        <form class="cat-add" onSubmit={addCategory}>
          <div class="field grow">
            <label for="new-cat">New category</label>
            <input id="new-cat" type="text" maxLength={30} value={newName} onInput={(e) => setNewName((e.target as HTMLInputElement).value)} placeholder="e.g. Health" />
          </div>
          <div class="swatches small" role="radiogroup" aria-label="Colour for new category">
            {HABIT_COLORS.map((col) => (
              <button type="button" role="radio" aria-checked={newColor === col} aria-label={col} class="swatch" style={{ background: col }} onClick={() => setNewColor(col)} />
            ))}
          </div>
          <button type="submit" class="btn primary">Add</button>
        </form>
      </section>

      <section class="card" aria-labelledby="trash-title">
        <h2 id="trash-title">Trash</h2>
        {trashed.length === 0 && <p class="muted">Nothing in Trash. Deleted habits stay here for {settings.trash_days} days.</p>}
        {trashed.length > 0 && (
          <ul class="cat-list">
            {trashed.map(({ h, left }) => (
              <li class="cat-row" key={h.id}>
                <strong class="grow-text">{h.name}</strong>
                <span class="muted">{plural(left, 'day')} left</span>
                <button type="button" class="btn" onClick={() => void safely(() => restoreHabit(h.id)).then((ok) => ok && showToast('Habit restored.'))}>
                  Restore
                </button>
              </li>
            ))}
          </ul>
        )}
        {trashed.length > 0 && (
          <div class="form-actions">
            <button type="button" class="btn danger" onClick={emptyAll}>Empty trash</button>
          </div>
        )}
      </section>

      <section class="card" aria-labelledby="data-title">
        <h2 id="data-title">Your data</h2>
        <p class="muted">
          Stored on this device only. {settings.backup_reminder_last_export ? `Last backup: ${longDay(settings.backup_reminder_last_export.slice(0, 10))}.` : 'No backup yet.'}
        </p>
        <div class="form-actions wrap">
          <button type="button" class="btn primary" onClick={() => void exportData()}>
            Export backup (JSON)
          </button>
          <label class="btn">
            Import JSON
            <input type="file" accept="application/json,.json" class="sr-only" onChange={(e) => void importFile(e.target as HTMLInputElement)} />
          </label>
        </div>
        <p class="hint">Import never deletes data. For the same record, the newer copy wins.</p>
      </section>

      <section class="card" aria-labelledby="app-title">
        <h2 id="app-title">Install</h2>
        {install.canInstall ? (
          <button type="button" class="btn primary" onClick={() => void install.install()}>
            <Icon name="install" size={20} /> Install app
          </button>
        ) : (
          <p class="muted">Use your browser menu: "Install app" or "Add to Home screen".</p>
        )}
      </section>
    </section>
  );
}
