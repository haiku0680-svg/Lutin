import { describe, expect, it } from 'vitest';
import type { ModelInfo } from '@/api/types';
import {
  activationFacts,
  countModels,
  filterGroups,
  groupModels,
  isSameModel,
  modelStatusFacts,
  readModel,
  readProviders,
  type ProviderEntry,
} from '@/features/settings/provider-summary';

function model(providerID: string, id: string, overrides: Partial<ModelInfo> = {}): ModelInfo {
  return {
    id,
    modelID: id,
    providerID,
    name: id.toUpperCase(),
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

const PROVIDERS: ProviderEntry[] = [
  { id: 'zeta', name: 'Zeta', activation: 'enabled' },
  { id: 'alpha', name: 'alpha', activation: 'auto' },
  { id: 'eteint', name: 'Éteint', activation: 'disabled' },
];

describe('lecture de la liste des fournisseurs', () => {
  it('ne retient que l’identifiant, le nom et l’état d’activation', () => {
    const providers = readProviders([
      {
        id: 'acme',
        name: 'Acme',
        activation: 'enabled',
        package: '@acme/provider',
        settings: { baseURL: 'https://api.acme.test', apiKey: 'tres-secret' },
        headers: { authorization: 'Bearer tres-secret' },
      },
    ]);
    expect(providers).toEqual([{ id: 'acme', name: 'Acme', activation: 'enabled' }]);
    expect(JSON.stringify(providers)).not.toContain('tres-secret');
  });

  it('prend l’identifiant comme nom quand le nom manque', () => {
    expect(readProviders([{ id: 'acme', activation: 'auto' }])).toEqual([{ id: 'acme', name: 'acme', activation: 'auto' }]);
    expect(readProviders([{ id: 'acme', name: '   ', activation: 'auto' }])[0]?.name).toBe('acme');
  });

  it('marque comme inconnu un état d’activation inattendu', () => {
    expect(readProviders([{ id: 'acme', name: 'Acme', activation: 'peut-être' }])[0]?.activation).toBe('unknown');
    expect(readProviders([{ id: 'acme', name: 'Acme' }])[0]?.activation).toBe('unknown');
  });

  it('écarte les entrées sans identifiant et les doublons', () => {
    const providers = readProviders([null, 'acme', { name: 'Sans identifiant' }, { id: 'acme' }, { id: 'acme', name: 'Bis' }, { id: 7 }]);
    expect(providers).toEqual([{ id: 'acme', name: 'acme', activation: 'unknown' }]);
  });

  it('renvoie une liste vide quand la réponse n’est pas une liste', () => {
    expect(readProviders(undefined)).toEqual([]);
    expect(readProviders(null)).toEqual([]);
    expect(readProviders({ data: [] })).toEqual([]);
  });
});

describe('regroupement des modèles par fournisseur', () => {
  it('range chaque modèle sous son fournisseur, dans l’ordre du serveur', () => {
    const groups = groupModels(PROVIDERS, [model('zeta', 'z-2'), model('alpha', 'a-1'), model('zeta', 'z-1')], null);
    expect(groups.find((group) => group.id === 'zeta')?.models.map((entry) => entry.id)).toEqual(['z-2', 'z-1']);
    expect(groups.find((group) => group.id === 'alpha')?.models.map((entry) => entry.id)).toEqual(['a-1']);
  });

  it('trie les fournisseurs actifs par nom, sans tenir compte de la casse, et met les désactivés à la fin', () => {
    const groups = groupModels(PROVIDERS, [], null);
    expect(groups.map((group) => group.id)).toEqual(['alpha', 'zeta', 'eteint']);
  });

  it('garde un fournisseur sans modèle', () => {
    const groups = groupModels(PROVIDERS, [model('zeta', 'z-1')], null);
    expect(groups.find((group) => group.id === 'eteint')?.models).toEqual([]);
  });

  it('signale le modèle par défaut et le fournisseur qui le porte', () => {
    const models = [model('zeta', 'commun'), model('alpha', 'commun')];
    const groups = groupModels(PROVIDERS, models, { id: 'commun', providerID: 'alpha' });
    const alpha = groups.find((group) => group.id === 'alpha');
    const zeta = groups.find((group) => group.id === 'zeta');
    expect(alpha?.hasDefault).toBe(true);
    expect(alpha?.models[0]?.isDefault).toBe(true);
    // Même identifiant de modèle chez un autre fournisseur : ce n'est pas le modèle par défaut.
    expect(zeta?.hasDefault).toBe(false);
    expect(zeta?.models[0]?.isDefault).toBe(false);
  });

  it('crée un groupe pour les modèles d’un fournisseur absent de la liste', () => {
    const groups = groupModels(PROVIDERS, [model('fantome', 'f-1')], null);
    const ghost = groups.find((group) => group.id === 'fantome');
    expect(ghost).toMatchObject({ name: 'fantome', activation: 'unknown', listed: false });
    expect(ghost?.models).toHaveLength(1);
    // Rang intermédiaire : après les actifs, avant les désactivés.
    expect(groups.map((group) => group.id)).toEqual(['alpha', 'zeta', 'fantome', 'eteint']);
  });

  it('lit la taille du contexte et tolère son absence', () => {
    const broken = { ...model('zeta', 'sans-limite'), limit: undefined } as unknown as ModelInfo;
    const groups = groupModels(PROVIDERS, [model('zeta', 'z-1', { limit: { context: 1_000_000, output: 1 } }), broken], null);
    const entries = groups.find((group) => group.id === 'zeta')?.models ?? [];
    expect(entries[0]?.context).toBe(1_000_000);
    expect(entries[1]?.context).toBeNull();
  });

  it('prend l’identifiant comme nom quand un modèle n’a pas de nom', () => {
    const groups = groupModels(PROVIDERS, [model('zeta', 'z-1', { name: '' })], null);
    expect(groups.find((group) => group.id === 'zeta')?.models[0]?.name).toBe('z-1');
  });

  it('compte les modèles de tous les groupes', () => {
    const groups = groupModels(PROVIDERS, [model('zeta', 'z-1'), model('zeta', 'z-2'), model('alpha', 'a-1')], null);
    expect(countModels(groups)).toBe(3);
    expect(countModels([])).toBe(0);
  });
});

describe('comparaison de deux références de modèle', () => {
  it('exige le même identifiant chez le même fournisseur', () => {
    expect(isSameModel({ id: 'm', providerID: 'a' }, { id: 'm', providerID: 'a' })).toBe(true);
    expect(isSameModel({ id: 'm', providerID: 'a' }, { id: 'm', providerID: 'b' })).toBe(false);
    expect(isSameModel({ id: 'm', providerID: 'a' }, { id: 'n', providerID: 'a' })).toBe(false);
  });

  it('ne tient pas compte de la variante', () => {
    expect(isSameModel({ id: 'm', providerID: 'a', variant: 'max' }, { id: 'm', providerID: 'a' })).toBe(true);
  });

  it('ne trouve rien de commun avec une référence absente', () => {
    expect(isSameModel(null, { id: 'm', providerID: 'a' })).toBe(false);
    expect(isSameModel({ id: 'm', providerID: 'a' }, undefined)).toBe(false);
    expect(isSameModel(null, null)).toBe(false);
  });
});

describe('lecture d’une fiche de modèle', () => {
  it('retient le nom, le fournisseur, le contexte et l’état', () => {
    expect(readModel(model('zeta', 'z-1', { name: 'Zeta Un', status: 'beta' }))).toEqual({
      id: 'z-1',
      name: 'Zeta Un',
      providerID: 'zeta',
      context: 200_000,
      status: 'beta',
      isDefault: false,
    });
  });

  it('reconnaît le modèle par défaut à son identifiant et à son fournisseur', () => {
    const entry = model('zeta', 'z-1');
    expect(readModel(entry, entry)?.isDefault).toBe(true);
    expect(readModel(entry, { id: 'z-1', providerID: 'alpha' })?.isDefault).toBe(false);
    expect(readModel(entry, null)?.isDefault).toBe(false);
  });

  it('refuse une fiche sans identifiant ou sans fournisseur', () => {
    expect(readModel(null)).toBeNull();
    expect(readModel('z-1')).toBeNull();
    expect(readModel({ id: 'z-1' })).toBeNull();
    expect(readModel({ providerID: 'zeta' })).toBeNull();
    expect(readModel({ id: 7, providerID: 'zeta' })).toBeNull();
  });

  it('remplace les champs absents par des valeurs neutres', () => {
    expect(readModel({ id: 'z-1', providerID: 'zeta' })).toEqual({
      id: 'z-1',
      name: 'z-1',
      providerID: 'zeta',
      context: null,
      status: 'active',
      isDefault: false,
    });
  });

  it('ignore une taille de contexte invraisemblable', () => {
    expect(readModel({ id: 'z-1', providerID: 'zeta', limit: { context: 0 } })?.context).toBeNull();
    expect(readModel({ id: 'z-1', providerID: 'zeta', limit: { context: -8 } })?.context).toBeNull();
    expect(readModel({ id: 'z-1', providerID: 'zeta', limit: { context: '200000' } })?.context).toBeNull();
  });
});

describe('filtre des fournisseurs et des modèles', () => {
  const groups = groupModels(
    PROVIDERS,
    [model('zeta', 'rapide', { name: 'Modèle Rapide' }), model('zeta', 'lent', { name: 'Modèle Lent' }), model('alpha', 'a-1')],
    null,
  );

  it('ne change rien sans recherche', () => {
    expect(filterGroups(groups, '')).toEqual(groups);
    expect(filterGroups(groups, '   ')).toEqual(groups);
  });

  it('garde tous les modèles d’un fournisseur qui correspond', () => {
    const result = filterGroups(groups, 'zeta');
    expect(result.map((group) => group.id)).toEqual(['zeta']);
    expect(result[0]?.models).toHaveLength(2);
  });

  it('ne garde que les modèles correspondants des autres fournisseurs', () => {
    const result = filterGroups(groups, 'rapide');
    expect(result.map((group) => group.id)).toEqual(['zeta']);
    expect(result[0]?.models.map((entry) => entry.id)).toEqual(['rapide']);
  });

  it('retire les fournisseurs sans aucune correspondance', () => {
    expect(filterGroups(groups, 'introuvable')).toEqual([]);
  });

  it('ignore la casse et les accents', () => {
    expect(filterGroups(groups, 'ETEINT').map((group) => group.id)).toEqual(['eteint']);
    expect(filterGroups(groups, 'modele').map((group) => group.id)).toEqual(['zeta']);
  });

  it('ne modifie pas les groupes d’origine', () => {
    filterGroups(groups, 'rapide');
    expect(groups.find((group) => group.id === 'zeta')?.models).toHaveLength(2);
  });
});

describe('étiquettes', () => {
  it('donne un libellé et une précision à chaque état d’activation', () => {
    for (const activation of ['enabled', 'auto', 'disabled', 'unknown'] as const) {
      const facts = activationFacts(activation);
      expect(facts.label.length).toBeGreaterThan(0);
      expect(facts.hint.length).toBeGreaterThan(0);
    }
    expect(activationFacts('enabled').tone).toBe('ok');
    expect(activationFacts('disabled').tone).toBe('neutral');
  });

  it('n’étiquette pas un modèle simplement actif', () => {
    expect(modelStatusFacts('active')).toBeNull();
  });

  it('étiquette les modèles en préversion ou en fin de vie', () => {
    expect(modelStatusFacts('alpha')?.label).toBe('Alpha');
    expect(modelStatusFacts('beta')?.label).toBe('Bêta');
    expect(modelStatusFacts('deprecated')?.tone).toBe('warn');
  });

  it('ignore un état inattendu, même nommé comme une propriété d’objet', () => {
    expect(modelStatusFacts('inédit')).toBeNull();
    expect(modelStatusFacts('constructor')).toBeNull();
    expect(modelStatusFacts('toString')).toBeNull();
  });
});
