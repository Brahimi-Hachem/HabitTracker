import { useState } from 'preact/hooks';
import { createHabit, habitToInput, updateHabit, validateHabit, ValidationError, type FieldErrors, type HabitInput } from '../../db/repo';
import type { Category, Habit, HabitType, ScheduleType } from '../../db/schema';
import { HABIT_COLORS, HABIT_ICONS, WEEKDAYS } from '../presets';
import { Icon, type IconName } from '../components/Icon';
import { showToast } from '../components/Toast';

interface Props {
  habit?: Habit;
  today: string;
  categories: Category[];
  /** Hash to go to after save or cancel. */
  doneHash: string;

}

const DEFAULT_COLOR = HABIT_COLORS[0];

export function HabitForm({ habit, today, categories, doneHash }: Props) {
  const init = habit ? habitToInput(habit) : null;
  const [name, setName] = useState(init?.name ?? '');
  const [type, setType] = useState<HabitType>(init?.type ?? 'check');
  const [target, setTarget] = useState(init?.target != null ? String(init.target) : '');
  const [unit, setUnit] = useState(init?.unit ?? '');
  const [schedule, setSchedule] = useState<ScheduleType>(init?.schedule_type === 'weekdays' ? 'weekdays' : 'daily');
  const [days, setDays] = useState<number[]>(init?.schedule_days ?? [1, 2, 3, 4, 5]);
  const [categoryId, setCategoryId] = useState(init?.category_id ?? '');
  const [color, setColor] = useState(init?.color ?? DEFAULT_COLOR);
  const [icon, setIcon] = useState(init?.icon ?? HABIT_ICONS[0]);
  const [startDate, setStartDate] = useState(init?.start_date ?? today);
  const [notes, setNotes] = useState(init?.notes ?? '');
  const [errors, setErrors] = useState<FieldErrors>({});
  const [saving, setSaving] = useState(false);

  const err = (k: string) => (errors[k] ? <p class="field-error" id={`err-${k}`}>{errors[k]}</p> : null);
  const invalid = (k: string) => (errors[k] ? 'true' : undefined);

  const toggleDay = (d: number) => setDays((cur) => (cur.includes(d) ? cur.filter((x) => x !== d) : [...cur, d]));

  const buildInput = (): HabitInput => ({
    name,
    type,
    target: type === 'count' ? (target.trim() === '' ? null : Number(target)) : null,
    unit: type === 'count' ? unit : null,
    schedule_type: schedule,
    schedule_days: schedule === 'weekdays' ? days : null,
    schedule_n: null,
    start_date: startDate,
    category_id: categoryId || null,
    color,
    icon,
    notes: notes.trim() ? notes : null,
  });

  const submit = async (e: Event) => {
    e.preventDefault();
    const input = buildInput();
    const found = validateHabit(input);
    if (type === 'count' && target.trim() === '') found.target = 'Target must be a whole number greater than 0.';
    setErrors(found);
    if (Object.keys(found).length) {
      document.getElementById(`field-${Object.keys(found)[0]}`)?.focus();
      return;
    }
    setSaving(true);
    try {
      if (habit) await updateHabit(habit.id, input);
      else await createHabit(input);
      showToast(habit ? 'Habit saved' : 'Habit created');
      location.hash = doneHash;
    } catch (ex) {
      if (ex instanceof ValidationError) setErrors(ex.fields);
      else showToast(ex instanceof Error ? ex.message : 'Could not save. Nothing was changed.');
    } finally {
      setSaving(false);
    }
  };


  return (
    <form class="screen form" onSubmit={submit} noValidate aria-labelledby="form-title">
      <header class="page-head">
        <a class="btn ghost back-btn" href={doneHash}>
          <Icon name="back" /> <span>Cancel</span>
        </a>
        <h1 id="form-title" class="title-inline">{habit ? 'Edit habit' : 'New habit'}</h1>
        <button type="submit" class="btn primary" disabled={saving}>Save</button>
      </header>

      <div class={`field${errors.name ? ' has-error' : ''}`}>
        <label for="field-name">Name</label>
        <input id="field-name" type="text" maxLength={80} value={name} required aria-invalid={invalid('name')} aria-describedby={errors.name ? 'err-name' : undefined} onInput={(e) => setName((e.target as HTMLInputElement).value)} autoComplete="off" />
        {err('name')}
      </div>

      <fieldset class="field">
        <legend>Type</legend>
        <div class="segmented">
          <label><input type="radio" name="type" checked={type === 'check'} onChange={() => setType('check')} /> Yes / no</label>
          <label><input type="radio" name="type" checked={type === 'count'} onChange={() => setType('count')} /> Count</label>
        </div>
      </fieldset>

      {type === 'count' && (
        <div class="two-col">
          <div class={`field${errors.target ? ' has-error' : ''}`}>
            <label for="field-target">Target</label>
            <input id="field-target" type="number" inputMode="numeric" min={1} step={1} value={target} aria-invalid={invalid('target')} aria-describedby={errors.target ? 'err-target' : undefined} onInput={(e) => setTarget((e.target as HTMLInputElement).value)} />
            {err('target')}
          </div>
          <div class="field">
            <label for="field-unit">Unit (optional)</label>
            <input id="field-unit" type="text" maxLength={20} placeholder="pages, glasses" value={unit} onInput={(e) => setUnit((e.target as HTMLInputElement).value)} />
          </div>
        </div>
      )}

      <fieldset class="field">
        <legend>Schedule</legend>
        <div class="segmented">
          <label><input type="radio" name="schedule" checked={schedule === 'daily'} onChange={() => setSchedule('daily')} /> Every day</label>
          <label><input type="radio" name="schedule" checked={schedule === 'weekdays'} onChange={() => setSchedule('weekdays')} /> Weekdays</label>
        </div>
        {schedule === 'weekdays' && (
          <div class="day-chips" role="group" aria-label="Days" id="field-schedule_days">
            {WEEKDAYS.map((d) => (
              <button type="button" class="chip" aria-pressed={days.includes(d.value)} onClick={() => toggleDay(d.value)}>
                {d.label}
              </button>
            ))}
          </div>
        )}
        {err('schedule_days')}
      </fieldset>

      <div class="two-col">
        <div class="field">
          <label for="field-category">Category</label>
          <select id="field-category" value={categoryId} onChange={(e) => setCategoryId((e.target as HTMLSelectElement).value)}>
            <option value="">None</option>
            {categories.map((c) => (
              <option value={c.id}>{c.name}</option>
            ))}
          </select>
        </div>
        <div class={`field${errors.start_date ? ' has-error' : ''}`}>
          <label for="field-start_date">Start date</label>
          <input id="field-start_date" type="date" value={startDate} aria-invalid={invalid('start_date')} onInput={(e) => setStartDate((e.target as HTMLInputElement).value)} />
          {err('start_date')}
        </div>
      </div>

      <fieldset class="field">
        <legend>Colour</legend>
        <div class="swatches" role="radiogroup" aria-label="Colour">
          {HABIT_COLORS.map((c) => (
            <button type="button" role="radio" aria-checked={color === c} aria-label={c} class="swatch" style={{ background: c }} onClick={() => setColor(c)} />
          ))}
        </div>
      </fieldset>

      <fieldset class="field">
        <legend>Icon</legend>
        <div class="icon-picks" role="radiogroup" aria-label="Icon">
          {HABIT_ICONS.map((k) => (
            <button type="button" role="radio" aria-checked={icon === k} aria-label={k} class="icon-pick" style={{ '--habit': color }} onClick={() => setIcon(k)}>
              <Icon name={k as IconName} />
            </button>
          ))}
        </div>
      </fieldset>

      <div class={`field${errors.notes ? ' has-error' : ''}`}>
        <label for="field-notes">Notes (optional)</label>
        <textarea id="field-notes" rows={3} maxLength={2000} value={notes} onInput={(e) => setNotes((e.target as HTMLTextAreaElement).value)} />
        {err('notes')}
      </div>

      <div class="form-actions">
        <button type="submit" class="btn primary" disabled={saving}>{habit ? 'Save changes' : 'Create habit'}</button>
      </div>
    </form>
  );
}
