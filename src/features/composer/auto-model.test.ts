import { describe, expect, it } from 'vitest';
import type { ModelInfo } from '@/api/types';
import { AUTO_MAX_OUTPUT_TOKENS, chooseAutoModel } from '@/features/composer/auto-model';

function model(id: string, overrides: Partial<ModelInfo> = {}): ModelInfo {
  return {
    id,
    modelID: id,
    providerID: 'free',
    name: id,
    variants: [],
    capabilities: { tools: true, input: ['text'], output: ['text'] },
    time: { released: 1 },
    cost: [{ input: 0, output: 0, cache: { read: 0, write: 0 } }],
    status: 'active',
    enabled: true,
    limit: { context: 100_000, output: 4_000 },
    ...overrides,
  };
}

describe('sélection automatique de modèle', () => {
  it('choisit le modèle gratuit actif au contexte le plus large pour une demande avec outils', () => {
    const models = [
      model('small', { limit: { context: 32_000, output: 4_000 } }),
      model('large', { limit: { context: 128_000, output: 4_000 } }),
      model('paid', { cost: [{ input: 1, output: 1, cache: { read: 0, write: 0 } }] }),
      model('disabled', { enabled: false }),
    ];
    expect(chooseAutoModel(models, 'Corrige ce projet et lance les tests')?.id).toBe('large');
  });

  it('exige un modèle compatible avec les outils pour les demandes de code', () => {
    const noTools = model('no-tools', { capabilities: { tools: false, input: ['text'], output: ['text'] } });
    expect(chooseAutoModel([noTools], 'Modifie ce fichier')).toBeNull();
  });

  it('exige les outils quand un dossier local est joint, même si le message est vide', () => {
    const noTools = model('no-tools', { capabilities: { tools: false, input: ['text'], output: ['text'] } });
    const withTools = model('with-tools', { limit: { context: 80_000, output: 4_000 } });
    expect(chooseAutoModel([noTools, withTools], '', { requiresTools: true })?.id).toBe('with-tools');
    expect(chooseAutoModel([noTools], '', { requiresTools: true })).toBeNull();
  });

  it('ne retombe jamais sur un modèle payant si aucun gratuit ne sait utiliser les outils', () => {
    const freeNoTools = model('free-no-tools', { capabilities: { tools: false, input: ['text'], output: ['text'] } });
    const paidWithTools = model('paid-with-tools', { cost: [{ input: 0.1, output: 0.2, cache: { read: 0, write: 0 } }] });
    expect(chooseAutoModel([freeNoTools, paidWithTools], '', { requiresTools: true })).toBeNull();
  });

  it('exige la vision quand une image est jointe', () => {
    const textOnly = model('text-only');
    const vision = model('vision', { capabilities: { tools: true, input: ['text', 'image'], output: ['text'] } });
    expect(chooseAutoModel([textOnly, vision], 'Que vois-tu ?', { hasImage: true })?.id).toBe('vision');
  });

  it('ne traite jamais un tarif inconnu comme gratuit', () => {
    expect(chooseAutoModel([model('unknown', { cost: [] })], 'Explique ce code')).toBeNull();
  });

  it('écarte les modèles dont le budget de sortie ferait réserver 256k tokens chez OpenRouter', () => {
    const oversized = model('router-256k', { limit: { context: 1_000_000, output: 256_000 } });
    const affordable = model('router-8k', { limit: { context: 128_000, output: AUTO_MAX_OUTPUT_TOKENS } });
    expect(chooseAutoModel([oversized, affordable], 'Explique ceci')?.id).toBe('router-8k');
  });

  it('ne sélectionne pas Auto si tous les modèles gratuits réservent trop de tokens de sortie', () => {
    expect(chooseAutoModel([model('router-256k', { limit: { context: 1_000_000, output: 256_000 } })], 'Explique ceci')).toBeNull();
  });
  it('accepts OpenRouter models with large published output limits under the server request cap', () => {
    const muse = model('meta/muse-ember-1.1:free', {
      providerID: 'openrouter',
      name: 'Muse Ember 1.1 Free',
      limit: { context: 1_048_576, output: 524_288 },
    });
    expect(chooseAutoModel([muse], 'Analyse et corrige ce projet')?.id).toBe(muse.id);
  });

  it('does not assume the OpenRouter request cap for other providers', () => {
    const oversized = model('other-large', {
      providerID: 'other',
      limit: { context: 1_000_000, output: 524_288 },
    });
    expect(chooseAutoModel([oversized], 'Analyse et corrige ce projet')).toBeNull();
  });
});

it('autorise les gratuits natifs et refuse les routeurs à tarif variable', () => {
  const local = model('muse-ember-1.1-free', { providerID: 'opencode', limit: { output: 524288, context: 1048576 } });
  expect(chooseAutoModel([local], 'code')).toEqual(local);
  expect(chooseAutoModel([model('openrouter/auto', { providerID: 'openrouter' })], 'code')).toBeNull();
});
