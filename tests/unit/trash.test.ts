import { describe, expect, it } from 'vitest';
import { trashDaysLeft } from '../../src/domain/trash';

const DAY = 86_400_000;
const deletedAt = '2026-12-01T10:00:00.000Z';
const t0 = Date.parse(deletedAt);

describe('trash window (30 days)', () => {
  it('shows days left inside the window', () => {
    expect(trashDaysLeft(deletedAt, 30, t0 + 1 * DAY)).toBe(29);
    expect(trashDaysLeft(deletedAt, 30, t0 + 29 * DAY)).toBe(1);
  });
  it('drops off after trash_days', () => {
    expect(trashDaysLeft(deletedAt, 30, t0 + 30 * DAY)).toBeNull();
    expect(trashDaysLeft(deletedAt, 30, t0 + 40 * DAY)).toBeNull();
  });
  it('active habits and emptied tombstones are not in trash', () => {
    expect(trashDaysLeft(null, 30, t0)).toBeNull();
    expect(trashDaysLeft('1970-01-01T00:00:00.000Z', 30, t0)).toBeNull();
  });
});
