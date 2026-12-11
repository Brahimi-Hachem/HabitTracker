// Energy maths: BMR (Mifflin-St Jeor), TDEE, weight-loss daily target, day summary,
// workout kcal (MET), weight 7-day moving average. Pure functions, no DB.

export type Sex = 'female' | 'male';
export type ActivityLevel = 'sedentary' | 'light' | 'moderate' | 'active';

/** Energy in one kg of body fat, used to turn kg/week into kcal/day (7700 / 7 = 1100 kcal per kg/week). */
export const KCAL_PER_KG_FAT = 7700;
export const ACTIVITY_MULTIPLIER: Record<ActivityLevel, number> = {
  sedentary: 1.2,
  light: 1.375,
  moderate: 1.55,
  active: 1.725,
};
/** Daily intake floor. Unknown sex uses the lower female floor so the rule never blocks a valid profile. */
export const KCAL_FLOOR: Record<Sex, number> = { male: 1500, female: 1200 };
export const DEFAULT_RATE_KG_WEEK = 0.5;
export const MAX_RATE_KG_WEEK = 2;

export interface BmrInput {
  sex: Sex;
  weightKg: number;
  heightCm: number;
  age: number;
}

/** Mifflin-St Jeor: 10*kg + 6.25*cm - 5*age + 5 (male) or -161 (female). */
export function bmrMifflin({ sex, weightKg, heightCm, age }: BmrInput): number {
  const base = 10 * weightKg + 6.25 * heightCm - 5 * age;
  return base + (sex === 'male' ? 5 : -161);
}

/** Age in whole years from a birth year (calendar-year approximation, good enough for BMR). */
export function ageFromBirthYear(birthYear: number, nowYear: number = new Date().getFullYear()): number {
  return Math.max(0, nowYear - birthYear);
}

export function tdee(bmr: number, activity: ActivityLevel): number {
  return bmr * ACTIVITY_MULTIPLIER[activity];
}

/** kcal/day to remove from TDEE for a loss rate in kg/week (0.5 kg/week = 550 kcal/day). */
export function deficitForRate(rateKgWeek: number): number {
  return (rateKgWeek * KCAL_PER_KG_FAT) / 7;
}

export interface TargetInput {
  tdee: number;
  sex: Sex | null;
  rateKgWeek?: number | null; // default 0.5; 0 = maintenance; clamped to 0..2
  overrideKcal?: number | null; // explicit user choice; bypasses the floor but is flagged
}

export interface TargetResult {
  kcal: number;
  source: 'override' | 'computed' | 'floor';
  /** True when the override is below the floor for the user's sex (UI should warn, not block). */
  belowFloor: boolean;
}

/** Daily calorie target: TDEE minus the chosen deficit, never below the floor unless the user set an override. */
export function dailyTarget({ tdee: t, sex, rateKgWeek, overrideKcal }: TargetInput): TargetResult {
  const floor = KCAL_FLOOR[sex ?? 'female'];
  if (overrideKcal != null) {
    return { kcal: Math.round(overrideKcal), source: 'override', belowFloor: overrideKcal < floor };
  }
  const rate = Math.min(MAX_RATE_KG_WEEK, Math.max(0, rateKgWeek ?? DEFAULT_RATE_KG_WEEK));
  const raw = t - deficitForRate(rate);
  if (raw < floor) return { kcal: floor, source: 'floor', belowFloor: false };
  return { kcal: Math.round(raw), source: 'computed', belowFloor: false };
}

export interface DaySummary {
  eaten: number;
  burned: number;
  /** eaten - burned */
  net: number;
  target: number;
  /** target - net; negative = over target */
  remaining: number;
  overTarget: boolean;
}

export function daySummary(eaten: number, burned: number, target: number): DaySummary {
  const net = eaten - burned;
  const remaining = target - net;
  return { eaten, burned, net, target, remaining, overTarget: remaining < 0 };
}

/** MET list for common activities (Compendium of Physical Activities, rounded; approximate). */
export const WORKOUT_TYPES = [
  { key: 'walking-brisk', label: 'Brisk walking', met: 3.5 },
  { key: 'walking-fast', label: 'Fast walking / hiking uphill', met: 5.0 },
  { key: 'running', label: 'Running (about 10 km/h)', met: 9.8 },
  { key: 'cycling-leisure', label: 'Cycling, leisure', met: 6.8 },
  { key: 'cycling-moderate', label: 'Cycling, moderate', met: 8.0 },
  { key: 'swimming', label: 'Swimming, laps (moderate)', met: 5.8 },
  { key: 'strength', label: 'Weight training', met: 3.5 },
  { key: 'bodyweight', label: 'Bodyweight / calisthenics', met: 3.8 },
  { key: 'hiit', label: 'HIIT', met: 8.0 },
  { key: 'jump-rope', label: 'Jump rope', met: 10.0 },
  { key: 'stairs', label: 'Stair climbing', met: 4.0 },
  { key: 'elliptical', label: 'Elliptical trainer', met: 5.0 },
  { key: 'dance', label: 'Dancing', met: 5.5 },
  { key: 'football', label: 'Football / soccer', met: 7.0 },
  { key: 'basketball', label: 'Basketball', met: 6.5 },
  { key: 'martial-arts', label: 'Martial arts', met: 5.3 },
  { key: 'yoga', label: 'Yoga', met: 2.5 },
  { key: 'pilates', label: 'Pilates / stretching', met: 3.0 },
] as const;

export type WorkoutTypeKey = (typeof WORKOUT_TYPES)[number]['key'];

export function metFor(key: string): number | null {
  return WORKOUT_TYPES.find((w) => w.key === key)?.met ?? null;
}

/** kcal = MET x body weight (kg) x hours. Editable by the user; null if the type is unknown. */
export function workoutKcal(key: string, weightKg: number, durationMin: number): number | null {
  const met = metFor(key);
  if (met === null) return null;
  return Math.round(met * weightKg * (durationMin / 60));
}

export interface WeightPoint {
  date: string; // YYYY-MM-DD
  kg: number;
}

export interface TrendPoint extends WeightPoint {
  avg7: number;
}

const DAY_MS = 86_400_000;

function dayNumber(date: string): number {
  return Date.parse(`${date}T00:00:00Z`) / DAY_MS;
}

/**
 * 7-day moving average per weigh-in date: mean of weigh-ins in the window (date-6 .. date).
 * Works with gaps in the data (averages whatever entries fall in the window).
 */
export function weightTrend(points: WeightPoint[]): TrendPoint[] {
  const sorted = [...points].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return sorted.map((p) => {
    const end = dayNumber(p.date);
    const window = sorted.filter((q) => {
      const d = dayNumber(q.date);
      return d <= end && d > end - 7;
    });
    const avg = window.reduce((s, q) => s + q.kg, 0) / window.length;
    return { ...p, avg7: Math.round(avg * 100) / 100 };
  });
}
