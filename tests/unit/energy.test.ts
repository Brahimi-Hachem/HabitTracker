import { describe, expect, it } from 'vitest';
import {
  ageFromBirthYear, bmrMifflin, daySummary, dailyTarget, deficitForRate, tdee, weightTrend, workoutKcal, WORKOUT_TYPES,
} from '../../src/domain/energy';

describe('Mifflin-St Jeor BMR', () => {
  it('male: 10*kg + 6.25*cm - 5*age + 5', () => {
    // 10*80 + 6.25*180 - 5*30 + 5 = 1780
    expect(bmrMifflin({ sex: 'male', weightKg: 80, heightCm: 180, age: 30 })).toBeCloseTo(1780, 6);
  });

  it('female: 10*kg + 6.25*cm - 5*age - 161', () => {
    // 600 + 1031.25 - 150 - 161 = 1320.25
    expect(bmrMifflin({ sex: 'female', weightKg: 60, heightCm: 165, age: 30 })).toBeCloseTo(1320.25, 6);
  });

  it('age from birth year, never negative', () => {
    expect(ageFromBirthYear(1990, 2026)).toBe(36);
    expect(ageFromBirthYear(2030, 2026)).toBe(0);
  });
});

describe('TDEE and daily target', () => {
  it('applies activity multipliers', () => {
    expect(tdee(1000, 'sedentary')).toBeCloseTo(1200, 6);
    expect(tdee(1000, 'light')).toBeCloseTo(1375, 6);
    expect(tdee(1000, 'moderate')).toBeCloseTo(1550, 6);
    expect(tdee(1000, 'active')).toBeCloseTo(1725, 6);
  });

  it('0.5 kg/week is a 550 kcal/day deficit', () => {
    expect(deficitForRate(0.5)).toBeCloseTo(550, 6);
    expect(deficitForRate(1)).toBeCloseTo(1100, 6);
  });

  it('computed target = TDEE minus deficit at the default rate', () => {
    const t = dailyTarget({ tdee: 2200, sex: 'male' });
    expect(t).toEqual({ kcal: 1650, source: 'computed', belowFloor: false });
  });

  it('never goes below the male floor (1500) or the female floor (1200)', () => {
    expect(dailyTarget({ tdee: 1900, sex: 'male' })).toEqual({ kcal: 1500, source: 'floor', belowFloor: false });
    expect(dailyTarget({ tdee: 1500, sex: 'female' })).toEqual({ kcal: 1200, source: 'floor', belowFloor: false });
  });

  it('unknown sex uses the female floor', () => {
    expect(dailyTarget({ tdee: 1000, sex: null }).kcal).toBe(1200);
  });

  it('rate 0 means maintenance, and rates are clamped to 0..2 kg/week', () => {
    expect(dailyTarget({ tdee: 2200, sex: 'male', rateKgWeek: 0 }).kcal).toBe(2200);
    expect(dailyTarget({ tdee: 4000, sex: 'male', rateKgWeek: 5 }).kcal).toBe(4000 - 2200); // clamped to 2 kg/week
    expect(dailyTarget({ tdee: 3000, sex: 'male', rateKgWeek: -1 }).kcal).toBe(3000);
  });

  it('override wins over the computed value and is flagged when below the floor', () => {
    expect(dailyTarget({ tdee: 2200, sex: 'male', overrideKcal: 1800 })).toEqual({ kcal: 1800, source: 'override', belowFloor: false });
    expect(dailyTarget({ tdee: 2200, sex: 'male', overrideKcal: 1300 })).toEqual({ kcal: 1300, source: 'override', belowFloor: true });
  });
});

describe('day summary', () => {
  it('net = eaten - burned, remaining = target - net', () => {
    const s = daySummary(1800, 300, 1650);
    expect(s).toEqual({ eaten: 1800, burned: 300, net: 1500, target: 1650, remaining: 150, overTarget: false });
  });

  it('flags over target', () => {
    const s = daySummary(2200, 0, 1650);
    expect(s.remaining).toBe(-550);
    expect(s.overTarget).toBe(true);
  });
});

describe('MET workout kcal', () => {
  it('kcal = MET x kg x hours (running 9.8 MET, 70 kg, 30 min = 343)', () => {
    expect(workoutKcal('running', 70, 30)).toBe(343);
  });

  it('walking 3.5 MET, 80 kg, 60 min = 280', () => {
    expect(workoutKcal('walking-brisk', 80, 60)).toBe(280);
  });

  it('zero duration gives 0 kcal, unknown type gives null', () => {
    expect(workoutKcal('running', 70, 0)).toBe(0);
    expect(workoutKcal('underwater-basket-weaving', 70, 30)).toBeNull();
  });

  it('every built-in type has a positive MET and a unique key', () => {
    expect(new Set(WORKOUT_TYPES.map((w) => w.key)).size).toBe(WORKOUT_TYPES.length);
    for (const w of WORKOUT_TYPES) expect(w.met).toBeGreaterThan(0);
  });
});

describe('weight 7-day moving average', () => {
  it('averages the window of the last 7 calendar days (inclusive)', () => {
    const trend = weightTrend([
      { date: '2026-12-01', kg: 90 },
      { date: '2026-12-03', kg: 88 },
      { date: '2026-12-07', kg: 86 },
      { date: '2026-12-08', kg: 85 },
    ]);
    // window for 12-07 is 12-01..12-07 (7 days incl.): 90, 88, 86 -> 88
    expect(trend.find((t) => t.date === '2026-12-07')?.avg7).toBe(88);
    // window for 12-08 is 12-02..12-08: 88, 86, 85 -> 86.33
    expect(trend.find((t) => t.date === '2026-12-08')?.avg7).toBe(86.33);
  });

  it('sorts unsorted input and handles a single point', () => {
    const trend = weightTrend([{ date: '2026-12-05', kg: 70 }, { date: '2026-12-01', kg: 72 }]);
    expect(trend.map((t) => t.date)).toEqual(['2026-12-01', '2026-12-05']);
    expect(trend[0].avg7).toBe(72);
    expect(trend[1].avg7).toBe(71);
    expect(weightTrend([{ date: '2026-01-01', kg: 60 }])[0].avg7).toBe(60);
  });
});
