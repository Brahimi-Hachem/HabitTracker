import { beforeEach, describe, expect, it } from 'vitest';
import type { Habit, Urge } from '../../src/db/schema';
import { db } from '../../src/db/schema';
import { parseInline, parseMarkdown, plainPreview } from '../../src/domain/markdown';
import { milestones, timeOfDay, urgeStats, urgesInRange, weeklyReview } from '../../src/domain/science';
import { zonedToUtcMs } from '../../src/domain/planner';
import {
  createHabit, createNote, deleteNote, initRepo, logUrge, updateHabitScience, updateNote,
  validateNote, validateScience, validateUrge, ValidationError,
} from '../../src/db/repo';

const TZ = 'Africa/Algiers';
const iso = (ms: number) => new Date(ms).toISOString();
const urge = (over: Partial<Urge>): Urge => ({
  id: over.id ?? 'u', created_at: iso(0), updated_at: iso(0), deleted_at: null, device_id: 'd',
  habit_id: 'h', at: iso(zonedToUtcMs(2026, 12, 9, 20, 0, TZ)), outcome: 'resisted', trigger: 'Stress', intensity: 3, note: null,
  ...over,
});

describe('markdown: parse and escape', () => {
  it('keeps HTML as plain text (no tags come out of the parser)', () => {
    const blocks = parseMarkdown('<script>alert(1)</script>\n**<img src=x onerror=alert(1)>**');
    const json = JSON.stringify(blocks);
    expect(json).toContain('<script>alert(1)</script>');
    expect(blocks.every((b) => b.k === 'p' || b.k === 'h' || b.k === 'ul')).toBe(true);
    const bold = blocks[1] as { c: { t: string; v: string }[] };
    expect(bold.c[0]).toEqual({ t: 'b', v: '<img src=x onerror=alert(1)>' });
  });

  it('parses headings, bullets and checklists', () => {
    const b = parseMarkdown('# Title\n- one\n- [ ] todo\n- [x] done\nplain *it* and **bold**');
    expect(b[0]).toEqual({ k: 'h', level: 1, c: [{ t: 'text', v: 'Title' }] });
    expect(b[1]).toMatchObject({ k: 'ul', items: [{ check: null }, { check: false }, { check: true }] });
    expect(b[2]).toMatchObject({ k: 'p' });
    expect((b[2] as { c: unknown[] }).c).toEqual([
      { t: 'text', v: 'plain ' }, { t: 'i', v: 'it' }, { t: 'text', v: ' and ' }, { t: 'b', v: 'bold' },
    ]);
  });

  it('does not treat a bullet star as italic', () => {
    expect(parseInline('* not italic')).toEqual([{ t: 'text', v: '* not italic' }]);
  });

  it('plain preview strips markers and stays one line', () => {
    expect(plainPreview('# Head\n- [ ] **big** task\n*x*', 100)).toBe('Head big task x');
    expect(plainPreview('a'.repeat(50), 10).endsWith('…')).toBe(true);
  });
});

describe('urge analytics', () => {
  const list = [
    urge({ id: '1', outcome: 'resisted', trigger: 'Stress', at: iso(zonedToUtcMs(2026, 12, 9, 20, 0, TZ)) }),
    urge({ id: '2', outcome: 'slipped', trigger: ' stress ', at: iso(zonedToUtcMs(2026, 12, 8, 21, 0, TZ)) }),
    urge({ id: '3', outcome: 'resisted', trigger: 'Boredom', at: iso(zonedToUtcMs(2026, 12, 8, 9, 0, TZ)) }),
    urge({ id: '4', outcome: 'resisted', trigger: null, at: iso(zonedToUtcMs(2026, 12, 8, 2, 0, TZ)) }),
  ];

  it('counts outcomes, groups triggers case-insensitively, buckets by time', () => {
    const s = urgeStats(list, TZ);
    expect(s).toMatchObject({ total: 4, resisted: 3, slipped: 1 });
    expect(s.topTriggers[0]).toEqual({ trigger: 'stress', count: 2 });
    expect(s.byTime.evening).toEqual({ count: 2, topTrigger: 'stress' });
    expect(s.byTime.morning).toEqual({ count: 1, topTrigger: 'boredom' });
    expect(s.byTime.night.count).toBe(1);
    expect(s.byTime.night.topTrigger).toBeNull();
  });

  it('time of day uses the user zone', () => {
    expect(timeOfDay(zonedToUtcMs(2026, 12, 9, 12, 0, TZ), TZ)).toBe('afternoon');
    expect(timeOfDay(zonedToUtcMs(2026, 12, 9, 22, 0, TZ), TZ)).toBe('night');
  });

  it('range filter drops deleted rows and other habits', () => {
    const extra = [...list, urge({ id: '5', habit_id: 'other' }), urge({ id: '6', deleted_at: iso(0) })];
    const from = zonedToUtcMs(2026, 12, 8, 0, 0, TZ);
    const to = zonedToUtcMs(2026, 12, 10, 0, 0, TZ);
    expect(urgesInRange(extra, from, to, 'h').map((u) => u.id).sort()).toEqual(['1', '2', '3', '4']);
  });
});

describe('milestones', () => {
  it('earned from best or current streak', () => {
    expect(milestones(7, 0).map((m) => m.earned)).toEqual([true, false, false]);
    expect(milestones(3, 30)[1]).toEqual({ days: 30, earned: true, toGo: 0 });
    expect(milestones(0, 12)[2]).toEqual({ days: 100, earned: false, toGo: 88 });
  });
});

describe('weekly review', () => {
  const habit = (over: Partial<Habit>): Habit => ({
    id: 'h1', created_at: iso(0), updated_at: iso(0), deleted_at: null, device_id: 'd', name: 'Read', kind: 'build',
    type: 'check', target: null, unit: null, schedule_type: 'daily', schedule_days: null, schedule_n: null,
    start_date: '2026-11-01', category_id: null, color: '#2f7d6d', icon: 'book', position: 1, archived_at: null,
    notes: null, reminder_time: null, why: null, cue: null, reward: null, stack_after_habit_id: null, when_where: null,
    ...over,
  });
  it('counts done over due days, leaving skipped days out of the total', () => {
    const checks = new Map([['h1', new Map([
      ['2026-12-10', { status: 'done' as const, value: null, deleted_at: null }],
      ['2026-12-09', { status: 'skip' as const, value: null, deleted_at: null }],
      ['2026-12-08', { status: 'done' as const, value: null, deleted_at: null }],
    ])]]);
    const rows = weeklyReview([habit({})], checks, '2026-12-10');
    expect(rows).toEqual([{ habitId: 'h1', name: 'Read', due: 6, done: 2 }]);
  });

  it('skips deleted and archived habits', () => {
    const rows = weeklyReview([habit({ deleted_at: iso(0) }), habit({ id: 'h2', archived_at: iso(0) })], new Map(), '2026-12-10');
    expect(rows).toEqual([]);
  });
});

describe('notes, urges and science validation (repo)', () => {
  beforeEach(async () => {
    await Promise.all(db.tables.map((t) => t.clear()));
    await initRepo();
  });

  it('validates note lengths and dates', () => {
    expect(validateNote({ title: 'x'.repeat(121), body: '', date: null, habit_id: null, pinned: false })).toHaveProperty('title');
    expect(validateNote({ title: '', body: '', date: '2026-02-31', habit_id: null, pinned: false })).toHaveProperty('date');
  });

  it('creates, updates and soft deletes a note through the outbox', async () => {
    const n = await createNote({ title: '  Shop  ', body: '- milk', date: null, habit_id: null, pinned: true });
    expect(n.title).toBe('Shop');
    const u = await updateNote(n.id, { pinned: false });
    expect(u.pinned).toBe(false);
    const d = await deleteNote(n.id);
    expect(d.deleted_at).not.toBeNull();
    expect((await db.outbox.toArray()).some((o) => o.table === 'notes')).toBe(true);
  });

  it('validates urge intensity and logs against a live habit only', async () => {
    expect(validateUrge({ habit_id: 'h', at: iso(0), outcome: 'resisted', trigger: null, intensity: 6, note: null })).toHaveProperty('intensity');
    const h = await createHabit({
      name: 'No sugar', type: 'check', target: null, unit: null, schedule_type: 'daily', schedule_days: null, schedule_n: null,
      start_date: '2026-12-01', category_id: null, color: '#2f7d6d', icon: 'leaf', notes: null, kind: 'quit',
    });
    const ok = await logUrge({ habit_id: h.id, at: iso(0), outcome: 'slipped', trigger: ' Tired ', intensity: 2, note: '' });
    expect(ok.trigger).toBe('Tired');
    expect(ok.note).toBeNull();
    await expect(logUrge({ habit_id: 'nope', at: iso(0), outcome: 'resisted', trigger: null, intensity: 1, note: null }))
      .rejects.toBeInstanceOf(ValidationError);
  });

  it('science fields: lengths and stacking loop guard', async () => {
    expect(validateScience({ why: 'x'.repeat(501) })).toHaveProperty('why');
    const base = { name: 'A', type: 'check' as const, target: null, unit: null, schedule_type: 'daily' as const, schedule_days: null, schedule_n: null, start_date: '2026-12-01', category_id: null, color: '#2f7d6d', icon: 'book', notes: null };
    const a = await createHabit({ ...base, name: 'A' });
    const b = await createHabit({ ...base, name: 'B' });
    await updateHabitScience(b.id, { stack_after_habit_id: a.id, cue: 'After coffee' });
    await expect(updateHabitScience(a.id, { stack_after_habit_id: b.id })).rejects.toMatchObject({ fields: { stack_after_habit_id: expect.any(String) } });
    await expect(updateHabitScience(a.id, { stack_after_habit_id: a.id })).rejects.toBeInstanceOf(ValidationError);
    const after = await db.habits.get(b.id);
    expect(after?.cue).toBe('coffee');
  });
});
