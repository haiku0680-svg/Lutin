/**
 * Tests de `format.ts`. Les dates sont construites en heure locale autour d'un « maintenant »
 * fixe : aucune assertion ne dépend de l'horloge ni du fuseau horaire de la machine.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ModelRef, TokenUsage } from '@/api/types';
import {
  DAY_BUCKET_LABELS,
  dayBucket,
  formatBytes,
  formatCompact,
  formatCost,
  formatDateTime,
  formatDuration,
  formatElapsed,
  formatInteger,
  formatModelRef,
  formatRelativeDay,
  formatTime,
  plural,
  totalTokens,
} from '@/lib/format';

/** Intl sépare milliers et unités par des espaces insécables (U+00A0, U+202F) : on compare en espaces simples. */
function plain(text: string): string {
  return text.replace(/[\u00a0\u202f]/g, ' ');
}

/** Horodatage en heure locale ; comme pour `Date`, `monthIndex` va de 0 (janvier) à 11 (décembre). */
function at(year: number, monthIndex: number, day: number, hour = 0, minute = 0): number {
  return new Date(year, monthIndex, day, hour, minute).getTime();
}

/** Gèle un objet et tout ce qu'il contient : la moindre écriture lèverait une `TypeError`. */
function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null) {
    for (const nested of Object.values(value) as unknown[]) deepFreeze(nested);
    Object.freeze(value);
  }
  return value;
}

function makeUsage(
  counts: Partial<Omit<TokenUsage, 'cache'>> = {},
  cache: Partial<TokenUsage['cache']> = {},
): TokenUsage {
  return { input: 0, output: 0, reasoning: 0, ...counts, cache: { read: 0, write: 0, ...cache } };
}

/** Comme sur le serveur, l'identifiant ne contient pas le fournisseur : celui-ci a son propre champ. */
function makeModel(overrides: Partial<ModelRef> = {}): ModelRef {
  return { id: 'claude-sonnet-4-6', providerID: 'anthropic', ...overrides };
}

const JANUARY = 0;
const FEBRUARY = 1;
const AUGUST = 7;
const NOVEMBER = 10;
const DECEMBER = 11;

/** Jeudi 3 décembre 2026 à 14:32 : le « maintenant » de tous les tests de dates. */
const NOW = at(2026, DECEMBER, 3, 14, 32);

const WEEKDAYS = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];

/**
 * Groupe chronologique que suppose un libellé de `formatRelativeDay` : une heure pour
 * aujourd'hui, « hier », un jour de la semaine, sinon une date courte. Tout autre libellé
 * lève une erreur, pour qu'un format imprévu ne passe pas pour une date ancienne.
 */
function bucketOfRelativeDay(label: string): ReturnType<typeof dayBucket> {
  if (/^\d{2}:\d{2}$/.test(label)) return 'today';
  if (label === 'hier') return 'yesterday';
  if (WEEKDAYS.includes(label)) return 'week';
  if (/^\d{1,2} \S+$/.test(plain(label))) return 'older';
  throw new Error(`Libellé de date relative inattendu : « ${label} »`);
}

describe('formatInteger', () => {
  it.each<[number, string]>([
    [0, '0'],
    [7, '7'],
    [999, '999'],
    [1000, '1 000'],
    [1234, '1 234'],
    [1_234_567, '1 234 567'],
  ])('sépare les milliers par une espace : %s → « %s »', (value, expected) => {
    expect(plain(formatInteger(value))).toBe(expected);
  });

  it("arrondit à l'entier le plus proche", () => {
    expect(plain(formatInteger(1234.4))).toBe('1 234');
    expect(plain(formatInteger(1234.6))).toBe('1 235');
    expect(formatInteger(0.4)).toBe('0');
  });
});

describe('formatCompact', () => {
  it.each<[number, string]>([
    [0, '0'],
    [999, '999'],
    [1000, '1 k'],
    [1234, '1,2 k'],
    [45_600, '45,6 k'],
    [1_500_000, '1,5 M'],
    [13_036_311, '13 M'],
    [2_500_000_000, '2,5 Md'],
  ])("ne garde que l'ordre de grandeur : %s → « %s »", (value, expected) => {
    expect(plain(formatCompact(value))).toBe(expected);
  });
});

describe('totalTokens', () => {
  it("additionne l'entrée, la sortie, le raisonnement et les écritures de cache", () => {
    expect(totalTokens(makeUsage({ input: 1200, output: 340, reasoning: 56 }, { write: 78 }))).toBe(1674);
  });

  it.each<[string, TokenUsage]>([
    ['input', makeUsage({ input: 7 })],
    ['output', makeUsage({ output: 7 })],
    ['reasoning', makeUsage({ reasoning: 7 })],
    ['cache.write', makeUsage({}, { write: 7 })],
  ])('compte les jetons de « %s »', (_field, usage) => {
    expect(totalTokens(usage)).toBe(7);
  });

  it('ne compte pas les lectures de cache', () => {
    const counts = { input: 10, output: 20, reasoning: 30 };
    expect(totalTokens(makeUsage(counts, { write: 40, read: 1_000_000 }))).toBe(100);
    expect(totalTokens(makeUsage({}, { read: 5000 }))).toBe(0);
  });

  it("ne modifie pas l'usage reçu", () => {
    const usage = deepFreeze(makeUsage({ input: 1, output: 2, reasoning: 3 }, { read: 4, write: 5 }));
    expect(totalTokens(usage)).toBe(11);
  });
});

describe('formatCost', () => {
  it('affiche « 0 $ » pour un coût nul', () => {
    expect(formatCost(0)).toBe('0 $');
  });

  it.each([0.000_01, 0.004, 0.009_9])('affiche « < 0,01 $ » pour un montant infime (%s)', (dollars) => {
    expect(formatCost(dollars)).toBe('< 0,01 $');
  });

  it.each<[number, string]>([
    [0.01, '0,01 $'],
    [0.05, '0,05 $'],
    [0.5, '0,50 $'],
    [1, '1,00 $'],
    [1.234, '1,23 $'],
    [9.99, '9,99 $'],
  ])('montre deux décimales en dessous de 10 $ : %s → « %s »', (dollars, expected) => {
    expect(plain(formatCost(dollars))).toBe(expected);
  });

  it.each<[number, string]>([
    [10, '10,0 $'],
    [12.34, '12,3 $'],
    [42, '42,0 $'],
    [99.9, '99,9 $'],
  ])('montre une décimale de 10 $ à moins de 100 $ : %s → « %s »', (dollars, expected) => {
    expect(plain(formatCost(dollars))).toBe(expected);
  });

  it.each<[number, string]>([
    [100, '100 $'],
    [123.4, '123 $'],
    [1234.56, '1 235 $'],
  ])('ne montre plus de décimales à partir de 100 $ : %s → « %s »', (dollars, expected) => {
    expect(plain(formatCost(dollars))).toBe(expected);
  });

  it("absorbe l'imprécision binaire d'une somme de coûts", () => {
    expect(plain(formatCost(0.1 + 0.2))).toBe('0,30 $');
  });
});

describe('formatDuration', () => {
  it.each<[number, string]>([
    [0, '0 ms'],
    [1, '1 ms'],
    [850, '850 ms'],
    [999, '999 ms'],
  ])('reste en millisecondes sous la seconde : %s → « %s »', (milliseconds, expected) => {
    expect(plain(formatDuration(milliseconds))).toBe(expected);
  });

  it('arrondit les fractions de milliseconde', () => {
    expect(plain(formatDuration(12.4))).toBe('12 ms');
    expect(plain(formatDuration(12.6))).toBe('13 ms');
    expect(plain(formatDuration(0.2))).toBe('0 ms');
  });

  it("n'affiche jamais « 1000 ms » : à une demi-milliseconde de la seconde, c'est déjà « 1 s »", () => {
    // Une médiane de durées (`durationP50`) n'est pas forcément un nombre entier de millisecondes.
    expect(plain(formatDuration(999.4))).toBe('999 ms');
    expect(plain(formatDuration(999.5))).toBe('1 s');
    expect(plain(formatDuration(999.99))).toBe('1 s');
  });

  it.each<[number, string]>([
    [1000, '1 s'],
    [1500, '1,5 s'],
    [4200, '4,2 s'],
    [4230, '4,2 s'],
    [4260, '4,3 s'],
    [9900, '9,9 s'],
  ])('montre une décimale, à la française, sous dix secondes : %s → « %s »', (milliseconds, expected) => {
    expect(plain(formatDuration(milliseconds))).toBe(expected);
  });

  it.each<[number, string]>([
    [10_000, '10 s'],
    [10_400, '10 s'],
    [12_400, '12 s'],
    [12_600, '13 s'],
    [45_000, '45 s'],
    [59_000, '59 s'],
  ])('arrondit à la seconde entre dix secondes et une minute : %s → « %s »', (milliseconds, expected) => {
    expect(plain(formatDuration(milliseconds))).toBe(expected);
  });

  it.each<[number, string]>([
    [60_000, '1 min 00 s'],
    [61_000, '1 min 01 s'],
    [192_000, '3 min 12 s'],
    [192_400, '3 min 12 s'],
    [192_600, '3 min 13 s'],
    [3_599_000, '59 min 59 s'],
  ])('passe en minutes, secondes sur deux chiffres : %s → « %s »', (milliseconds, expected) => {
    expect(plain(formatDuration(milliseconds))).toBe(expected);
  });

  it.each<[number, string]>([
    [3_600_000, '1 h 00'],
    [3_840_000, '1 h 04'],
    [5_400_000, '1 h 30'],
    [7_199_000, '1 h 59'],
    [36_000_000, '10 h 00'],
  ])('passe en heures, minutes sur deux chiffres : %s → « %s »', (milliseconds, expected) => {
    expect(plain(formatDuration(milliseconds))).toBe(expected);
  });

  it.each<[string, number]>([
    ['une durée négative', -1],
    ['NaN', Number.NaN],
    ['+Infinity', Number.POSITIVE_INFINITY],
    ['-Infinity', Number.NEGATIVE_INFINITY],
  ])('affiche un tiret pour %s', (_label, milliseconds) => {
    expect(formatDuration(milliseconds)).toBe('—');
  });

  it("n'affiche jamais « 60 s » à une demi-seconde d'un changement d'unité", () => {
    // 59,5 s ; 59,999 s ; 1 min 59,5 s ; 59 min 59,5 s. La durée est arrondie avant le choix de
    // l'unité : la retenue passe à l'unité supérieure, au lieu de « 60 s » ou de « 1 min 60 s ».
    const carried: [milliseconds: number, expected: string][] = [
      [59_500, '1 min 00 s'],
      [59_999, '1 min 00 s'],
      [119_500, '2 min 00 s'],
      [3_599_500, '1 h 00'],
    ];
    for (const [milliseconds, expected] of carried) {
      expect(plain(formatDuration(milliseconds)), `${milliseconds} ms`).toBe(expected);
    }
  });
});

describe('formatElapsed', () => {
  it.each<[number, string]>([
    [0, '0:00'],
    [7000, '0:07'],
    [59_000, '0:59'],
    [60_000, '1:00'],
    [65_000, '1:05'],
    [760_000, '12:40'],
  ])('affiche minutes et secondes : %s ms → « %s »', (milliseconds, expected) => {
    expect(formatElapsed(milliseconds)).toBe(expected);
  });

  it("n'affiche que les secondes entièrement écoulées", () => {
    expect(formatElapsed(999)).toBe('0:00');
    expect(formatElapsed(7999)).toBe('0:07');
    expect(formatElapsed(59_999)).toBe('0:59');
  });

  it('garde toujours les secondes entre 00 et 59', () => {
    for (let milliseconds = 0; milliseconds <= 180_000; milliseconds += 250) {
      expect(formatElapsed(milliseconds), `${milliseconds} ms`).toMatch(/^\d+:[0-5]\d$/);
    }
  });

  it('ramène une durée négative à zéro (horloges désynchronisées)', () => {
    expect(formatElapsed(-1)).toBe('0:00');
    expect(formatElapsed(-90_000)).toBe('0:00');
  });

  it("ne repart pas de zéro au bout d'une heure : les minutes se cumulent", () => {
    expect(formatElapsed(3_599_000)).toBe('59:59');
    expect(formatElapsed(3_600_000)).toBe('60:00');
    expect(formatElapsed(3_661_000)).toBe('61:01');
  });
});

describe('formatTime', () => {
  it.each<[number, number, string]>([
    [14, 32, '14:32'],
    [9, 7, '09:07'],
    [0, 0, '00:00'],
    [23, 59, '23:59'],
  ])("affiche l'heure locale sur 24 heures et deux chiffres : %s h %s → « %s »", (hour, minute, expected) => {
    expect(formatTime(at(2026, DECEMBER, 3, hour, minute))).toBe(expected);
  });
});

describe('formatRelativeDay', () => {
  it("affiche l'heure pour un horodatage du jour même", () => {
    expect(formatRelativeDay(NOW, NOW)).toBe('14:32');
    expect(formatRelativeDay(at(2026, DECEMBER, 3, 9, 7), NOW)).toBe('09:07');
    expect(formatRelativeDay(at(2026, DECEMBER, 3, 0, 0), NOW)).toBe('00:00');
  });

  it("affiche « hier » pour la veille, quelle que soit l'heure", () => {
    expect(formatRelativeDay(at(2026, DECEMBER, 2, 0, 0), NOW)).toBe('hier');
    expect(formatRelativeDay(at(2026, DECEMBER, 2, 14, 32), NOW)).toBe('hier');
    expect(formatRelativeDay(at(2026, DECEMBER, 2, 23, 59), NOW)).toBe('hier');
  });

  it.each<[number, string]>([
    [2, 'mardi'],
    [3, 'lundi'],
    [4, 'dimanche'],
    [5, 'samedi'],
    [6, 'vendredi'],
  ])('nomme le jour de la semaine il y a %s jours : « %s »', (daysAgo, expected) => {
    expect(formatRelativeDay(at(2026, DECEMBER, 3 - daysAgo, 0, 0), NOW)).toBe(expected);
    expect(formatRelativeDay(at(2026, DECEMBER, 3 - daysAgo, 23, 59), NOW)).toBe(expected);
  });

  it('affiche une date courte à partir de sept jours', () => {
    // Sept jours plus tôt, c'était aussi un jeudi : « jeudi » serait ambigu.
    expect(plain(formatRelativeDay(at(2026, DECEMBER, 3 - 7, 23, 59), NOW))).toBe('26 nov.');
    expect(plain(formatRelativeDay(at(2026, NOVEMBER, 3, 8, 0), NOW))).toBe('3 nov.');
    expect(plain(formatRelativeDay(at(2026, AUGUST, 15, 8, 0), NOW))).toBe('15 août');
    expect(plain(formatRelativeDay(at(2025, DECEMBER, 3, 8, 0), NOW))).toBe('3 déc.');
  });

  it('raisonne en jours calendaires, pas en tranches de 24 heures', () => {
    const justAfterMidnight = at(2026, DECEMBER, 3, 0, 5);
    expect(formatRelativeDay(at(2026, DECEMBER, 2, 23, 55), justAfterMidnight)).toBe('hier');
    expect(formatRelativeDay(at(2026, DECEMBER, 3, 0, 1), justAfterMidnight)).toBe('00:01');

    const justBeforeMidnight = at(2026, DECEMBER, 3, 23, 59);
    expect(formatRelativeDay(at(2026, DECEMBER, 3, 0, 0), justBeforeMidnight)).toBe('00:00');
    expect(formatRelativeDay(at(2026, DECEMBER, 2, 23, 59), justBeforeMidnight)).toBe('hier');
  });

  it("franchit les changements de mois et d'année", () => {
    const newYear = at(2027, JANUARY, 1, 0, 30);
    expect(formatRelativeDay(at(2026, DECEMBER, 31, 23, 45), newYear)).toBe('hier');
    expect(plain(formatRelativeDay(at(2026, DECEMBER, 25, 12, 0), newYear))).toBe('25 déc.');
  });

  it("traite un horodatage dans le futur comme le jour même : l'heure seule", () => {
    expect(formatRelativeDay(at(2026, DECEMBER, 3, 18, 45), NOW)).toBe('18:45');
    expect(formatRelativeDay(at(2026, DECEMBER, 4, 0, 1), at(2026, DECEMBER, 3, 23, 59))).toBe('00:01');
    expect(formatRelativeDay(at(2026, DECEMBER, 10, 8, 0), NOW)).toBe('08:00');
  });

  it('découpe le temps aux mêmes frontières que dayBucket', () => {
    for (let daysAgo = -2; daysAgo <= 15; daysAgo += 1) {
      for (const [hour, minute] of [
        [0, 0],
        [12, 0],
        [23, 59],
      ] as const) {
        const timestamp = at(2026, DECEMBER, 3 - daysAgo, hour, minute);
        const context = `il y a ${daysAgo} j, à ${hour} h ${minute}`;
        expect(bucketOfRelativeDay(formatRelativeDay(timestamp, NOW)), context).toBe(dayBucket(timestamp, NOW));
      }
    }
  });
});

describe('dayBucket', () => {
  it('range dans « today » tout horodatage du jour, de 00:00 à 23:59', () => {
    expect(dayBucket(NOW, NOW)).toBe('today');
    expect(dayBucket(at(2026, DECEMBER, 3, 0, 0), NOW)).toBe('today');
    expect(dayBucket(at(2026, DECEMBER, 3, 23, 59), NOW)).toBe('today');
  });

  it('range la veille dans « yesterday »', () => {
    expect(dayBucket(at(2026, DECEMBER, 2, 0, 0), NOW)).toBe('yesterday');
    expect(dayBucket(at(2026, DECEMBER, 2, 23, 59), NOW)).toBe('yesterday');
  });

  it('range dans « week » de deux à six jours en arrière', () => {
    expect(dayBucket(at(2026, DECEMBER, 1, 23, 59), NOW)).toBe('week');
    expect(dayBucket(at(2026, NOVEMBER, 29, 12, 0), NOW)).toBe('week');
    expect(dayBucket(at(2026, NOVEMBER, 27, 0, 0), NOW)).toBe('week');
  });

  it('range dans « older » à partir de sept jours', () => {
    expect(dayBucket(at(2026, NOVEMBER, 26, 23, 59), NOW)).toBe('older');
    expect(dayBucket(at(2026, JANUARY, 1, 12, 0), NOW)).toBe('older');
    expect(dayBucket(at(2019, DECEMBER, 3, 14, 32), NOW)).toBe('older');
    expect(dayBucket(0, NOW)).toBe('older');
  });

  it('bascule à minuit, pas au bout de 24 heures', () => {
    const midnight = at(2026, DECEMBER, 3, 0, 0);
    expect(dayBucket(at(2026, DECEMBER, 2, 23, 59), midnight)).toBe('yesterday');
    expect(dayBucket(midnight, midnight)).toBe('today');

    const justBeforeMidnight = at(2026, DECEMBER, 3, 23, 59);
    expect(dayBucket(at(2026, DECEMBER, 3, 0, 0), justBeforeMidnight)).toBe('today');
    expect(dayBucket(at(2026, DECEMBER, 2, 23, 59), justBeforeMidnight)).toBe('yesterday');
  });

  it("franchit les changements de mois et d'année", () => {
    const newYear = at(2027, JANUARY, 1, 0, 30);
    expect(dayBucket(at(2026, DECEMBER, 31, 23, 45), newYear)).toBe('yesterday');
    expect(dayBucket(at(2026, DECEMBER, 27, 12, 0), newYear)).toBe('week');
    expect(dayBucket(at(2026, DECEMBER, 25, 12, 0), newYear)).toBe('older');
  });

  it('range un horodatage dans le futur dans « today »', () => {
    expect(dayBucket(at(2026, DECEMBER, 3, 18, 45), NOW)).toBe('today');
    expect(dayBucket(at(2026, DECEMBER, 4, 0, 1), at(2026, DECEMBER, 3, 23, 59))).toBe('today');
    expect(dayBucket(at(2027, JANUARY, 15, 8, 0), NOW)).toBe('today');
  });
});

describe("formatRelativeDay et dayBucket aux changements d'heure", () => {
  /** Première minute du jour n° `day` de 2026 : `Date` reporte le dépassement du quantième sur les mois suivants. */
  function firstMinute(day: number): number {
    return at(2026, JANUARY, day, 0, 0);
  }

  /**
   * Dernière minute du jour n° `day`. On ne demande pas « 23:59 » : là où l'heure d'été commence
   * à 23 h (Groenland), cette heure n'existe pas ce jour-là et `Date` la reporterait au lendemain.
   */
  function lastMinute(day: number): number {
    return firstMinute(day + 1) - 60_000;
  }

  it('comptent en jours calendaires même quand une journée dure 23 h ou 25 h', () => {
    const misfiled: string[] = [];
    for (let day = 1; day <= 365; day += 1) {
      const checks: [timestamp: number, now: number, expected: ReturnType<typeof dayBucket>][] = [
        [firstMinute(day), lastMinute(day), 'today'],
        [firstMinute(day - 1), lastMinute(day), 'yesterday'],
        [lastMinute(day - 1), firstMinute(day), 'yesterday'],
        [lastMinute(day - 2), firstMinute(day), 'week'],
        [firstMinute(day - 6), lastMinute(day), 'week'],
        [lastMinute(day - 7), firstMinute(day), 'older'],
      ];
      for (const [timestamp, now, expected] of checks) {
        const bucket = dayBucket(timestamp, now);
        const label = formatRelativeDay(timestamp, now);
        if (bucket !== expected || bucketOfRelativeDay(label) !== expected) {
          const seen = `${new Date(timestamp).toString()} vu le ${new Date(now).toString()}`;
          misfiled.push(`${seen} : ${bucket} et « ${label} » au lieu de ${expected}`);
        }
      }
    }
    expect(misfiled).toEqual([]);
  });
});

describe('formatRelativeDay et dayBucket sans « maintenant » explicite', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("se repèrent sur l'horloge système", () => {
    expect(formatRelativeDay(at(2026, DECEMBER, 3, 9, 7))).toBe('09:07');
    expect(formatRelativeDay(at(2026, DECEMBER, 2, 18, 0))).toBe('hier');
    expect(formatRelativeDay(at(2026, DECEMBER, 1, 18, 0))).toBe('mardi');
    expect(dayBucket(at(2026, DECEMBER, 3, 9, 7))).toBe('today');
    expect(dayBucket(at(2026, DECEMBER, 2, 18, 0))).toBe('yesterday');
    expect(dayBucket(at(2026, NOVEMBER, 20, 18, 0))).toBe('older');
  });

  it("relisent l'horloge à chaque appel : le même horodatage vieillit quand le jour change", () => {
    const timestamp = at(2026, DECEMBER, 3, 9, 7);
    expect(dayBucket(timestamp)).toBe('today');
    expect(formatRelativeDay(timestamp)).toBe('09:07');

    vi.setSystemTime(at(2026, DECEMBER, 4, 0, 1));
    expect(dayBucket(timestamp)).toBe('yesterday');
    expect(formatRelativeDay(timestamp)).toBe('hier');
  });
});

describe('DAY_BUCKET_LABELS', () => {
  it('donne un intitulé français à chaque groupe', () => {
    expect(DAY_BUCKET_LABELS).toEqual({
      today: "Aujourd'hui",
      yesterday: 'Hier',
      week: 'Cette semaine',
      older: 'Plus ancien',
    });
  });
});

describe('formatDateTime', () => {
  it.each<[string, number]>([
    ['3 décembre 2026 à 14:32', at(2026, DECEMBER, 3, 14, 32)],
    ['9 février 2026 à 09:05', at(2026, FEBRUARY, 9, 9, 5)],
    ['15 août 2026 à 23:59', at(2026, AUGUST, 15, 23, 59)],
    ['31 décembre 2025 à 00:00', at(2025, DECEMBER, 31, 0, 0)],
  ])("écrit la date en toutes lettres, puis l'heure : « %s »", (expected, timestamp) => {
    expect(plain(formatDateTime(timestamp))).toBe(expected);
  });
});

describe('formatModelRef', () => {
  it("renvoie « modèle par défaut » en l'absence de référence", () => {
    expect(formatModelRef(undefined)).toBe('modèle par défaut');
  });

  it("écrit le fournisseur puis l'identifiant quand il n'y a pas de variante", () => {
    expect(formatModelRef(makeModel())).toBe('anthropic/claude-sonnet-4-6');
  });

  it('distingue un même identifiant proposé par deux fournisseurs', () => {
    expect(formatModelRef(makeModel({ id: 'gpt-5', providerID: 'openai' }))).toBe('openai/gpt-5');
    expect(formatModelRef(makeModel({ id: 'gpt-5', providerID: 'opencode' }))).toBe('opencode/gpt-5');
  });

  it("n'invente pas de « / » quand le fournisseur est vide (modèle encore inconnu)", () => {
    expect(formatModelRef({ id: '', providerID: '' })).toBe('');
  });

  it('passe sous silence la variante « default »', () => {
    expect(formatModelRef(makeModel({ variant: 'default' }))).toBe('anthropic/claude-sonnet-4-6');
  });

  it("ajoute une variante nommée après l'identifiant", () => {
    expect(formatModelRef(makeModel({ variant: 'max' }))).toBe('anthropic/claude-sonnet-4-6 · max');
    expect(formatModelRef(makeModel({ id: 'gpt-5', providerID: 'openai', variant: 'high' }))).toBe(
      'openai/gpt-5 · high',
    );
  });

  it('ignore une variante vide', () => {
    expect(formatModelRef(makeModel({ variant: '' }))).toBe('anthropic/claude-sonnet-4-6');
  });

  it('ne modifie pas la référence reçue', () => {
    const model = deepFreeze(makeModel({ variant: 'max' }));
    expect(formatModelRef(model)).toBe('anthropic/claude-sonnet-4-6 · max');
  });
});

describe('formatBytes', () => {
  it.each<[number, string]>([
    [0, '0 o'],
    [1, '1 o'],
    [512, '512 o'],
    [1023, '1023 o'],
  ])('compte en octets sous 1 024 : %s → « %s »', (bytes, expected) => {
    expect(plain(formatBytes(bytes))).toBe(expected);
  });

  it.each<[number, string]>([
    [1024, '1 ko'],
    [1300, '1,3 ko'],
    [1536, '1,5 ko'],
    [4198, '4,1 ko'],
    [512 * 1024, '512 ko'],
  ])('passe en kilooctets à partir de 1 024 octets : %s → « %s »', (bytes, expected) => {
    expect(plain(formatBytes(bytes))).toBe(expected);
  });

  it.each<[number, string]>([
    [1024 ** 2, '1 Mo'],
    [2_411_725, '2,3 Mo'],
    [150 * 1024 ** 2, '150 Mo'],
  ])('passe en mégaoctets : %s → « %s »', (bytes, expected) => {
    expect(plain(formatBytes(bytes))).toBe(expected);
  });

  it.each<[number, string]>([
    [1024 ** 3, '1 Go'],
    [2.5 * 1024 ** 3, '2,5 Go'],
  ])('passe en gigaoctets : %s → « %s »', (bytes, expected) => {
    expect(plain(formatBytes(bytes))).toBe(expected);
  });

  it("change d'unité dès que l'arrondi atteint 1 024 : jamais « 1 024 ko » ni « 1 024 Mo »", () => {
    // À un octet de l'unité suivante, l'arrondi au dixième donnerait « 1 024 » dans l'ancienne unité.
    expect(plain(formatBytes(1_048_524))).toBe('1 023,9 ko');
    expect(plain(formatBytes(1024 ** 2 - 1))).toBe('1 Mo');
    expect(plain(formatBytes(1024 ** 3 - 1))).toBe('1 Go');
  });

  it("plafonne à l'unité Go : au-delà, c'est le nombre qui grandit", () => {
    expect(plain(formatBytes(1024 ** 4))).toBe('1 024 Go');
    expect(plain(formatBytes(5 * 1024 ** 4))).toBe('5 120 Go');
  });
});

describe('plural', () => {
  it('garde le singulier pour 0 et 1, comme le veut le français', () => {
    expect(plural(0, 'fichier')).toBe('0 fichier');
    expect(plural(1, 'fichier')).toBe('1 fichier');
  });

  it('ajoute un « s » à partir de 2', () => {
    expect(plural(2, 'fichier')).toBe('2 fichiers');
    expect(plural(3, 'fichier')).toBe('3 fichiers');
  });

  it('utilise la forme plurielle fournie quand elle est irrégulière', () => {
    expect(plural(0, 'cheval', 'chevaux')).toBe('0 cheval');
    expect(plural(1, 'cheval', 'chevaux')).toBe('1 cheval');
    expect(plural(2, 'cheval', 'chevaux')).toBe('2 chevaux');
    expect(plural(4, 'fois', 'fois')).toBe('4 fois');
  });

  it('écrit le nombre comme formatInteger', () => {
    expect(plain(plural(1234, 'jeton'))).toBe('1 234 jetons');
    expect(plural(12_500, 'ligne')).toBe(`${formatInteger(12_500)} lignes`);
  });
});
