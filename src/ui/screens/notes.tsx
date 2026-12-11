// Notes tab: search, pinned first, then most recently changed. Opens the editor for one note.
import { useMemo, useState } from 'preact/hooks';
import { db } from '../../db/schema';
import { plainPreview } from '../../domain/markdown';
import { Icon } from '../components/Icon';
import { useLiveQuery } from '../hooks/useLiveQuery';
import { shortDay } from '../planner/time';

export function NotesScreen() {
  const notes = useLiveQuery(() => db.notes.toArray(), []);
  const habits = useLiveQuery(() => db.habits.toArray(), []);
  const [q, setQ] = useState('');

  const habitName = useMemo(() => new Map((habits ?? []).map((h) => [h.id, h.name])), [habits]);
  const list = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (notes ?? [])
      .filter((n) => !n.deleted_at)
      .filter((n) => !needle || n.title.toLowerCase().includes(needle) || n.body.toLowerCase().includes(needle))
      .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updated_at.localeCompare(a.updated_at));
  }, [notes, q]);

  const pinned = list.filter((n) => n.pinned);
  const rest = list.filter((n) => !n.pinned);

  const card = (n: (typeof list)[number]) => (
    <li key={n.id}>
      <a class="note-card" href={`#/notes/${encodeURIComponent(n.id)}`}>
        <span class="note-title">
          {n.pinned && (
            <span class="note-pin">
              <Icon name="pin" size={16} />
              <span class="sr-only">Pinned: </span>
            </span>
          )}
          {n.title || 'Untitled'}
        </span>
        <span class="note-preview muted">{plainPreview(n.body, 140) || 'Empty note'}</span>
        {(n.date || n.habit_id) && (
          <span class="note-links">
            {n.date && <span class="link-chip">{shortDay(n.date)}</span>}
            {n.habit_id && habitName.get(n.habit_id) && <span class="link-chip">{habitName.get(n.habit_id)}</span>}
          </span>
        )}
      </a>
    </li>
  );

  return (
    <section class="screen" aria-labelledby="notes-title">
      <header class="page-head">
        <h1 id="notes-title">Notes</h1>
        <a class="btn primary" href="#/notes/new">
          <Icon name="plus" size={20} /> New note
        </a>
      </header>
      <div class="field">
        <label for="notes-search">Search notes</label>
        <input id="notes-search" type="search" value={q} onInput={(e) => setQ((e.target as HTMLInputElement).value)} />
      </div>
      {notes === undefined ? (
        <p class="empty muted">Loading...</p>
      ) : list.length === 0 ? (
        <div class="empty">
          <p>{q ? 'No notes match.' : 'No notes yet.'}</p>
          {!q && <a class="btn primary" href="#/notes/new">Write your first note</a>}
        </div>
      ) : (
        <>
          {pinned.length > 0 && (
            <>
              <h2 class="notes-group">Pinned</h2>
              <ul class="note-list">{pinned.map(card)}</ul>
            </>
          )}
          {rest.length > 0 && (
            <>
              {pinned.length > 0 && <h2 class="notes-group">All</h2>}
              <ul class="note-list">{rest.map(card)}</ul>
            </>
          )}
        </>
      )}
    </section>
  );
}

