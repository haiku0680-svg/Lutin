/** Tests de `models.ts` : gratuité, regroupement, modèle effectif et niveaux de réflexion. */
import { describe, expect, it } from 'vitest';
import type { ModelCost, ModelInfo } from '@/api/types';
import {
  currentVariant,
  DEFAULT_VARIANT,
  effectiveModelRef,
  groupModels,
  hasVariants,
  isFreeModel,
  modelKey,
  modelRef,
  statusBadge,
  variantChoices,
  variantGauge,
  variantLabel,
  variantShortLabel,
} from '@/features/composer/models';

function model(overrides: Partial<ModelInfo> & Pick<ModelInfo, 'id' | 'providerID'>): ModelInfo {
  return {
    modelID: overrides.id,
    name: overrides.id,
    variants: [],
    capabilities: { tools: true, input: ['text'], output: ['text'] },
    time: { released: 0 },
    cost: [],
    status: 'active',
    enabled: true,
    limit: { context: 200_000, output: 8_000 },
    ...overrides,
  };
}

const price = (input: number, output: number, read = 0, write = 0): ModelCost => ({ input, output, cache: { read, write } });
const variants = (...ids: string[]): { id: string }[] => ids.map((id) => ({ id }));

describe('modelKey', () => {
  it('distingue le même modèle chez deux fournisseurs', () => {
    expect(modelKey({ id: 'gpt-5', providerID: 'openai' })).toBe('openai/gpt-5');
    expect(modelKey({ id: 'gpt-5', providerID: 'opencode' })).not.toBe(modelKey({ id: 'gpt-5', providerID: 'openai' }));
  });
});

describe('isFreeModel', () => {
  it('gratuit quand tous les prix sont à zéro', () => {
    expect(isFreeModel({ cost: [price(0, 0)] })).toBe(true);
    expect(isFreeModel({ cost: [price(0, 0), { ...price(0, 0), tier: { type: 'context', size: 200_000 } }] })).toBe(true);
  });

  it('une liste de prix vide veut dire « inconnu », pas « gratuit »', () => {
    expect(isFreeModel({ cost: [] })).toBe(false);
  });

  it.each<[string, ModelCost[]]>([
    ['l’entrée est payante', [price(3, 0)]],
    ['la sortie est payante', [price(0, 15)]],
    ['la lecture du cache est payante', [price(0, 0, 0.3)]],
    ['l’écriture du cache est payante', [price(0, 0, 0, 3.75)]],
    ['un seul palier est payant', [price(0, 0), price(6, 22)]],
  ])('payant dès que %s', (_reason, cost) => {
    expect(isFreeModel({ cost })).toBe(false);
  });

  it('résiste à des prix mal formés venus du serveur', () => {
    expect(isFreeModel({ cost: undefined as unknown as ModelCost[] })).toBe(false);
    expect(isFreeModel({ cost: [null as unknown as ModelCost] })).toBe(false);
    expect(isFreeModel({ cost: [{ input: 0 } as unknown as ModelCost] })).toBe(false);
    expect(isFreeModel({ cost: [{ input: '0', output: 0 } as unknown as ModelCost] })).toBe(false);
  });

  it('un palier sans prix de cache est inconnu, pas gratuit', () => {
    expect(isFreeModel({ cost: [{ input: 0, output: 0 } as unknown as ModelCost] })).toBe(false);
  });
});

describe('statusBadge', () => {
  it('étiquette les modèles hors service normal', () => {
    expect(statusBadge('alpha')?.label).toBe('alpha');
    expect(statusBadge('beta')?.label).toBe('bêta');
    expect(statusBadge('deprecated')?.label).toBe('obsolète');
  });

  it('ne dit rien d’un modèle courant', () => {
    expect(statusBadge('active')).toBeNull();
  });
});

describe('groupModels', () => {
  const models = [
    model({ id: 'gpt-5', providerID: 'openai', name: 'GPT-5' }),
    model({ id: 'seaglass', providerID: 'opencode', name: 'Seaglass', cost: [price(0, 0)], status: 'alpha' }),
    model({ id: 'gpt-5-mini', providerID: 'openai', name: 'GPT-5 mini', family: 'gpt' }),
    model({ id: 'claude-sonnet', providerID: 'anthropic', name: 'Claude Sonnet', status: 'beta' }),
    model({ id: 'gpt-5', providerID: 'opencode', name: 'GPT-5' }),
  ];
  const providers = { openai: 'OpenAI', opencode: 'Personal / OpenCode', anthropic: 'Anthropic' };
  const shape = (groups: ReturnType<typeof groupModels>): [string, string[]][] =>
    groups.map((group) => [group.label, group.models.map((item) => item.id)]);

  it('regroupe par fournisseur, fournisseurs classés par nom, ordre du serveur dans le groupe', () => {
    expect(shape(groupModels(models, providers))).toEqual([
      ['Anthropic', ['claude-sonnet']],
      ['OpenAI', ['gpt-5', 'gpt-5-mini']],
      ['Personal / OpenCode', ['seaglass', 'gpt-5']],
    ]);
  });

  it('retombe sur l’identifiant du fournisseur tant que son nom est inconnu', () => {
    expect(groupModels(models, {}).map((group) => group.label)).toEqual(['anthropic', 'openai', 'opencode']);
  });

  it('cherche dans le nom, l’identifiant et le fournisseur, tous les mots devant correspondre', () => {
    expect(shape(groupModels(models, providers, 'mini'))).toEqual([['OpenAI', ['gpt-5-mini']]]);
    expect(shape(groupModels(models, providers, 'personal gpt'))).toEqual([['Personal / OpenCode', ['gpt-5']]]);
    expect(shape(groupModels(models, providers, 'SONNET'))).toEqual([['Anthropic', ['claude-sonnet']]]);
  });

  it('cherche aussi par étiquette : gratuit, alpha, bêta', () => {
    expect(shape(groupModels(models, providers, 'gratuit'))).toEqual([['Personal / OpenCode', ['seaglass']]]);
    expect(shape(groupModels(models, providers, 'alpha'))).toEqual([['Personal / OpenCode', ['seaglass']]]);
    expect(shape(groupModels(models, providers, 'beta'))).toEqual([['Anthropic', ['claude-sonnet']]]);
  });

  it('ne rend aucun groupe vide', () => {
    expect(groupModels(models, providers, 'introuvable')).toEqual([]);
  });
});

describe('effectiveModelRef', () => {
  const fallback = { id: 'seaglass', providerID: 'opencode' };
  const draft = { id: 'gpt-5', providerID: 'openai', variant: 'high' };
  const own = { id: 'claude-sonnet', providerID: 'anthropic' };

  it('conversation ouverte : son modèle', () => {
    expect(effectiveModelRef(true, own, draft, fallback)).toBe(own);
  });

  it('conversation ouverte sans modèle : celui par défaut, pas celui du brouillon', () => {
    expect(effectiveModelRef(true, undefined, draft, fallback)).toEqual(fallback);
  });

  it('nouvelle conversation : le brouillon, sinon le modèle par défaut', () => {
    expect(effectiveModelRef(false, undefined, draft, fallback)).toBe(draft);
    expect(effectiveModelRef(false, undefined, null, fallback)).toEqual(fallback);
  });

  it('rien de connu : null', () => {
    expect(effectiveModelRef(false, undefined, null, null)).toBeNull();
    expect(effectiveModelRef(true, undefined, null, null)).toBeNull();
  });
});

describe('niveaux de réflexion', () => {
  const thinker = model({ id: 'gpt-5', providerID: 'openai', variants: variants('none', 'low', 'medium', 'high') });
  const plain = model({ id: 'plain', providerID: 'openai' });

  it('hasVariants : seulement quand le modèle propose de vrais niveaux', () => {
    expect(hasVariants(thinker)).toBe(true);
    expect(hasVariants(plain)).toBe(false);
    expect(hasVariants(model({ id: 'x', providerID: 'p', variants: variants('default') }))).toBe(false);
    expect(hasVariants(undefined)).toBe(false);
  });

  it('currentVariant : la variante de la référence si le modèle la propose', () => {
    expect(currentVariant({ id: 'gpt-5', providerID: 'openai', variant: 'high' }, thinker)).toBe('high');
  });

  it('currentVariant : le niveau par défaut sinon', () => {
    expect(currentVariant({ id: 'gpt-5', providerID: 'openai' }, thinker)).toBe(DEFAULT_VARIANT);
    expect(currentVariant({ id: 'gpt-5', providerID: 'openai', variant: 'default' }, thinker)).toBe(DEFAULT_VARIANT);
    expect(currentVariant({ id: 'gpt-5', providerID: 'openai', variant: 'xhigh' }, thinker)).toBe(DEFAULT_VARIANT);
    expect(currentVariant(null, thinker)).toBe(DEFAULT_VARIANT);
    expect(currentVariant({ id: 'plain', providerID: 'openai', variant: 'high' }, plain)).toBe(DEFAULT_VARIANT);
  });

  it('nomme les niveaux connus en français et garde l’identifiant des autres', () => {
    expect(variantShortLabel('high')).toBe('Élevée');
    expect(variantShortLabel(DEFAULT_VARIANT)).toBe('Par défaut');
    expect(variantShortLabel('turbo')).toBe('turbo');
    expect(variantLabel('none')).toBe('Sans réflexion');
    expect(variantLabel(DEFAULT_VARIANT)).toBe('Réflexion par défaut');
    expect(variantLabel('turbo')).toBe('Réflexion : turbo');
    // Un nom hérité d'Object ne doit pas passer pour un niveau connu.
    expect(variantShortLabel('constructor')).toBe('constructor');
  });

  it('variantChoices : « Par défaut » d’abord, puis les variantes sans doublon', () => {
    const choices = variantChoices(model({ id: 'x', providerID: 'p', variants: variants('low', 'default', 'high', 'low', 'turbo') }));
    expect(choices).toEqual([
      { id: 'default', label: 'Par défaut' },
      { id: 'low', label: 'Faible', hint: 'low' },
      { id: 'high', label: 'Élevée', hint: 'high' },
      { id: 'turbo', label: 'turbo' },
    ]);
  });

  it('variantGauge : le rang du niveau parmi ceux du modèle', () => {
    expect(variantGauge(thinker, 'none')).toEqual({ level: 0, max: 3 });
    expect(variantGauge(thinker, 'low')).toEqual({ level: 1, max: 3 });
    expect(variantGauge(thinker, 'high')).toEqual({ level: 3, max: 3 });
  });

  it('variantGauge : l’ordre de l’échelle prime sur l’ordre de la liste', () => {
    const shuffled = model({ id: 'x', providerID: 'p', variants: variants('max', 'low', 'high') });
    expect(variantGauge(shuffled, 'high')).toEqual({ level: 2, max: 3 });
  });

  it('variantGauge : rien pour le niveau par défaut ni pour une échelle inconnue', () => {
    expect(variantGauge(thinker, DEFAULT_VARIANT)).toBeNull();
    expect(variantGauge(model({ id: 'x', providerID: 'p', variants: variants('low', 'turbo') }), 'low')).toBeNull();
    expect(variantGauge(plain, 'high')).toBeNull();
  });

  it('modelRef : n’écrit la variante que si le modèle la propose', () => {
    expect(modelRef(thinker, 'high')).toEqual({ id: 'gpt-5', providerID: 'openai', variant: 'high' });
    expect(modelRef(thinker, DEFAULT_VARIANT)).toEqual({ id: 'gpt-5', providerID: 'openai' });
    expect(modelRef(thinker)).toEqual({ id: 'gpt-5', providerID: 'openai' });
    expect(modelRef(plain, 'high')).toEqual({ id: 'plain', providerID: 'openai' });
  });
});
