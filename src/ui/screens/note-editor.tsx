// Full-screen note editor: title, light-markdown body with toolbar, preview toggle, links, pin, delete.
// Autosaves 800 ms after the last change.
import { useEffect, useRef, useState } from 'preact/hooks';
import { createNote, deleteNote, updateNote } from '../../db/repo';
import { db, type Note } from '../../db/schema';
import { go } from '../../router';
import { Icon } from '../components/Icon';
import { Markdown } from '../components/Markdown';
import { showToast } from '../components/Toast';
import { useLiveQuery } from '../hooks/useLiveQuery';

type SaveState = 'idle' | 'saving' | 'saved' | 'error';

export function NoteEditor({ id }: { id: string }) {
  const createdRef = useRef(false);
  const note = useLiveQuery(async () => (id === 'new' ? undefined : ((await db.notes.get(id)) ?? null)), [id]);
  const habits = useLiveQuery(() => db.habits.toArray(), []);

  // "new" creates a blank note once, then moves the hash to its real id.
  useEffect(() => {
    if (id !== 'new' || createdRef.current) return;
    createdRef.current = true;
    createNote({ title: '', body: '', date: null, habit_id: null, pinned: false })
      .then((n) => go(`#/notes/${encodeURIComponent(n.id)}`))
      .catch(() => showToast('Could not create the note.'));
  }, [id]);

  if (id === 'new' || note === undefined) return <p class="empty muted">Loading...</p>;
  if (note === null || note.deleted_at) {
    return (
      <section class="screen">
        <p class="empty">This note was not found.</p>
        <a class="btn ghost" href="#/notes">Back to Notes</a>
      </section>
    );
  }
  return <Editor key={note.id} note={note} habits={(habits ?? []).filter((h) => !h.deleted_at && !h.archived_at)} />;
}

function Editor({ note, habits }: { note: Note; habits: { id: string; name: string }[] }) {
  const [title, setTitle] = useState(note.title);
  const [body, setBody] = useState(note.body);
  const [date, setDate] = useState<string | null>(note.date);
  const [habitId, setHabitId] = useState<string | null>(note.habit_id);
  const [pinned, setPinned] = useState(note.pinned);
  const [preview, setPreview] = useState(false);
  const [save, setSave] = useState<SaveState>('idle');
  const [confirming, setConfirming] = useState(false);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const dirty = useRef(false);

  // Autosave: 800 ms after the last user change. The first render never saves.
  useEffect(() => {
    if (!dirty.current) return;
    setSave('saving');
    const t = setTimeout(() => {
      updateNote(note.id, { title, body, date, habit_id: habitId, pinned })
        .then(() => setSave('saved'))
        .catch((e) => {
          setSave('error');
          showToast(e instanceof Error ? e.message : 'Could not save the note.');
        });
    }, 800);
    return () => clearTimeout(t);
  }, [title, body, date, habitId, pinned]);

  const edit = <T,>(setter: (v: T) => void) => (v: T) => {
    dirty.current = true;
    setter(v);
  };

  /** Wraps the selection (bold, italic) or prefixes its line (heading, list, checklist). */
  const apply = (kind: 'bold' | 'italic' | 'h' | 'list' | 'check') => {
    const el = bodyRef.current;
    if (!el) return;
    const s = el.selectionStart;
    const e = el.selectionEnd;
    let next: string;
    let cursor: [number, number];
    if (kind === 'bold' || kind === 'italic') {
      const m = kind === 'bold' ? '**' : '*';
      const sel = body.slice(s, e) || (kind === 'bold' ? 'bold text' : 'italic text');
      next = body.slice(0, s) + m + sel + m + body.slice(e);
      cursor = [s + m.length, s + m.length + sel.length];
    } else {
      const lineStart = body.lastIndexOf('\n', s - 1) + 1;
      const prefix = kind === 'h' ? '## ' : kind === 'list' ? '- ' : '- [ ] ';
      next = body.slice(0, lineStart) + prefix + body.slice(lineStart);
      cursor = [s + prefix.length, e + prefix.length];
    }
    edit(setBody)(next);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(cursor[0], cursor[1]);
    });
  };

  const remove = async () => {
    try {
      await deleteNote(note.id);
      showToast('Note deleted.');
      go('#/notes');
    } catch {
      showToast('Could not delete the note.');
    }
  };

  const status = { idle: '', saving: 'Saving...', saved: 'Saved', error: 'Not saved' }[save];

  return (
    <section class="screen note-editor" aria-labelledby="note-title">
      <header class="page-head">
        <a class="btn ghost back-btn" href="#/notes">
          <Icon name="back" size={20} /> Notes
        </a>
        <span class="save-state" role="status" aria-live="polite">{status}</span>
      </header>

      <div class="field">
        <label for="note-title" class="sr-only">Title</label>
        <input id="note-title" class="note-title-input" type="text" maxLength={120} placeholder="Title" value={title}
          onInput={(e) => edit(setTitle)((e.target as HTMLInputElement).value)} />
      </div>

      <div class="md-toolbar" role="toolbar" aria-label="Formatting" aria-controls="note-body">
        <button type="button" aria-label="Bold" onClick={() => apply('bold')}><strong>B</strong></button>
        <button type="button" aria-label="Italic" onClick={() => apply('italic')}><em>I</em></button>
        <button type="button" aria-label="Heading" onClick={() => apply('h')}>H</button>
        <button type="button" aria-label="Bulleted list" onClick={() => apply('list')}>List</button>
        <button type="button" aria-label="Checklist" onClick={() => apply('check')}>Checklist</button>
        <button type="button" class="md-preview-toggle" aria-pressed={preview} onClick={() => setPreview(!preview)}>
          {preview ? 'Edit' : 'Preview'}
        </button>
      </div>

      {preview ? (
        <div class="note-preview-pane" aria-label="Preview"><Markdown src={body} /></div>
      ) : (
        <div class="field">
          <label for="note-body" class="sr-only">Note body (light markdown)</label>
          <textarea id="note-body" ref={bodyRef} class="note-body" maxLength={20000} value={body}
            onInput={(e) => edit(setBody)((e.target as HTMLTextAreaElement).value)} />
        </div>
      )}

      <div class="note-meta card">
        <div class="field">
          <label for="note-day">Link to day</label>
          <div class="field-row">
            <input id="note-day" type="date" value={date ?? ''} onInput={(e) => edit(setDate)((e.target as HTMLInputElement).value || null)} />
            {date && <button type="button" class="btn ghost" onClick={() => edit(setDate)(null)}>Clear</button>}
          </div>
        </div>
        <div class="field">
          <label for="note-habit">Link to habit</label>
          <select id="note-habit" value={habitId ?? ''} onChange={(e) => edit(setHabitId)((e.target as HTMLSelectElement).value || null)}>
            <option value="">None</option>
            {habits.map((h) => (
              <option key={h.id} value={h.id}>{h.name}</option>
            ))}
          </select>
        </div>
        <div class="field inline">
          <input id="note-pin" type="checkbox" checked={pinned} onChange={(e) => edit(setPinned)((e.target as HTMLInputElement).checked)} />
          <label for="note-pin">Pin to top</label>
        </div>
      </div>

      {confirming ? (
        <div class="confirm" role="group" aria-label="Confirm delete">
          <p>Delete this note?</p>
          <div class="form-actions wrap">
            <button type="button" class="btn danger" onClick={() => void remove()}>Yes, delete</button>
            <button type="button" class="btn ghost" onClick={() => setConfirming(false)}>Keep it</button>
          </div>
        </div>
      ) : (
        <div class="form-actions">
          <button type="button" class="btn danger" onClick={() => setConfirming(true)}>
            <Icon name="trash" size={18} /> Delete note
          </button>
        </div>
      )}
    </section>
  );
}
