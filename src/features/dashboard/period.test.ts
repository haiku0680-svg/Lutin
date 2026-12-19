import { describe, expect, it } from 'vitest';
import { daysBetween } from '@/features/dashboard/day-key';
import { DEFAULT_PERIOD, isPeriodID, periodDays, PERIODS, periodStart } from '@/features/dashboard/period';

describe('PERIODS', () => {
  it('propose 7, 30 et 90 jours, puis tout l’historique', () => {
    expect(PERIODS.map((period) => period.value)).toEqual(['7d', '30d', '90d', 'all']);
    expect(PERIODS.map((period) => period.label)).toEqual(['7 jours', '30 jours', '90 jours', 'Tout']);
  });

  it('ouvre sur 30 jours', () => {
    expect(DEFAULT_PERIOD).toBe('30d');
  });
});

describe('isPeriodID', () => {
  it('reconnaît les périodes proposées', () => {
    for (const period of PERIODS) expect(isPeriodID(period.value)).toBe(true);
  });

  it('refuse le reste, d’où qu’il vienne (préférence enregistrée par une autre version)', () => {
    expect(isPeriodID('14d')).toBe(false);
    expect(isPeriodID('')).toBe(false);
    expect(isPeriodID(30)).toBe(false);
    expect(isPeriodID(null)).toBe(false);
    expect(isPeriodID(undefined)).toBe(false);
  });
});

describe('periodDays', () => {
  it('donne le nombre de jours, ou null pour tout l’historique', () => {
    expect(periodDays('7d')).toBe(7);
    expect(periodDays('30d')).toBe(30);
    expect(periodDays('90d')).toBe(90);
    expect(periodDays('all')).toBeNull();
  });
});

describe('periodStart', () => {
  it('compte aujourd’hui dans la période', () => {
    expect(periodStart('7d', '2026-12-03')).toBe('2026-11-27');
    expect(periodStart('30d', '2026-12-03')).toBe('2026-11-04');
    expect(periodStart('90d', '2026-12-03')).toBe('2026-09-05');
  });

  it('couvre exactement le nombre de jours de l’intitulé', () => {
    for (const today of ['2026-12-03', '2026-03-01', '2024-03-01', '2027-01-01']) {
      for (const period of ['7d', '30d', '90d'] as const) {
        const start = periodStart(period, today);
        expect(start).not.toBeNull();
        if (start !== null) expect(daysBetween(start, today) + 1).toBe(periodDays(period));
      }
    }
  });

  it('n’a pas de borne pour tout l’historique', () => {
    expect(periodStart('all', '2026-12-03')).toBeNull();
  });
});
