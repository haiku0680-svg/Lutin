/**
 * Tests de `storage.ts`. L'environnement de test (Node) n'a pas de stockage de navigateur :
 * `localStorage` est remplacé par un faux en mémoire, ou par un stockage en panne.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  isBoolean,
  isFiniteNumber,
  isString,
  isStringArray,
  isStringOrNull,
  loadPreference,
  savePreference,
} from '@/lib/storage';

interface FakeStorage {
  /** Contenu brut, tel que le navigateur le conserverait. */
  readonly entries: Map<string, string>;
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** Installe un faux `localStorage` en mémoire, prérempli de textes bruts (clé → JSON). */
function installStorage(initial: Record<string, string> = {}): FakeStorage {
  const entries = new Map(Object.entries(initial));
  const storage: FakeStorage = {
    entries,
    getItem: (key) => entries.get(key) ?? null,
    setItem: (key, value) => {
      // Comme le vrai `Storage`, convertit en chaîne tout ce qu'on lui confie.
      entries.set(key, String(value));
    },
  };
  vi.stubGlobal('localStorage', storage);
  return storage;
}

/** Stockage plein : la lecture fonctionne, toute écriture lève `QuotaExceededError`. */
function installFullStorage(initial: Record<string, string> = {}): FakeStorage {
  const full: FakeStorage = {
    ...installStorage(initial),
    setItem: () => {
      throw new DOMException('Quota dépassé.', 'QuotaExceededError');
    },
  };
  vi.stubGlobal('localStorage', full);
  return full;
}

/** Stockage dont chaque méthode lève `SecurityError`. */
function installThrowingStorage(): void {
  const refuse = (): never => {
    throw new DOMException('Opération refusée.', 'SecurityError');
  };
  vi.stubGlobal('localStorage', { getItem: refuse, setItem: refuse });
}

/** Stockage interdit : quand le navigateur bloque les données de site, y accéder lève déjà. */
function installForbiddenStorage(): void {
  // `stubGlobal` mémorise le descripteur d'origine, que `unstubAllGlobals` rétablira.
  vi.stubGlobal('localStorage', undefined);
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    get: () => {
      throw new DOMException('Accès refusé.', 'SecurityError');
    },
  });
}

/** Aucun stockage : l'identifiant `localStorage` lui-même n'est pas défini. */
function installMissingStorage(): void {
  vi.stubGlobal('localStorage', undefined);
  Reflect.deleteProperty(globalThis, 'localStorage');
}

const UNUSABLE_STORAGES: [label: string, install: () => void][] = [
  ['ses méthodes lèvent', installThrowingStorage],
  ['y accéder lève déjà', installForbiddenStorage],
  ["il n'existe pas", installMissingStorage],
];

/** Gèle un objet et tout ce qu'il contient : la moindre écriture lèverait une `TypeError`. */
function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null) {
    for (const nested of Object.values(value) as unknown[]) deepFreeze(nested);
    Object.freeze(value);
  }
  return value;
}

/** Texte de chaque avertissement émis, arguments mis bout à bout. */
function warnings(): string[] {
  return vi.mocked(console.warn).mock.calls.map((args) => args.map(String).join(' '));
}

type Theme = 'clair' | 'sombre';
const isTheme = (value: unknown): value is Theme => value === 'clair' || value === 'sombre';

interface PanelLayout {
  width: number;
  open: boolean;
}
const isPanelLayout = (value: unknown): value is PanelLayout => {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  return typeof record.width === 'number' && typeof record.open === 'boolean';
};

/** Garde qui accepte tout : seul un échec de lecture ou d'analyse peut alors mener au repli. */
const acceptAnything = (_value: unknown): _value is unknown => true;

/** Repli reconnaissable par son identité, pour les lectures faites avec `acceptAnything`. */
const FALLBACK: unknown = Object.freeze({ fallback: true });

beforeEach(() => {
  // Lectures et écritures impossibles sont signalées par `console.warn` : la sortie des tests reste lisible.
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('loadPreference', () => {
  it("renvoie le repli quand rien n'est enregistré", () => {
    installStorage();
    expect(loadPreference('theme', 'clair', isString)).toBe('clair');
    expect(loadPreference('sidebar.open', true, isBoolean)).toBe(true);
    expect(loadPreference('sidebar.width', 288, isFiniteNumber)).toBe(288);
    expect(loadPreference('directory', null, isStringOrNull)).toBeNull();
  });

  it('renvoie alors le repli lui-même, sans le copier ni le modifier', () => {
    installStorage();
    const fallback = deepFreeze(['C:/projets/lutin']);
    expect(loadPreference('directories.recent', fallback, isStringArray)).toBe(fallback);
  });

  it("ne signale rien pour une préférence simplement absente : c'est le cas normal d'un premier lancement", () => {
    installStorage();
    loadPreference('theme', 'clair', isString);
    expect(console.warn).not.toHaveBeenCalled();
  });

  it("relit une valeur enregistrée quand la garde l'accepte", () => {
    installStorage({
      'lutin:theme': '"sombre"',
      'lutin:sidebar.open': 'false',
      'lutin:sidebar.width': '312.5',
      'lutin:directory': '"C:/projets/lutin"',
      'lutin:directories.recent': '["C:/projets/lutin", "D:/essais"]',
      'lutin:layout': '{ "width": 320, "open": true }',
    });
    expect(loadPreference('theme', 'clair', isString)).toBe('sombre');
    expect(loadPreference('sidebar.open', true, isBoolean)).toBe(false);
    expect(loadPreference('sidebar.width', 288, isFiniteNumber)).toBe(312.5);
    expect(loadPreference('directory', null, isStringOrNull)).toBe('C:/projets/lutin');
    expect(loadPreference('directories.recent', [], isStringArray)).toEqual(['C:/projets/lutin', 'D:/essais']);
    expect(loadPreference('layout', { width: 288, open: false }, isPanelLayout)).toEqual({ width: 320, open: true });
  });

  it("ne confond pas une valeur enregistrée « vide » avec l'absence de valeur", () => {
    installStorage({
      'lutin:sidebar.open': 'false',
      'lutin:sidebar.width': '0',
      'lutin:theme': '""',
      'lutin:directory': 'null',
      'lutin:directories.recent': '[]',
    });
    expect(loadPreference('sidebar.open', true, isBoolean)).toBe(false);
    expect(loadPreference('sidebar.width', 288, isFiniteNumber)).toBe(0);
    expect(loadPreference('theme', 'clair', isString)).toBe('');
    expect(loadPreference('directory', 'C:/repli', isStringOrNull)).toBeNull();
    expect(loadPreference('directories.recent', ['C:/repli'], isStringArray)).toEqual([]);
  });

  it.each(['', '{', '{"width": 320', 'sombre', "{'width': 320}", '[1, 2,]', 'undefined', 'NaN'])(
    'renvoie le repli quand le JSON est corrompu : « %s »',
    (raw) => {
      installStorage({ 'lutin:layout': raw });
      expect(loadPreference('layout', FALLBACK, acceptAnything)).toBe(FALLBACK);
    },
  );

  it('signale une valeur illisible par un avertissement qui nomme la préférence', () => {
    installStorage({ 'lutin:sidebar.width': '{' });
    loadPreference('sidebar.width', 288, isFiniteNumber);
    expect(warnings().join('\n')).toContain('sidebar.width');
  });

  it("renvoie le repli quand la valeur enregistrée n'a pas la forme attendue", () => {
    installStorage({
      'lutin:theme': '42',
      'lutin:sidebar.open': '"oui"',
      'lutin:sidebar.width': '"312"',
      'lutin:directory': '{ "path": "C:/projets/lutin" }',
      'lutin:directories.recent': '["C:/projets/lutin", 7]',
    });
    expect(loadPreference('theme', 'clair', isString)).toBe('clair');
    expect(loadPreference('sidebar.open', true, isBoolean)).toBe(true);
    expect(loadPreference('sidebar.width', 288, isFiniteNumber)).toBe(288);
    expect(loadPreference('directory', 'C:/repli', isStringOrNull)).toBe('C:/repli');
    expect(loadPreference('directories.recent', ['C:/repli'], isStringArray)).toEqual(['C:/repli']);
  });

  it('applique aussi une garde sur mesure', () => {
    installStorage({
      'lutin:theme': '"sombre"',
      'lutin:theme.ancien': '"fluo"',
      'lutin:layout': '{ "width": "large", "open": true }',
    });
    expect(loadPreference<Theme>('theme', 'clair', isTheme)).toBe('sombre');
    expect(loadPreference<Theme>('theme.ancien', 'clair', isTheme)).toBe('clair');
    const fallback: PanelLayout = { width: 288, open: false };
    expect(loadPreference('layout', fallback, isPanelLayout)).toBe(fallback);
  });

  it('ne lit que la clé préfixée « lutin: »', () => {
    installStorage({ theme: '"sombre"', 'autre:theme': '"sombre"', 'lutin:sidebar.open': 'false' });
    expect(loadPreference('theme', 'clair', isString)).toBe('clair');
    expect(loadPreference('sidebar.open', true, isBoolean)).toBe(false);
  });

  it.each(UNUSABLE_STORAGES)(
    'renvoie le repli sans lever quand localStorage est inutilisable : %s',
    (_label, install) => {
      install();
      expect(loadPreference('theme', 'clair', isString)).toBe('clair');
      expect(loadPreference('directory', null, isStringOrNull)).toBeNull();
      expect(warnings().join('\n')).toContain('theme');
    },
  );

  it('ne modifie pas le stockage : ni le repli ni la valeur relue ne sont réécrits', () => {
    const storage = installStorage({ 'lutin:theme': '"sombre"' });
    loadPreference('theme', 'clair', isString);
    loadPreference('sidebar.width', 288, isFiniteNumber);
    expect(Object.fromEntries(storage.entries)).toEqual({ 'lutin:theme': '"sombre"' });
  });
});

describe('savePreference', () => {
  it('enregistre la valeur en JSON sous la clé préfixée « lutin: »', () => {
    const storage = installStorage();
    savePreference('theme', 'sombre');
    savePreference('sidebar.open', false);
    savePreference('sidebar.width', 312.5);
    savePreference('directory', null);
    expect(Object.fromEntries(storage.entries)).toEqual({
      'lutin:theme': '"sombre"',
      'lutin:sidebar.open': 'false',
      'lutin:sidebar.width': '312.5',
      'lutin:directory': 'null',
    });
  });

  it('enregistre tableaux et objets sous une forme que JSON.parse restitue', () => {
    const storage = installStorage();
    savePreference('directories.recent', ['C:/projets/lutin', 'D:/essais']);
    savePreference('draft.model', { id: 'anthropic/claude-sonnet-4-6', providerID: 'anthropic' });
    expect([...storage.entries.keys()]).toEqual(['lutin:directories.recent', 'lutin:draft.model']);
    expect(JSON.parse(storage.entries.get('lutin:directories.recent') ?? 'null')).toEqual([
      'C:/projets/lutin',
      'D:/essais',
    ]);
    expect(JSON.parse(storage.entries.get('lutin:draft.model') ?? 'null')).toEqual({
      id: 'anthropic/claude-sonnet-4-6',
      providerID: 'anthropic',
    });
  });

  it('remplace la valeur précédente de la même préférence', () => {
    const storage = installStorage({ 'lutin:theme': '"clair"' });
    savePreference('theme', 'sombre');
    expect(Object.fromEntries(storage.entries)).toEqual({ 'lutin:theme': '"sombre"' });
  });

  it('ne touche pas aux autres clés du stockage', () => {
    const storage = installStorage({ theme: '"étranger"', 'lutin:sidebar.open': 'true' });
    savePreference('theme', 'sombre');
    expect(Object.fromEntries(storage.entries)).toEqual({
      theme: '"étranger"',
      'lutin:sidebar.open': 'true',
      'lutin:theme': '"sombre"',
    });
  });

  it("ne lève pas quand le quota est dépassé, et l'ancienne valeur reste lisible", () => {
    const storage = installFullStorage({ 'lutin:theme': '"clair"' });
    expect(() => savePreference('theme', 'sombre')).not.toThrow();
    expect(Object.fromEntries(storage.entries)).toEqual({ 'lutin:theme': '"clair"' });
    expect(loadPreference('theme', 'sombre', isString)).toBe('clair');
  });

  it('signale une écriture impossible par un avertissement qui nomme la préférence', () => {
    installFullStorage();
    savePreference('sidebar.width', 312);
    expect(warnings().join('\n')).toContain('sidebar.width');
  });

  it.each(UNUSABLE_STORAGES)('ne lève pas quand localStorage est inutilisable : %s', (_label, install) => {
    install();
    expect(() => savePreference('theme', 'sombre')).not.toThrow();
    expect(warnings().join('\n')).toContain('theme');
  });

  it("ne lève pas et n'écrit rien pour une valeur que JSON ne sait pas représenter", () => {
    const storage = installStorage({ 'lutin:layout': '{"width":320,"open":true}' });
    const circular: { self?: unknown } = {};
    circular.self = circular;
    expect(() => savePreference('layout', circular)).not.toThrow();
    expect(() => savePreference('compteur', 10n)).not.toThrow();
    expect(Object.fromEntries(storage.entries)).toEqual({ 'lutin:layout': '{"width":320,"open":true}' });
  });

  it('ne modifie pas la valeur reçue', () => {
    installStorage();
    const layout = deepFreeze({ panels: [{ width: 288, open: true }], recent: ['C:/projets/lutin'] });
    expect(() => savePreference('layout', layout)).not.toThrow();
    expect(layout).toEqual({ panels: [{ width: 288, open: true }], recent: ['C:/projets/lutin'] });
  });
});

describe('aller-retour savePreference → loadPreference', () => {
  it.each<[unknown]>([
    ['sombre'],
    [''],
    [true],
    [false],
    [0],
    [-12.5],
    [288],
    [null],
    [[]],
    [['C:/projets/lutin', 'D:/essais']],
    [{ id: 'anthropic/claude-sonnet-4-6', providerID: 'anthropic', variant: 'max' }],
    [{ panels: { left: { width: 288, open: true }, right: null }, tabs: ['diff', 'files'] }],
    ['C:\\Users\\Zoé\\« été »\n"guillemets"\t\u2028\u{1D11E}'],
  ])("restitue %j à l'identique", (value) => {
    installStorage();
    savePreference('valeur', value);
    expect(loadPreference('valeur', FALLBACK, acceptAnything)).toEqual(value);
  });

  it('rend à chaque garde une valeur du type attendu', () => {
    installStorage();
    savePreference('theme', 'sombre');
    savePreference('sidebar.open', false);
    savePreference('sidebar.width', 312.5);
    savePreference('directory', null);
    savePreference('directories.recent', ['C:/projets/lutin']);
    savePreference('layout', { width: 320, open: true });
    expect(loadPreference('theme', 'clair', isString)).toBe('sombre');
    expect(loadPreference('sidebar.open', true, isBoolean)).toBe(false);
    expect(loadPreference('sidebar.width', 288, isFiniteNumber)).toBe(312.5);
    expect(loadPreference('directory', 'C:/repli', isStringOrNull)).toBeNull();
    expect(loadPreference('directories.recent', [], isStringArray)).toEqual(['C:/projets/lutin']);
    expect(loadPreference('layout', { width: 288, open: false }, isPanelLayout)).toEqual({ width: 320, open: true });
  });

  it('rend une copie : modifier la valeur relue ne change pas ce qui est enregistré', () => {
    installStorage();
    const saved = ['C:/projets/lutin'];
    savePreference('directories.recent', saved);

    const loaded = loadPreference('directories.recent', [], isStringArray);
    expect(loaded).not.toBe(saved);
    loaded.push('D:/essais');

    expect(saved).toEqual(['C:/projets/lutin']);
    expect(loadPreference('directories.recent', [], isStringArray)).toEqual(['C:/projets/lutin']);
  });

  it('garde les préférences indépendantes les unes des autres', () => {
    installStorage();
    savePreference('sidebar.width', 300);
    savePreference('workbench.width', 480);
    savePreference('sidebar.width', 340);
    expect(loadPreference('sidebar.width', 288, isFiniteNumber)).toBe(340);
    expect(loadPreference('workbench.width', 288, isFiniteNumber)).toBe(480);
    expect(loadPreference('sidebar', 288, isFiniteNumber)).toBe(288);
  });

  it("rend le repli après l'enregistrement de `undefined`, que JSON ne sait pas écrire", () => {
    installStorage();
    savePreference('theme', undefined);
    expect(loadPreference('theme', 'clair', isString)).toBe('clair');
  });

  it("rend le repli après l'enregistrement d'un NaN ou d'un infini, que JSON ne sait pas écrire", () => {
    installStorage();
    for (const value of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      savePreference('sidebar.width', value);
      expect(loadPreference('sidebar.width', 288, isFiniteNumber), String(value)).toBe(288);
    }
  });
});

type Sample = [label: string, value: unknown];
type GuardCase = [name: string, guard: (value: unknown) => boolean, accepted: Sample[], refused: Sample[]];

const GUARDS: GuardCase[] = [
  [
    'isString',
    isString,
    [
      ['une chaîne', 'sombre'],
      ['une chaîne vide', ''],
    ],
    [
      ['un nombre', 42],
      ['un booléen', true],
      ['null', null],
      ['undefined', undefined],
      ['un tableau de chaînes', ['sombre']],
      ['un objet', { length: 6 }],
    ],
  ],
  [
    'isBoolean',
    isBoolean,
    [
      ['true', true],
      ['false', false],
    ],
    [
      ['le nombre 0', 0],
      ['le nombre 1', 1],
      ['la chaîne « true »', 'true'],
      ['une chaîne vide', ''],
      ['null', null],
      ['undefined', undefined],
    ],
  ],
  [
    'isFiniteNumber',
    isFiniteNumber,
    [
      ['zéro', 0],
      ['un entier', 288],
      ['un nombre négatif à virgule', -12.5],
      ['le plus grand nombre représentable', Number.MAX_VALUE],
      ['le plus petit nombre positif', Number.MIN_VALUE],
    ],
    [
      ['NaN', Number.NaN],
      ['+Infinity', Number.POSITIVE_INFINITY],
      ['-Infinity', Number.NEGATIVE_INFINITY],
      ['une chaîne numérique', '288'],
      ['un bigint', 288n],
      ['un booléen', true],
      ['null', null],
      ['undefined', undefined],
    ],
  ],
  [
    'isStringOrNull',
    isStringOrNull,
    [
      ['null', null],
      ['une chaîne', 'C:/projets/lutin'],
      ['une chaîne vide', ''],
    ],
    [
      ['undefined', undefined],
      ['le nombre 0', 0],
      ['false', false],
      ['un tableau de chaînes', ['C:/projets/lutin']],
      ['un objet', {}],
    ],
  ],
  [
    'isStringArray',
    isStringArray,
    [
      ['un tableau vide', []],
      ['un tableau de chaînes', ['C:/projets/lutin', 'D:/essais']],
      ['un tableau de chaînes vides', ['', '']],
    ],
    [
      ['un tableau mêlant chaînes et nombres', ['C:/projets/lutin', 7]],
      ['un tableau contenant null', ['C:/projets/lutin', null]],
      ['un tableau contenant undefined', [undefined]],
      ['un tableau de tableaux', [['C:/projets/lutin']]],
      ['une chaîne', 'C:/projets/lutin'],
      ['un objet indexé comme un tableau', { 0: 'C:/projets/lutin', length: 1 }],
      ['un ensemble de chaînes', new Set(['C:/projets/lutin'])],
      ['null', null],
      ['undefined', undefined],
    ],
  ],
];

describe.each(GUARDS)('%s', (_name, guard, accepted, refused) => {
  it.each(accepted)('accepte %s', (_label, value) => {
    expect(guard(value)).toBe(true);
  });

  it.each(refused)('refuse %s', (_label, value) => {
    expect(guard(value)).toBe(false);
  });
});
