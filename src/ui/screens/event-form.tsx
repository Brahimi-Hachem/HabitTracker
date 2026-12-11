// Add / edit planner event. Times are entered in the user's time zone and stored as UTC instants with the zone kept.
import { useState } from 'preact/hooks';
import {
  createPlannerEvent, deletePlannerEvent, detectTimezone, updatePlannerEvent, ValidationError,
  type FieldErrors, type PlannerEventInput,
} from '../../db/repo';
import { db, type PlannerEvent, type Recurrence } from '../../db/schema';
import { addDays } from '../../domain/daybound';
import { dayOf, parseYmd, PLANNER_COLORS, REMINDER_OPTIONS, zonedToUtcMs, HOUR_MS, DAY_MS } from '../../domain/planner';
import { go, parentHash, type Route } from '../../router';
import { Icon } from '../components/Icon';
import { showToast } from '../components/Toast';
import { useLiveQuery } from '../hooks/useLiveQuery';
import { clockOf, COLOR_NAMES, REMINDER_LABELS, REPEAT_LABELS } from '../planner/time';

type EventRoute = Extract<Route, { name: 'event' }>;

interface FormState {
  title: string;
  allDay: boolean;
  startDate: string;
  startTime: string;
  endDate: string;
  endTime: string;
  recurrence: Recurrence;
  reminders: number[];
  color: string;
  location: string;
  notes: string;
}

/** Client-side keys; repo keys are mapped onto these in `setServerErrors`. */
type Errors = Partial<Record<'title' | 'start' | 'end' | 'repeat' | 'reminders' | 'location' | 'notes' | 'color' | 'form', string>>;

const pad = (n: number) => String(n).padStart(2, '0');

export function EventFormScreen({ route }: { route: EventRoute }) {
  const settings = useLiveQuery(() => db.settings.get('singleton'), []);
  const isNew = route.id === 'new';
  const existing = useLiveQuery(async () => (isNew ? undefined : ((await db.planner_events.get(route.id)) ?? null)), [route.id]);

  if (settings === undefined || (!isNew && existing === undefined)) return <p class="empty muted">Loading...</p>;
  if (!isNew && (existing === null || existing?.deleted_at)) {
    return (
      <section class="screen">
        <p class="empty">This event was not found.</p>
        <a class="btn ghost" href="#/plan">Back to Plan</a>
      </section>
    );
  }
  const tz = settings?.timezone ?? detectTimezone();
  return <EventForm key={route.id} route={route} event={isNew ? undefined : existing ?? undefined} tz={tz} />;
}

function initialState(route: EventRoute, event: PlannerEvent | undefined, tz: string): FormState {
  const base = { recurrence: 'none' as Recurrence, reminders: [] as number[], color: PLANNER_COLORS[0], location: '', notes: '' };
  if (event) {
    const s = Date.parse(event.start_at);
    const e = event.end_at ? Date.parse(event.end_at) : s + (event.all_day ? DAY_MS : HOUR_MS);
    return {
      ...base,
      title: event.title,
      allDay: event.all_day,
      startDate: dayOf(s, tz),
      startTime: clockOf(s, tz),
      // All-day ends are exclusive midnights: show the last included day.
      endDate: dayOf(event.all_day ? e - 1 : e, tz),
      endTime: clockOf(e, tz),
      recurrence: event.recurrence,
      reminders: [...event.reminder_minutes_before],
      color: event.color,
      location: event.location ?? '',
      notes: event.notes ?? '',
    };
  }
  const startDate = route.date ?? dayOf(Date.now(), tz);
  const hour = route.hour ?? 9;
  const endsNextDay = hour >= 23;
  return {
    ...base,
    title: '',
    allDay: false,
    startDate,
    startTime: `${pad(hour)}:00`,
    endDate: endsNextDay ? addDays(startDate, 1) : startDate,
    endTime: `${pad(endsNextDay ? 0 : hour + 1)}:00`,
  };
}

const localMs = (day: string, time: string, tz: string): number => {
  const [y, m, d] = parseYmd(day);
  const [h, mi] = time.split(':').map(Number);
  return zonedToUtcMs(y, m, d, h, mi, tz);
};

/** Validates the form and builds the repo input. Times use the user's zone. */
function buildInput(f: FormState, tz: string): { input?: PlannerEventInput; errors: Errors } {
  const errors: Errors = {};
  if (!f.title.trim()) errors.title = 'Add a title.';
  if (!f.startDate) errors.start = 'Pick a start date.';
  if (!f.endDate) errors.end = 'Pick an end date.';
  let startMs = NaN;
  let endMs = NaN;
  if (!errors.start && !errors.end) {
    if (f.allDay) {
      if (f.endDate < f.startDate) errors.end = 'The last day is before the first day.';
      startMs = localMs(f.startDate, '00:00', tz);
      endMs = localMs(addDays(f.endDate, 1), '00:00', tz);
    } else if (!f.startTime || !f.endTime) {
      errors.start = 'Pick a start and end time.';
    } else {
      startMs = localMs(f.startDate, f.startTime, tz);
      endMs = localMs(f.endDate, f.endTime, tz);
      if (endMs < startMs) errors.end = 'End must be after the start.';
    }
  }
  if (Object.keys(errors).length) return { errors };
  return {
    errors,
    input: {
      title: f.title,
      start_at: new Date(startMs).toISOString(),
      end_at: new Date(endMs).toISOString(),
      timezone: tz,
      all_day: f.allDay,
      recurrence: f.recurrence,
      reminder_minutes_before: f.reminders,
      location: f.location,
      notes: f.notes,
      color: f.color,
    },
  };
}

function setServerErrors(fields: FieldErrors): Errors {
  const out: Errors = {};
  if (fields.title) out.title = fields.title;
  if (fields.start_at) out.start = fields.start_at;
  if (fields.end_at) out.end = fields.end_at;
  if (fields.recurrence) out.repeat = fields.recurrence;
  if (fields.reminder_minutes_before) out.reminders = fields.reminder_minutes_before;
  if (fields.location) out.location = fields.location;
  if (fields.notes) out.notes = fields.notes;
  if (fields.color) out.color = fields.color;
  if (!Object.keys(out).length) out.form = Object.values(fields)[0] ?? 'Check the form.';
  return out;
}

function EventForm({ route, event, tz }: { route: EventRoute; event?: PlannerEvent; tz: string }) {
  const [f, setF] = useState<FormState>(() => initialState(route, event, tz));
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setF((p) => ({ ...p, [k]: v }));
  const backHash = event ? `#/plan?view=day&date=${dayOf(Date.parse(event.start_at), tz)}` : parentHash(route);
  const err = (k: keyof Errors) => (errors[k] ? { 'aria-invalid': true, 'aria-describedby': `ev-${k}-err` } : {});

  const toggleReminder = (min: number, on: boolean) =>
    set('reminders', on ? [...f.reminders, min].sort((a, b) => a - b) : f.reminders.filter((m) => m !== min));

  const save = async (e: Event) => {
    e.preventDefault();
    if (busy) return;
    const built = buildInput(f, tz);
    setErrors(built.errors);
    if (!built.input) return;
    setBusy(true);
    try {
      if (event) await updatePlannerEvent(event.id, built.input);
      else await createPlannerEvent(built.input);
      showToast(event ? 'Event updated.' : 'Event added.');
      go(`#/plan?view=day&date=${f.startDate}`);
    } catch (ex) {
      if (ex instanceof ValidationError) setErrors(setServerErrors(ex.fields));
      else setErrors({ form: 'Could not save the event. Try again.' });
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!event || busy) return;
    setBusy(true);
    try {
      await deletePlannerEvent(event.id);
      showToast('Event deleted.');
      go(backHash);
    } catch {
      showToast('Could not delete the event.');
      setBusy(false);
    }
  };

  const heading = event ? 'Edit event' : 'New event';
  const dayRange = f.allDay ? 'Dates' : 'Start and end';

  return (
    <section class="screen event-form" aria-labelledby="ev-title-heading">
      <header class="page-head">
        <h1 id="ev-title-heading">{heading}</h1>
      </header>
      <form class="card form" onSubmit={save} noValidate>
        {errors.form && <p class="field-error" role="alert">{errors.form}</p>}

        <div class="field">
          <label for="ev-title">Title</label>
          <input id="ev-title" type="text" maxLength={120} value={f.title} autoFocus={!event}
            onInput={(e) => set('title', (e.target as HTMLInputElement).value)} {...err('title')} />
          {errors.title && <p class="field-error" id="ev-title-err">{errors.title}</p>}
        </div>

        <div class="field inline">
          <input id="ev-allday" type="checkbox" checked={f.allDay} onChange={(e) => set('allDay', (e.target as HTMLInputElement).checked)} />
          <label for="ev-allday">All day</label>
        </div>

        <fieldset class="field-group">
          <legend>{dayRange}</legend>
          <div class="field-row">
            <div class="field grow">
              <label for="ev-start-date">{f.allDay ? 'First day' : 'Start date'}</label>
              <input id="ev-start-date" type="date" value={f.startDate} onInput={(e) => set('startDate', (e.target as HTMLInputElement).value)} {...err('start')} />
            </div>
            {!f.allDay && (
              <div class="field">
                <label for="ev-start-time">Start time</label>
                <input id="ev-start-time" type="time" step={900} value={f.startTime} onInput={(e) => set('startTime', (e.target as HTMLInputElement).value)} {...err('start')} />
              </div>
            )}
          </div>
          {errors.start && <p class="field-error" id="ev-start-err">{errors.start}</p>}
          <div class="field-row">
            <div class="field grow">
              <label for="ev-end-date">{f.allDay ? 'Last day' : 'End date'}</label>
              <input id="ev-end-date" type="date" value={f.endDate} onInput={(e) => set('endDate', (e.target as HTMLInputElement).value)} {...err('end')} />
            </div>
            {!f.allDay && (
              <div class="field">
                <label for="ev-end-time">End time</label>
                <input id="ev-end-time" type="time" step={900} value={f.endTime} onInput={(e) => set('endTime', (e.target as HTMLInputElement).value)} {...err('end')} />
              </div>
            )}
          </div>
          {errors.end && <p class="field-error" id="ev-end-err">{errors.end}</p>}
        </fieldset>

        <div class="field">
          <label for="ev-repeat">Repeat</label>
          <select id="ev-repeat" value={f.recurrence} onChange={(e) => set('recurrence', (e.target as HTMLSelectElement).value as Recurrence)} {...err('repeat')}>
            {(Object.keys(REPEAT_LABELS) as Recurrence[]).map((r) => (
              <option key={r} value={r}>{REPEAT_LABELS[r]}</option>
            ))}
          </select>
          {errors.repeat && <p class="field-error" id="ev-repeat-err">{errors.repeat}</p>}
        </div>

        <fieldset class="field-group" aria-describedby="ev-reminders-hint" {...err('reminders')}>
          <legend>Remind me</legend>
          <div class="check-grid">
            {REMINDER_OPTIONS.map((min) => (
              <label key={min} class="check-pill">
                <input type="checkbox" checked={f.reminders.includes(min)} onChange={(e) => toggleReminder(min, (e.target as HTMLInputElement).checked)} />
                <span>{REMINDER_LABELS[min]}</span>
              </label>
            ))}
          </div>
          <p class="hint" id="ev-reminders-hint">Reminders arrive as push notifications. Turn them on in Settings.</p>
          {errors.reminders && <p class="field-error" id="ev-reminders-err">{errors.reminders}</p>}
        </fieldset>

        <fieldset class="field-group">
          <legend>Colour</legend>
          <div class="swatches">
            {PLANNER_COLORS.map((c, i) => (
              <label key={c} class="swatch">
                <input type="radio" name="ev-color" value={c} checked={f.color === c} onChange={() => set('color', c)} />
                <span class="swatch-dot" style={{ background: c }} aria-hidden="true">
                  {f.color === c && <Icon name="check" size={18} />}
                </span>
                <span class="sr-only">{COLOR_NAMES[i]}</span>
              </label>
            ))}
          </div>
        </fieldset>

        <div class="field">
          <label for="ev-location">Location</label>
          <input id="ev-location" type="text" maxLength={200} value={f.location} onInput={(e) => set('location', (e.target as HTMLInputElement).value)} {...err('location')} />
        </div>

        <div class="field">
          <label for="ev-notes">Notes</label>
          <textarea id="ev-notes" rows={4} maxLength={2000} value={f.notes} onInput={(e) => set('notes', (e.target as HTMLTextAreaElement).value)} {...err('notes')} />
        </div>

        {confirming && (
          <div class="confirm" role="group" aria-label="Confirm delete">
            <p>Delete this event{event?.recurrence !== 'none' ? ' and all its repeats' : ''}?</p>
            <div class="form-actions wrap">
              <button type="button" class="btn danger" onClick={() => void remove()} disabled={busy}>Yes, delete</button>
              <button type="button" class="btn ghost" onClick={() => setConfirming(false)}>Keep it</button>
            </div>
          </div>
        )}

        <div class="form-actions">
          {event && !confirming && (
            <button type="button" class="btn danger" onClick={() => setConfirming(true)}>
              <Icon name="trash" size={18} /> Delete
            </button>
          )}
          <span class="grow" />
          <a class="btn ghost" href={backHash}>Cancel</a>
          <button type="submit" class="btn primary" disabled={busy}>Save</button>
        </div>
      </form>
    </section>
  );
}
