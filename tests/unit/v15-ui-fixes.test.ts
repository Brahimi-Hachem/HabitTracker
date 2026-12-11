import { describe, expect, it } from 'vitest';
import { cleanCue } from '../../src/domain/science';
import { FALLBACK_WEIGHT_KG, workoutEstimate } from '../../src/ui/log/workout-estimate';
import { workoutKcal } from '../../src/domain/energy';

describe('workout estimate fallback (D-1)', () => {
  it('uses 70 kg and shows an estimate with no weigh-in', () => {
    const e = workoutEstimate('walking-brisk', 30, null);
    expect(e.usesFallback).toBe(true);
    expect(e.weightKg).toBe(FALLBACK_WEIGHT_KG);
    expect(e.kcal).toBe(workoutKcal('walking-brisk', 70, 30));
    expect(e.kcal).toBe(Math.round(3.5 * 70 * 0.5));
  });

  it('uses the latest weigh-in when present', () => {
    const e = workoutEstimate('walking-brisk', 30, 80);
    expect(e.usesFallback).toBe(false);
    expect(e.kcal).toBe(140);
  });

  it('treats a zero or invalid weight as missing', () => {
    expect(workoutEstimate('running', 20, 0).usesFallback).toBe(true);
  });

  it('returns no estimate for empty or invalid minutes', () => {
    expect(workoutEstimate('running', 0, 70).kcal).toBeNull();
    expect(workoutEstimate('running', Number.NaN, 70).kcal).toBeNull();
  });
});

describe('cue prefix cleanup (D-3)', () => {
  it('strips "after I" in any case', () => {
    expect(cleanCue('after I brush my teeth')).toBe('brush my teeth');
    expect(cleanCue('After I brush my teeth')).toBe('brush my teeth');
    expect(cleanCue('  AFTER I  pour coffee ')).toBe('pour coffee');
  });

  it('strips a bare "after"', () => {
    expect(cleanCue('after lunch')).toBe('lunch');
  });

  it('keeps cues without the prefix', () => {
    expect(cleanCue('pour my morning coffee')).toBe('pour my morning coffee');
  });

  it('does not strip words that only start with "after"', () => {
    expect(cleanCue('afternoon walk')).toBe('afternoon walk');
  });

  it('returns empty for a prefix only', () => {
    expect(cleanCue('after I')).toBe('');
  });
});
