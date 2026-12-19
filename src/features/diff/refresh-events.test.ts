/** Tri des événements du serveur : lesquels périment les modifications affichées. */
import { describe, expect, it } from 'vitest';
import { affectsRepository, shouldRefresh, type RefreshContext, type RefreshEvent } from '@/features/diff/refresh-events';

const DIRECTORY = 'C:/projets/fournil';

const context = (overrides: Partial<RefreshContext> = {}): RefreshContext => ({
  source: 'session',
  sessionID: 'ses_1',
  directory: DIRECTORY,
  busy: false,
  ...overrides,
});

const stepEnded = (sessionID: string, directory?: string): RefreshEvent => ({
  id: 'evt_1',
  type: 'session.step.ended',
  location: directory === undefined ? undefined : { directory },
  data: {
    sessionID,
    assistantMessageID: 'msg_1',
    finish: 'stop',
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
  },
});

const fileChanged = (file: string, directory?: string): RefreshEvent => ({
  id: 'evt_2',
  type: 'filesystem.changed',
  location: directory === undefined ? undefined : { directory },
  data: { file, event: 'change' },
});

const branchUpdated: RefreshEvent = { id: 'evt_3', type: 'vcs.branch.updated', data: { branch: 'main' } };

const executionStarted = (sessionID: string): RefreshEvent => ({
  id: 'evt_4',
  type: 'session.execution.started',
  data: { sessionID },
});

describe('affectsRepository', () => {
  it.each<[string, boolean]>([
    ['src/panier.ts', true],
    ['C:\\projets\\fournil\\src\\panier.ts', true],
    ['.gitignore', true],
    ['.github/workflows/ci.yml', true],
    ['.git/HEAD', true],
    ['.git/refs/heads/feat/remises', true],
    ['.git/packed-refs', true],
    ['C:/projets/fournil/.git/refs/heads/main', true],
    ['.git', false],
    ['C:/projets/fournil/.git', false],
    ['.git/index', false],
    ['.git/index.lock', false],
    ['.git/objects/ab/cdef0123', false],
    ['.git/logs/HEAD', false],
    ['C:\\projets\\fournil\\.git\\index', false],
    ['vendor/lib/.git/FETCH_HEAD', false],
  ])('%s → %s', (file, expected) => {
    expect(affectsRepository(file)).toBe(expected);
  });
});

describe('shouldRefresh — modifications de la conversation', () => {
  it('recharge à la fin d’une étape de cette conversation', () => {
    expect(shouldRefresh(stepEnded('ses_1'), context())).toBe(true);
  });

  it('ignore les étapes d’une autre conversation', () => {
    expect(shouldRefresh(stepEnded('ses_2'), context())).toBe(false);
  });

  it('ignore tout quand aucune conversation n’est ouverte', () => {
    expect(shouldRefresh(stepEnded('ses_1'), context({ sessionID: null }))).toBe(false);
  });

  it('ne suit le disque que pendant que l’agent travaille', () => {
    expect(shouldRefresh(fileChanged('src/panier.ts'), context())).toBe(false);
    expect(shouldRefresh(fileChanged('src/panier.ts'), context({ busy: true }))).toBe(true);
    expect(shouldRefresh(fileChanged('.git/index'), context({ busy: true }))).toBe(false);
  });

  it('ignore un changement de branche', () => {
    expect(shouldRefresh(branchUpdated, context())).toBe(false);
  });

  it('recharge au début d’un tour de cette conversation, car « le dernier tour » change', () => {
    expect(shouldRefresh(executionStarted('ses_1'), context())).toBe(true);
    expect(shouldRefresh(executionStarted('ses_2'), context())).toBe(false);
  });
});

describe('shouldRefresh — modifications du dépôt', () => {
  const working = context({ source: 'working' });

  it('recharge quand un fichier change sur le disque', () => {
    expect(shouldRefresh(fileChanged('src/panier.ts'), working)).toBe(true);
  });

  it('ignore la cuisine interne de git, mais pas un commit ni un changement de branche', () => {
    expect(shouldRefresh(fileChanged('.git/index'), working)).toBe(false);
    expect(shouldRefresh(fileChanged('.git/refs/heads/main'), working)).toBe(true);
    expect(shouldRefresh(branchUpdated, context({ source: 'branch' }))).toBe(true);
    expect(shouldRefresh(branchUpdated, context({ source: 'committed' }))).toBe(true);
  });

  it('recharge à la fin d’une étape de n’importe quelle conversation du dossier', () => {
    expect(shouldRefresh(stepEnded('ses_2'), working)).toBe(true);
    expect(shouldRefresh(stepEnded('ses_2'), context({ source: 'branch', sessionID: null }))).toBe(true);
  });

  it('n’a rien à recharger au début d’un tour : rien n’est encore écrit', () => {
    expect(shouldRefresh(executionStarted('ses_1'), working)).toBe(false);
  });
});

describe('shouldRefresh — dossier de l’événement', () => {
  it('ignore les événements d’un autre projet', () => {
    expect(shouldRefresh(stepEnded('ses_1', 'C:/projets/autre'), context())).toBe(false);
    expect(shouldRefresh(fileChanged('src/a.ts', 'C:/projets/autre'), context({ source: 'working' }))).toBe(false);
  });

  it('reconnaît son dossier malgré la casse et les séparateurs de Windows', () => {
    expect(shouldRefresh(stepEnded('ses_1', 'c:\\Projets\\Fournil\\'), context())).toBe(true);
  });

  it('accepte un événement qui ne dit pas d’où il vient', () => {
    expect(shouldRefresh(fileChanged('src/a.ts'), context({ source: 'working' }))).toBe(true);
  });
});
