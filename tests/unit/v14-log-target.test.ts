import { describe, expect, it } from 'vitest';
import type { Settings } from '../../src/db/schema';
import { energyTarget, mealForHour } from '../../src/ui/log/target';

const base = {
  sex: null, birth_year: null, height_cm: null, activity_level: null, target_rate_kg_week: null, kcal_target_override: null,
} as unknown as Settings;

describe('energy target for the Log tab', () => {
  it('is null until the profile and a weigh-in exist', () => {
    expect(energyTarget(base, 80)).toBeNull();
    expect(energyTarget({ ...base, sex: 'male', height_cm: 180, birth_year: 1990, activity_level: 'moderate' }, null)).toBeNull();
  });

  it('computes from the profile and never goes under the floor unless overridden', () => {
    const profile = { ...base, sex: 'female', height_cm: 165, birth_year: 1995, activity_level: 'light', target_rate_kg_week: 1 } as Settings;
    const t = energyTarget(profile, 60);
    expect(t?.source).toBe('floor');
    expect(t?.kcal).toBe(1200);
  });

  it('override wins and is flagged below the floor', () => {
    const t = energyTarget({ ...base, sex: 'male', kcal_target_override: 1300 } as Settings, null);
    expect(t).toMatchObject({ kcal: 1300, source: 'override', belowFloor: true });
  });
});

describe('meal by hour', () => {
  it('maps the clock to a meal slot', () => {
    expect([mealForHour(7), mealForHour(12), mealForHour(19), mealForHour(23)]).toEqual(['breakfast', 'lunch', 'dinner', 'snack']);
  });
});
