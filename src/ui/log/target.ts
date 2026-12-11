// Daily energy target from the body profile (Walid's energy domain). Null until the profile is complete.
import type { Settings } from '../../db/schema';
import { ageFromBirthYear, bmrMifflin, dailyTarget, tdee, type TargetResult } from '../../domain/energy';

export function energyTarget(s: Settings | undefined, weightKg: number | null): TargetResult | null {
  if (!s) return null;
  if (s.kcal_target_override != null) return dailyTarget({ tdee: 0, sex: s.sex, overrideKcal: s.kcal_target_override });
  if (!s.sex || !s.height_cm || !s.birth_year || !s.activity_level || !weightKg) return null;
  const bmr = bmrMifflin({ sex: s.sex, weightKg, heightCm: s.height_cm, age: ageFromBirthYear(s.birth_year) });
  return dailyTarget({ tdee: tdee(bmr, s.activity_level), sex: s.sex, rateKgWeek: s.target_rate_kg_week });
}

/** Meal from the clock (user zone): before 11 breakfast, before 16 lunch, before 21 dinner, else snack. */
export function mealForHour(hour: number): 'breakfast' | 'lunch' | 'dinner' | 'snack' {
  if (hour < 11) return 'breakfast';
  if (hour < 16) return 'lunch';
  if (hour < 21) return 'dinner';
  return 'snack';
}
