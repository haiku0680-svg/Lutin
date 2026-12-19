import { describe, expect, it } from 'vitest';
import type { SessionInfo } from '@/api/types';
import { branchIDs, omitKeys, parentsToLoad, replaceChildren, RETRY_AFTER_MS } from '@/features/sessions/sub-sessions';

function session(id: string, parentID?: string, title = id): SessionInfo {
  return {
    id,
    parentID,
    projectID: 'prj',
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    time: { created: 0, updated: 0 },
    title,
    location: { directory: '/projets/fournil' },
  };
}

const record = (...sessions: SessionInfo[]): Record<string, SessionInfo> =>
  Object.fromEntries(sessions.map((item) => [item.id, item]));

describe('parents à lire', () => {
  const nothing = new Set<string>();
  const noFailure = new Map<string, number>();
  const ids = (list: readonly { id: string }[]): string[] => list.map((item) => item.id);

  it('demande les parents jamais lus', () => {
    const wanted = parentsToLoad([{ id: 'a', stamp: 1 }, { id: 'b', stamp: 2 }], {}, nothing, noFailure, 0);
    expect(ids(wanted)).toEqual(['a', 'b']);
  });

  it('laisse ceux qui n’ont pas changé depuis leur lecture', () => {
    expect(parentsToLoad([{ id: 'a', stamp: 1 }], { a: 1 }, nothing, noFailure, 0)).toEqual([]);
  });

  it('relit ceux qui ont changé depuis', () => {
    expect(ids(parentsToLoad([{ id: 'a', stamp: 5 }], { a: 1 }, nothing, noFailure, 0))).toEqual(['a']);
  });

  it('ne redemande pas une lecture déjà en file ou en cours', () => {
    expect(parentsToLoad([{ id: 'a', stamp: 1 }], {}, new Set(['a']), noFailure, 0)).toEqual([]);
  });

  it('attend avant de retenter une lecture qui vient d’échouer', () => {
    const failures = new Map([['a', 1_000]]);
    expect(parentsToLoad([{ id: 'a', stamp: 1 }], {}, nothing, failures, 1_000 + RETRY_AFTER_MS - 1)).toEqual([]);
    expect(ids(parentsToLoad([{ id: 'a', stamp: 1 }], {}, nothing, failures, 1_000 + RETRY_AFTER_MS))).toEqual(['a']);
  });
});

describe('remplacement des sous-conversations d’un parent', () => {
  it('ajoute celles que le serveur rend', () => {
    const next = replaceChildren({}, 'p', [session('x', 'p'), session('y', 'p')]);
    expect(Object.keys(next).sort()).toEqual(['x', 'y']);
  });

  it('retire celles que le serveur ne rend plus', () => {
    const next = replaceChildren(record(session('x', 'p'), session('y', 'p')), 'p', [session('y', 'p')]);
    expect(Object.keys(next)).toEqual(['y']);
  });

  it('met à jour celles qui ont changé', () => {
    const next = replaceChildren(record(session('x', 'p', 'avant')), 'p', [session('x', 'p', 'après')]);
    expect(next.x?.title).toBe('après');
  });

  it('ne touche pas aux sous-conversations des autres parents ni aux parents lus à part', () => {
    const known = record(session('p'), session('autre', 'q'), session('x', 'p'));
    const next = replaceChildren(known, 'p', []);
    expect(Object.keys(next).sort()).toEqual(['autre', 'p']);
    expect(known.x).toBeDefined();
  });
});

describe('branche d’une conversation', () => {
  const known = record(session('a1', 'a'), session('a1x', 'a1'), session('a2', 'a'), session('b1', 'b'));

  it('réunit la conversation et ses sous-conversations à tous les niveaux', () => {
    expect([...branchIDs(known, 'a')].sort()).toEqual(['a', 'a1', 'a1x', 'a2']);
    expect([...branchIDs(known, 'a1')].sort()).toEqual(['a1', 'a1x']);
  });

  it('se réduit à la conversation quand elle n’a pas de sous-conversation connue', () => {
    expect([...branchIDs(known, 'b1')]).toEqual(['b1']);
    expect([...branchIDs({}, 'inconnue')]).toEqual(['inconnue']);
  });

  it('ne boucle pas sur une parenté circulaire', () => {
    const loop = record(session('x', 'y'), session('y', 'x'));
    expect([...branchIDs(loop, 'x')].sort()).toEqual(['x', 'y']);
  });
});

describe('retrait de clés', () => {
  it('rend une copie sans les clés demandées', () => {
    expect(omitKeys({ a: 1, b: 2, c: 3 }, new Set(['a', 'c']))).toEqual({ b: 2 });
  });

  it('rend le même objet quand aucune clé n’y figure', () => {
    const source = { a: 1 };
    expect(omitKeys(source, new Set(['z']))).toBe(source);
  });
});
