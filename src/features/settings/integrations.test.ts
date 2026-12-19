import { describe, expect, it } from 'vitest';
import {
  connectedIntegrations,
  envNames,
  interactiveMethods,
  methodForm,
  methodHint,
  methodKey,
  methodLabel,
  pollDelay,
  readAttemptStatus,
  readIntegrations,
  remainingTime,
  searchIntegrations,
  type IntegrationRow,
} from '@/features/settings/integrations';

const sample = [
  {
    id: 'anthropic',
    name: 'Anthropic',
    methods: [{ type: 'key' }, { type: 'env', names: ['ANTHROPIC_API_KEY'] }],
    connections: [{ type: 'credential', id: 'crd_1', label: 'Travail', method: 'key' }],
  },
  {
    id: 'github-copilot',
    name: 'GitHub Copilot',
    methods: [
      {
        id: 'device',
        type: 'oauth',
        label: 'Login with GitHub Copilot',
        form: [{ key: 'deploymentType', type: 'string', required: true }],
      },
      { id: 'cli', type: 'command', label: 'Via la CLI', command: ['gh', 'auth', 'login'] },
      { type: 'futur', id: 'x' },
    ],
    connections: [
      { type: 'env', name: 'GITHUB_TOKEN', status: { status: 'needs_auth', message: 'Jeton expiré' } },
      { type: 'credential', id: '', label: 'sans identifiant' },
    ],
  },
  { id: 'openai', name: 'OpenAI', methods: [{ type: 'oauth', id: 'browser', label: 'Sign in with ChatGPT' }], connections: [] },
];

describe('lecture des intégrations', () => {
  const rows = readIntegrations(sample);

  it('lit les méthodes connues et ignore celles qu’on ne sait pas mener', () => {
    expect(rows.map((row) => row.methods.map(methodKey))).toEqual([
      ['key', 'env'],
      ['oauth:device', 'command:cli'],
      ['oauth:browser'],
    ]);
  });

  it('garde le formulaire d’une méthode', () => {
    const oauth = rows[1]?.methods[0];
    expect(oauth && methodForm(oauth).fields.map((field) => field.key)).toEqual(['deploymentType']);
  });

  it('lit les connexions et leur problème éventuel', () => {
    expect(rows[0]?.connections).toEqual([{ kind: 'credential', id: 'crd_1', label: 'Travail', problem: null }]);
    expect(rows[1]?.connections).toEqual([
      { kind: 'env', id: 'GITHUB_TOKEN', label: 'Variable GITHUB_TOKEN', problem: 'Jeton expiré' },
    ]);
  });

  it('nomme un identifiant sans libellé d’après sa méthode', () => {
    const [row] = readIntegrations([
      { id: 'x', name: 'X', methods: [], connections: [{ type: 'credential', id: 'c', label: '', method: 'oauth' }] },
    ]);
    expect(row?.connections[0]?.label).toBe('connexion au compte');
  });

  it('écarte les entrées illisibles et les doublons', () => {
    expect(readIntegrations([null, { id: '' }, { id: 'a' }, { id: 'a', name: 'Bis' }]).map((row) => row.name)).toEqual(['a']);
    expect(readIntegrations('rien')).toEqual([]);
  });

  it('ne garde que les intégrations connectées', () => {
    expect(connectedIntegrations(rows).map((row) => row.id)).toEqual(['anthropic', 'github-copilot']);
  });
});

describe('recherche d’une intégration', () => {
  const rows: IntegrationRow[] = [
    { id: 'arcee', name: 'Arcee (open weights)', methods: [], connections: [] },
    { id: 'openai', name: 'OpenAI', methods: [], connections: [] },
    { id: 'zen', name: 'OpenCode Zen', methods: [], connections: [] },
  ];

  it('place d’abord ce qui commence par le texte cherché', () => {
    expect(searchIntegrations(rows, 'open').map((row) => row.id)).toEqual(['openai', 'zen', 'arcee']);
  });

  it('cherche aussi dans l’identifiant, sans tenir compte de la casse', () => {
    expect(searchIntegrations(rows, 'ZEN').map((row) => row.id)).toEqual(['zen']);
  });

  it('rend tout pour une recherche vide', () => {
    expect(searchIntegrations(rows, ' ')).toHaveLength(3);
  });
});

describe('méthodes de connexion', () => {
  const [anthropic, copilot] = readIntegrations(sample);

  it('distingue les méthodes menées dans l’app des variables d’environnement', () => {
    expect(anthropic && interactiveMethods(anthropic).map(methodKey)).toEqual(['key']);
    expect(anthropic && envNames(anthropic)).toEqual(['ANTHROPIC_API_KEY']);
  });

  it('donne un libellé et une explication à chaque méthode', () => {
    expect(methodLabel({ type: 'key' })).toBe('Clé d’API');
    expect(methodLabel({ type: 'key', label: 'Jeton' })).toBe('Jeton');
    expect(methodLabel({ type: 'env', names: ['A'] })).toBe('Variable d’environnement');
    expect(methodHint({ type: 'env', names: ['A', 'B'] })).toBe('Définissez A ou B avant de lancer OpenCode.');
    const command = copilot?.methods[1];
    expect(command && methodHint(command)).toBe('OpenCode lance « gh auth login » sur votre machine.');
  });

  it('n’a pas de formulaire pour une commande', () => {
    expect(methodForm({ type: 'command', id: 'c', label: 'C', command: ['x'] }).fields).toEqual([]);
  });
});

describe('suivi d’une tentative de connexion', () => {
  const time = { created: 0, expires: 60_000 };

  it('traduit chaque état', () => {
    expect(readAttemptStatus({ status: 'pending', time })).toEqual({ phase: 'waiting', message: null });
    expect(readAttemptStatus({ status: 'pending', message: 'Ouvrez le lien', time })).toEqual({
      phase: 'waiting',
      message: 'Ouvrez le lien',
    });
    expect(readAttemptStatus({ status: 'complete', time })).toEqual({ phase: 'done', message: null });
    expect(readAttemptStatus({ status: 'failed', message: '', time })).toEqual({
      phase: 'failed',
      message: 'La connexion a échoué.',
    });
    expect(readAttemptStatus({ status: 'expired', time }).phase).toBe('expired');
  });

  it('calcule le temps restant, borné à zéro, ou rien pour une tentative sans fin', () => {
    expect(remainingTime(time, 15_000)).toBe(45_000);
    expect(remainingTime(time, 90_000)).toBe(0);
    expect(remainingTime({ created: 0, expires: 'Infinity' }, 0)).toBeNull();
  });

  it('espace les interrogations avec le temps', () => {
    expect(pollDelay(0)).toBe(1_000);
    expect(pollDelay(30_000)).toBe(2_000);
    expect(pollDelay(120_000)).toBe(4_000);
  });
});
