import { describe, expect, it } from 'vitest';
import { meterSteps, METER_STEPS } from '@/features/voice/level-meter';

describe('vumètre', () => {
  it('garde au moins un pixel par barre, même dans le silence', () => {
    expect(meterSteps(0)).toEqual([1, 1, 1, 1]);
    expect(meterSteps(Number.NaN)).toEqual([1, 1, 1, 1]);
  });

  it('monte par paliers entiers jusqu’au plafond', () => {
    expect(Math.max(...meterSteps(1))).toBe(METER_STEPS);
    for (const level of [0.1, 0.4, 0.8, 5]) {
      for (const steps of meterSteps(level)) {
        expect(Number.isInteger(steps) && steps >= 1 && steps <= METER_STEPS).toBe(true);
      }
    }
  });

  it('ne baisse jamais quand le niveau monte', () => {
    const quiet = meterSteps(0.3);
    const loud = meterSteps(0.9);
    quiet.forEach((steps, index) => expect(loud[index]).toBeGreaterThanOrEqual(steps));
  });
});
