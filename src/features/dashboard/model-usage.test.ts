import { describe, expect, it } from 'vitest';
import type { ModelUsage } from '@/api/types';
import { groupModels, isModelMetric, MODEL_METRICS, rankModels } from '@/features/dashboard/model-usage';

/** Une ligne du serveur ; les lectures de cache (ici 1000) ne doivent jamais être comptées. */
function usage(
  providerID: string,
  id: string,
  variant: string | undefined,
  steps: number,
  tokens: number,
  cost: number,
): ModelUsage {
  return {
    model: variant === undefined ? { id, providerID } : { id, providerID, variant },
    steps,
    tokens: { input: tokens, output: 0, reasoning: 0, cache: { read: 1000, write: 0 } },
    cost,
  };
}

const ROWS: ModelUsage[] = [
  usage('anthropic', 'sonnet', 'max', 10, 100, 1),
  usage('anthropic', 'sonnet', 'default', 30, 300, 2),
  usage('anthropic', 'sonnet', undefined, 5, 50, 0.5),
  usage('anthropic', 'sonnet', 'high', 20, 200, 4),
  usage('openrouter', 'sonnet', undefined, 7, 70, 0),
  usage('opencode', 'seaglass', 'default', 40, 900, 0),
];

describe('groupModels', () => {
  const groups = groupModels(ROWS);

  it('réunit les variantes d’un même modèle', () => {
    expect(groups.map((group) => group.key)).toEqual(['anthropic/sonnet', 'openrouter/sonnet', 'opencode/seaglass']);
  });

  it('additionne les étapes, les jetons et le coût du groupe', () => {
    const sonnet = groups[0];
    expect(sonnet?.steps).toBe(65);
    expect(sonnet?.tokens).toBe(650);
    expect(sonnet?.cost).toBe(7.5);
  });

  it('garde une référence sans variante, pour retrouver la fiche du modèle', () => {
    expect(groups[0]?.model).toEqual({ id: 'sonnet', providerID: 'anthropic' });
  });

  it('ne confond pas deux fournisseurs du même modèle', () => {
    expect(groups[1]?.model).toEqual({ id: 'sonnet', providerID: 'openrouter' });
    expect(groups[1]?.steps).toBe(7);
  });

  it('fond « default » et l’absence de variante en une seule variante par défaut', () => {
    expect(groups[0]?.variants).toEqual([
      { variant: null, steps: 35, tokens: 350, cost: 2.5 },
      { variant: 'high', steps: 20, tokens: 200, cost: 4 },
      { variant: 'max', steps: 10, tokens: 100, cost: 1 },
    ]);
    expect(groups[2]?.variants).toEqual([{ variant: null, steps: 40, tokens: 900, cost: 0 }]);
  });

  it('ne modifie pas les lignes reçues', () => {
    const rows = [usage('p', 'm', 'max', 1, 10, 1), usage('p', 'm', 'max', 2, 20, 2)];
    const copy = structuredClone(rows);
    groupModels(rows);
    expect(rows).toEqual(copy);
  });

  it('ne rend rien sans ligne', () => {
    expect(groupModels([])).toEqual([]);
  });
});

describe('rankModels', () => {
  const groups = groupModels(ROWS);

  it('classe du plus au moins utilisé selon la mesure choisie', () => {
    expect(rankModels(groups, 'steps').map((model) => model.key)).toEqual([
      'anthropic/sonnet',
      'opencode/seaglass',
      'openrouter/sonnet',
    ]);
    expect(rankModels(groups, 'tokens').map((model) => model.key)).toEqual([
      'opencode/seaglass',
      'anthropic/sonnet',
      'openrouter/sonnet',
    ]);
  });

  it('départage les ex æquo par les étapes : fréquent sur le coût, nul pour les modèles gratuits', () => {
    expect(rankModels(groups, 'cost').map((model) => model.key)).toEqual([
      'anthropic/sonnet',
      'opencode/seaglass',
      'openrouter/sonnet',
    ]);
  });

  it('départage ensuite par le nom, pour un ordre stable', () => {
    const tied = groupModels([usage('z', 'm', undefined, 3, 30, 0), usage('a', 'm', undefined, 3, 30, 0)]);
    expect(rankModels(tied, 'steps').map((model) => model.key)).toEqual(['a/m', 'z/m']);
  });

  it('mesure chaque barre par rapport au premier', () => {
    const ranked = rankModels(groups, 'steps');
    expect(ranked.map((model) => model.value)).toEqual([65, 40, 7]);
    expect(ranked[0]?.ratio).toBe(1);
    expect(ranked[1]?.ratio).toBeCloseTo(40 / 65, 10);
    expect(ranked[2]?.ratio).toBeCloseTo(7 / 65, 10);
  });

  it('donne à chacun sa part du total', () => {
    const ranked = rankModels(groups, 'steps');
    expect(ranked[0]?.share).toBeCloseTo(65 / 112, 10);
    expect(ranked.reduce((total, model) => total + model.share, 0)).toBeCloseTo(1, 10);
  });

  it('ne trace aucune barre quand la mesure est nulle partout', () => {
    const free = groupModels([usage('a', 'm', undefined, 3, 30, 0), usage('b', 'm', undefined, 9, 90, 0)]);
    const ranked = rankModels(free, 'cost');
    expect(ranked.map((model) => model.key)).toEqual(['b/m', 'a/m']);
    for (const model of ranked) {
      expect(model.ratio).toBe(0);
      expect(model.share).toBe(0);
    }
  });

  it('ne réordonne pas la liste reçue', () => {
    const before = groups.map((group) => group.key);
    rankModels(groups, 'tokens');
    expect(groups.map((group) => group.key)).toEqual(before);
  });
});

describe('MODEL_METRICS et isModelMetric', () => {
  it('propose les étapes, les jetons et le coût', () => {
    expect(MODEL_METRICS.map((metric) => metric.value)).toEqual(['steps', 'tokens', 'cost']);
    expect(MODEL_METRICS.map((metric) => metric.label)).toEqual(['Étapes', 'Jetons', 'Coût']);
  });

  it('refuse une mesure inconnue', () => {
    expect(isModelMetric('cost')).toBe(true);
    expect(isModelMetric('calls')).toBe(false);
    expect(isModelMetric(null)).toBe(false);
  });
});
