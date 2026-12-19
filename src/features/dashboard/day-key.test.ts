/**
 * Tests de `day-key.ts`. Les instants sont construits en heure locale : aucune assertion
 * ne dépend de l'horloge ni du fuseau horaire de la machine.
 */
import { describe, expect, it } from 'vitest';
import {
  addDays,
  clampDay,
  dayParts,
  daysBetween,
  isDayKey,
  localDayKey,
  localMidnight,
  startOfWeek,
  weekdayIndex,
} from '@/features/dashboard/day-key';

describe('isDayKey', () => {
  it('accepte un jour qui existe', () => {
    expect(isDayKey('2026-12-03')).toBe(true);
    expect(isDayKey('2024-02-29')).toBe(true);
    expect(isDayKey('2026-01-01')).toBe(true);
  });

  it('refuse un jour qui n’existe pas', () => {
    expect(isDayKey('2026-02-29')).toBe(false);
    expect(isDayKey('2026-02-31')).toBe(false);
    expect(isDayKey('2026-04-31')).toBe(false);
    expect(isDayKey('2026-13-01')).toBe(false);
    expect(isDayKey('2026-00-10')).toBe(false);
    expect(isDayKey('2026-05-00')).toBe(false);
  });

  it('refuse ce qui n’a pas la forme AAAA-MM-JJ', () => {
    expect(isDayKey('2026-1-3')).toBe(false);
    expect(isDayKey('03/12/2026')).toBe(false);
    expect(isDayKey('2026-12-03T10:00:00Z')).toBe(false);
    expect(isDayKey(' 2026-12-03')).toBe(false);
    expect(isDayKey('')).toBe(false);
    expect(isDayKey(20261203)).toBe(false);
    expect(isDayKey(null)).toBe(false);
    expect(isDayKey(undefined)).toBe(false);
  });

  it('ne décale pas les années à deux chiffres vers le XXe siècle', () => {
    expect(isDayKey('0099-03-01')).toBe(true);
    expect(dayParts('0099-03-01')).toEqual({ year: 99, month: 3, day: 1 });
    expect(addDays('0099-12-31', 1)).toBe('0100-01-01');
  });
});

describe('dayParts', () => {
  it('rend l’année, le mois de 1 à 12 et le jour', () => {
    expect(dayParts('2026-12-03')).toEqual({ year: 2026, month: 12, day: 3 });
    expect(dayParts('2026-01-31')).toEqual({ year: 2026, month: 1, day: 31 });
  });
});

describe('addDays', () => {
  it('avance, recule, ou ne bouge pas', () => {
    expect(addDays('2026-12-03', 1)).toBe('2026-12-04');
    expect(addDays('2026-12-03', -1)).toBe('2026-12-02');
    expect(addDays('2026-12-03', 0)).toBe('2026-12-03');
    expect(addDays('2026-12-03', -29)).toBe('2026-11-04');
  });

  it('franchit les mois et les années', () => {
    expect(addDays('2026-11-30', 1)).toBe('2026-12-01');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2027-01-01', -1)).toBe('2026-12-31');
  });

  it('tient compte des années bissextiles', () => {
    expect(addDays('2024-02-28', 1)).toBe('2024-02-29');
    expect(addDays('2024-02-29', 1)).toBe('2024-03-01');
    expect(addDays('2026-02-28', 1)).toBe('2026-03-01');
    expect(addDays('2024-03-01', -366)).toBe('2023-03-01');
  });

  it('ne dérive pas aux changements d’heure', () => {
    // En heure locale européenne, le 29 mars 2026 dure 23 h et le 25 octobre 25 h.
    expect(addDays('2026-03-28', 1)).toBe('2026-03-29');
    expect(addDays('2026-03-29', 1)).toBe('2026-03-30');
    expect(addDays('2026-10-25', 1)).toBe('2026-10-26');
    expect(addDays('2026-03-01', 31)).toBe('2026-04-01');
    expect(addDays('2026-10-01', 31)).toBe('2026-11-01');
  });

  it('arrondit un nombre de jours fractionnaire', () => {
    expect(addDays('2026-12-03', 1.4)).toBe('2026-12-04');
  });
});

describe('daysBetween', () => {
  it('compte les jours d’un jour à un autre, dans les deux sens', () => {
    expect(daysBetween('2026-12-01', '2026-12-03')).toBe(2);
    expect(daysBetween('2026-12-03', '2026-12-01')).toBe(-2);
    expect(daysBetween('2026-12-03', '2026-12-03')).toBe(0);
  });

  it('compte 365 ou 366 jours pour une année', () => {
    expect(daysBetween('2026-01-01', '2027-01-01')).toBe(365);
    expect(daysBetween('2024-01-01', '2025-01-01')).toBe(366);
  });

  it('est l’inverse de addDays', () => {
    for (const amount of [-400, -31, -1, 0, 1, 28, 365, 1000]) {
      expect(daysBetween('2026-12-03', addDays('2026-12-03', amount))).toBe(amount);
    }
  });
});

describe('weekdayIndex et startOfWeek', () => {
  it('numérote la semaine du lundi (0) au dimanche (6)', () => {
    expect(weekdayIndex('2026-11-30')).toBe(0);
    expect(weekdayIndex('2026-12-03')).toBe(3);
    expect(weekdayIndex('2026-12-06')).toBe(6);
    expect(weekdayIndex('2026-01-01')).toBe(3);
  });

  it('ramène chaque jour au lundi de sa semaine', () => {
    expect(startOfWeek('2026-11-30')).toBe('2026-11-30');
    expect(startOfWeek('2026-12-03')).toBe('2026-11-30');
    expect(startOfWeek('2026-12-06')).toBe('2026-11-30');
    expect(startOfWeek('2026-12-07')).toBe('2026-12-07');
  });

  it('remonte dans l’année précédente quand la semaine la chevauche', () => {
    expect(startOfWeek('2027-01-01')).toBe('2026-12-28');
  });
});

describe('clampDay', () => {
  it('ramène un jour dans l’intervalle', () => {
    expect(clampDay('2026-11-01', '2026-11-23', '2026-12-03')).toBe('2026-11-23');
    expect(clampDay('2026-12-25', '2026-11-23', '2026-12-03')).toBe('2026-12-03');
    expect(clampDay('2026-11-27', '2026-11-23', '2026-12-03')).toBe('2026-11-27');
  });
});

describe('localDayKey et localMidnight', () => {
  it('donne le jour civil local d’un instant, du premier au dernier moment du jour', () => {
    expect(localDayKey(new Date(2026, 11, 3, 0, 0, 0).getTime())).toBe('2026-12-03');
    expect(localDayKey(new Date(2026, 11, 3, 23, 59, 59).getTime())).toBe('2026-12-03');
    expect(localDayKey(new Date(2026, 0, 5, 12).getTime())).toBe('2026-01-05');
  });

  it('donne le premier instant du jour local', () => {
    const midnight = localMidnight('2026-12-03');
    expect(midnight).toBe(new Date(2026, 11, 3).getTime());
    expect(localDayKey(midnight)).toBe('2026-12-03');
    expect(localDayKey(midnight - 1)).toBe('2026-12-02');
  });

  it('fait l’aller-retour, y compris les jours de changement d’heure', () => {
    for (const key of ['2026-01-01', '2026-03-29', '2026-10-25', '2024-02-29', '2026-12-31']) {
      expect(localDayKey(localMidnight(key))).toBe(key);
    }
  });
});
