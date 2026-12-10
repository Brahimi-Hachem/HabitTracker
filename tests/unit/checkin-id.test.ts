import { validate as uuidValidate, version as uuidVersion } from 'uuid';
import { describe, expect, it } from 'vitest';
import { CHECKIN_NAMESPACE, checkInId } from '../../src/db/repo';

const HABIT = '0b6f1e9a-2c3d-4e5f-8a9b-1c2d3e4f5a6b';

describe('check_in id (UUIDv5, deterministic)', () => {
  it('same habit and date give the same id on every device', () => {
    expect(checkInId(HABIT, '2026-12-10')).toBe(checkInId(HABIT, '2026-12-10'));
  });

  it('different date or habit gives a different id', () => {
    expect(checkInId(HABIT, '2026-12-10')).not.toBe(checkInId(HABIT, '2026-12-11'));
    expect(checkInId(HABIT, '2026-12-10')).not.toBe(checkInId('1b6f1e9a-2c3d-4e5f-8a9b-1c2d3e4f5a6b', '2026-12-10'));
  });

  it('is a valid UUID version 5', () => {
    const id = checkInId(HABIT, '2026-12-10');
    expect(uuidValidate(id)).toBe(true);
    expect(uuidVersion(id)).toBe(5);
  });

  it('namespace is a valid UUID (fixed constant)', () => {
    expect(uuidValidate(CHECKIN_NAMESPACE)).toBe(true);
  });
});
