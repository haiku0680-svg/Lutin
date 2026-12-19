import { describe, expect, it } from 'vitest';
import type { TokenUsage } from '@/api/types';
import { cacheUsage, roundPercents, tokenBreakdown } from '@/features/dashboard/token-shares';
import { totalTokens } from '@/lib/format';

/** Ordres de grandeur relevés sur un vrai historique : le cache relu écrase tout le reste. */
const HEAVY: TokenUsage = {
  input: 13_900_000,
  output: 4_700_000,
  reasoning: 1_600_000,
  cache: { read: 1_217_000_000, write: 33_100_000 },
};

const NOTHING: TokenUsage = { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } };

const sum = (values: readonly number[]): number => values.reduce((total, value) => total + value, 0);

describe('roundPercents', () => {
  it('arrondit sans perdre ni gagner de point', () => {
    expect(roundPercents([1, 1, 1])).toEqual([34, 33, 33]);
    expect(roundPercents([50, 50])).toEqual([50, 50]);
    expect(roundPercents([13.9, 4.7, 1.6, 33.1])).toEqual([26, 9, 3, 62]);
  });

  it('donne le point manquant au plus fort reste, le premier en cas d’égalité', () => {
    expect(roundPercents([999, 1])).toEqual([100, 0]);
    expect(roundPercents([1, 1, 1, 1, 1, 1])).toEqual([17, 17, 17, 17, 16, 16]);
  });

  it('fait toujours 100 dès qu’il y a quelque chose à répartir', () => {
    const samples = [[7], [1, 2], [3, 3, 3, 1], [0.2, 0.3, 99.5], [1, 0, 0, 0], [123456, 7, 890, 12], [1e-9, 1e9]];
    for (const sample of samples) expect(sum(roundPercents(sample))).toBe(100);
  });

  it('donne des zéros quand il n’y a rien à répartir', () => {
    expect(roundPercents([0, 0, 0])).toEqual([0, 0, 0]);
    expect(roundPercents([])).toEqual([]);
  });

  it('compte pour rien les valeurs négatives ou non finies', () => {
    expect(roundPercents([-5, Number.NaN, 10])).toEqual([0, 0, 100]);
    expect(roundPercents([Number.POSITIVE_INFINITY, 10])).toEqual([0, 100]);
  });
});

describe('tokenBreakdown', () => {
  it('répartit entrée, sortie, réflexion et cache écrit, dans cet ordre', () => {
    const { segments } = tokenBreakdown(HEAVY);
    expect(segments.map((segment) => segment.kind)).toEqual(['input', 'output', 'reasoning', 'cacheWrite']);
    expect(segments.map((segment) => segment.label)).toEqual(['Entrée', 'Sortie', 'Réflexion', 'Cache écrit']);
    expect(segments.map((segment) => segment.tokens)).toEqual([13_900_000, 4_700_000, 1_600_000, 33_100_000]);
    expect(segments.map((segment) => segment.percent)).toEqual([26, 9, 3, 62]);
  });

  it('laisse les lectures de cache hors du total, comme le reste de l’app', () => {
    const { total } = tokenBreakdown(HEAVY);
    expect(total).toBe(53_300_000);
    expect(total).toBe(totalTokens(HEAVY));
  });

  it('donne des parts dont la somme vaut un', () => {
    const { segments } = tokenBreakdown(HEAVY);
    expect(sum(segments.map((segment) => segment.share))).toBeCloseTo(1, 10);
    expect(segments[0]?.share).toBeCloseTo(13.9 / 53.3, 10);
  });

  it('garde les quatre segments, à zéro, quand aucun jeton n’a été compté', () => {
    const { total, segments } = tokenBreakdown(NOTHING);
    expect(total).toBe(0);
    expect(segments).toHaveLength(4);
    for (const segment of segments) {
      expect(segment.share).toBe(0);
      expect(segment.percent).toBe(0);
    }
  });

  it('garde à zéro pour cent une part réelle mais infime, sans fausser les autres', () => {
    const { segments } = tokenBreakdown({ input: 1, output: 999_999, reasoning: 0, cache: { read: 0, write: 0 } });
    expect(segments[0]?.tokens).toBe(1);
    expect(segments[0]?.percent).toBe(0);
    expect(segments[1]?.percent).toBe(100);
  });
});

describe('cacheUsage', () => {
  it('rapporte le cache relu au contexte envoyé (entrée, cache écrit, cache relu)', () => {
    const usage = cacheUsage({ input: 100, output: 7000, reasoning: 300, cache: { read: 850, write: 50 } });
    expect(usage).toEqual({ read: 850, context: 1000, share: 0.85 });
  });

  it('retrouve la part écrasante du cache sur un vrai historique', () => {
    const usage = cacheUsage(HEAVY);
    expect(usage.read).toBe(1_217_000_000);
    expect(usage.share).toBeGreaterThan(0.96);
    expect(usage.share).toBeLessThan(0.97);
  });

  it('vaut zéro sans lecture de cache, et n’a pas de part sans contexte', () => {
    expect(cacheUsage({ input: 100, output: 5, reasoning: 0, cache: { read: 0, write: 0 } }).share).toBe(0);
    expect(cacheUsage(NOTHING)).toEqual({ read: 0, context: 0, share: null });
  });
});
