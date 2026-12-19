/**
 * Tests de `dashboard-format.ts`. Les jours civils sont formatés en UTC : aucune assertion
 * ne dépend de l'horloge ni du fuseau horaire de la machine.
 */
import { describe, expect, it } from 'vitest';
import {
  formatAverage,
  formatCount,
  formatDay,
  formatDayRange,
  formatMonth,
  formatPeriodRange,
  formatShare,
  pixelSpacing,
  WEEKDAYS,
} from '@/features/dashboard/dashboard-format';
import { addDays, weekdayIndex } from '@/features/dashboard/day-key';

/** Intl sépare milliers et unités par des espaces insécables (U+00A0, U+202F) : on compare en espaces simples. */
function plain(text: string): string {
  return text.replace(/[\u00a0\u202f]/g, ' ');
}

describe('formatDay', () => {
  it('écrit le jour en toutes lettres, en abrégé avec ou sans année', () => {
    expect(plain(formatDay('2026-12-03', 'long'))).toBe('jeudi 3 décembre 2026');
    expect(plain(formatDay('2026-12-03', 'medium'))).toBe('3 déc. 2026');
    expect(plain(formatDay('2026-12-03', 'short'))).toBe('3 déc.');
  });

  it('prend le format abrégé avec année par défaut', () => {
    expect(formatDay('2026-12-03')).toBe(formatDay('2026-12-03', 'medium'));
  });

  it('écrit « 1er » pour le premier du mois', () => {
    expect(plain(formatDay('2026-12-01', 'long'))).toBe('mardi 1er décembre 2026');
    expect(plain(formatDay('2026-12-01', 'medium'))).toBe('1er déc. 2026');
    expect(plain(formatDay('2026-12-01', 'short'))).toBe('1er déc.');
    expect(plain(formatDay('2012-06-01', 'medium'))).toBe('1er juin 2012');
  });

  it('ne transforme pas les autres jours qui finissent par 1', () => {
    expect(plain(formatDay('2026-12-11', 'medium'))).toBe('11 déc. 2026');
    expect(plain(formatDay('2026-12-21', 'long'))).toBe('lundi 21 décembre 2026');
    expect(plain(formatDay('2026-12-31', 'short'))).toBe('31 déc.');
  });

  it('nomme le bon jour de la semaine tout au long de l’année', () => {
    // Quel que soit le fuseau de la machine : un jour civil ne glisse jamais sur son voisin.
    for (let offset = 0; offset < 366; offset += 1) {
      const day = addDays('2026-01-01', offset);
      const expected = WEEKDAYS[weekdayIndex(day)]?.name ?? '';
      expect(formatDay(day, 'long').startsWith(`${expected} `)).toBe(true);
    }
  });
});

describe('formatMonth', () => {
  it('donne le nom abrégé du mois', () => {
    expect(formatMonth('2026-12-01')).toBe('déc.');
    expect(formatMonth('2026-03-15')).toBe('mars');
    expect(formatMonth('2026-01-31')).toBe('janv.');
  });
});

describe('formatDayRange', () => {
  it('n’écrit l’année qu’une fois quand elle est commune', () => {
    expect(plain(formatDayRange('2026-11-04', '2026-12-03'))).toBe('du 4 nov. au 3 déc. 2026');
  });

  it('écrit les deux années quand l’intervalle en chevauche deux', () => {
    expect(plain(formatDayRange('2025-12-05', '2026-12-03'))).toBe('du 5 déc. 2025 au 3 déc. 2026');
  });

  it('garde « 1er » aux deux bornes', () => {
    expect(plain(formatDayRange('2026-11-01', '2026-12-01'))).toBe('du 1er nov. au 1er déc. 2026');
  });
});

describe('formatPeriodRange', () => {
  it('borne une période qui a un début', () => {
    expect(plain(formatPeriodRange('2026-11-27', '2026-12-03'))).toBe('du 27 nov. au 3 déc. 2026');
  });

  it('ouvre tout l’historique sur le premier jour d’activité connu', () => {
    expect(plain(formatPeriodRange(null, '2026-12-03', '2026-11-29'))).toBe('depuis le 29 nov. 2026');
    expect(plain(formatPeriodRange(null, '2026-12-03', '2012-06-01'))).toBe('depuis le 1er juin 2012');
  });

  it('reste vague tant qu’aucune activité n’est connue', () => {
    expect(formatPeriodRange(null, '2026-12-03')).toBe('tout l’historique');
  });
});

describe('formatShare', () => {
  it('écrit un pourcentage entier', () => {
    expect(plain(formatShare(0.5))).toBe('50 %');
    expect(plain(formatShare(0.26))).toBe('26 %');
    expect(plain(formatShare(4756 / 4954))).toBe('96 %');
    expect(plain(formatShare(0.988))).toBe('99 %');
  });

  it('réserve 0 % et 100 % aux valeurs exactes', () => {
    expect(plain(formatShare(0))).toBe('0 %');
    expect(plain(formatShare(1))).toBe('100 %');
    expect(plain(formatShare(0.004))).toBe('< 1 %');
    expect(plain(formatShare(0.0099))).toBe('< 1 %');
    expect(plain(formatShare(0.996))).toBe('> 99 %');
    expect(plain(formatShare(0.99999))).toBe('> 99 %');
  });

  it('borne les valeurs hors de l’intervalle', () => {
    expect(plain(formatShare(-0.2))).toBe('0 %');
    expect(plain(formatShare(1.2))).toBe('100 %');
  });

  it('écrit un tiret quand la part n’existe pas', () => {
    expect(formatShare(null)).toBe('—');
    expect(formatShare(Number.NaN)).toBe('—');
    expect(formatShare(Number.POSITIVE_INFINITY)).toBe('—');
  });

  it('colle le signe % au nombre par une espace insécable', () => {
    expect(formatShare(0.5)).toBe('50\u00a0%');
    expect(formatShare(0.004)).toBe('<\u00a01\u00a0%');
  });
});

describe('formatAverage', () => {
  it('garde une décimale au plus, à la française', () => {
    expect(formatAverage(9.6666)).toBe('9,7');
    expect(formatAverage(12)).toBe('12');
    expect(formatAverage(12.04)).toBe('12');
    expect(formatAverage(0.25)).toBe('0,3');
  });

  it('écrit un tiret pour une moyenne impossible', () => {
    expect(formatAverage(Number.NaN)).toBe('—');
    expect(formatAverage(Number.POSITIVE_INFINITY)).toBe('—');
  });
});

describe('formatCount', () => {
  it('écrit le nombre exact tant qu’il tient dans une tuile', () => {
    expect(plain(formatCount(0))).toBe('0');
    expect(plain(formatCount(718))).toBe('718');
    expect(plain(formatCount(8926))).toBe('8 926');
    expect(plain(formatCount(99_999))).toBe('99 999');
  });

  it('abrège à partir de cent mille', () => {
    expect(plain(formatCount(100_000))).toBe('100 k');
    expect(plain(formatCount(124_600))).toBe('124,6 k');
    expect(plain(formatCount(13_900_000))).toBe('13,9 M');
  });
});

describe('WEEKDAYS', () => {
  it('va du lundi au dimanche', () => {
    expect(WEEKDAYS.map((weekday) => weekday.name)).toEqual([
      'lundi',
      'mardi',
      'mercredi',
      'jeudi',
      'vendredi',
      'samedi',
      'dimanche',
    ]);
    expect(WEEKDAYS.map((weekday) => weekday.short)).toEqual(['lun', 'mar', 'mer', 'jeu', 'ven', 'sam', 'dim']);
  });
});

describe('pixelSpacing', () => {
  it('remplace les espaces fines, que la police pixel dessine sans largeur, par des insécables pleines', () => {
    expect(pixelSpacing('9\u202f236')).toBe('9\u00a0236');
    expect(pixelSpacing('1\u2009234,5\u202f$')).toBe('1\u00a0234,5\u00a0$');
  });

  it('garde visible le séparateur des milliers des grands chiffres', () => {
    expect(pixelSpacing(formatCount(9236))).toMatch(/^9\u00a0236$/);
  });

  it('laisse intact un texte sans espace fine', () => {
    expect(pixelSpacing('55,2\u00a0M')).toBe('55,2\u00a0M');
    expect(pixelSpacing('49,4 $')).toBe('49,4 $');
  });
});
