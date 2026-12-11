// Workout kcal estimate for the Log form: latest weigh-in, else 70 kg fallback (flagged for a hint). Pure.
import { workoutKcal } from '../../domain/energy';

export const FALLBACK_WEIGHT_KG = 70;

export interface WorkoutEstimate {
  kcal: number | null;
  weightKg: number;
  usesFallback: boolean;
}

export function workoutEstimate(type: string, minutes: number, latestWeightKg: number | null): WorkoutEstimate {
  const usesFallback = latestWeightKg === null || !(latestWeightKg > 0);
  const weightKg = usesFallback ? FALLBACK_WEIGHT_KG : (latestWeightKg as number);
  const kcal = Number.isFinite(minutes) && minutes > 0 ? workoutKcal(type, weightKg, minutes) : null;
  return { kcal, weightKg, usesFallback };
}
