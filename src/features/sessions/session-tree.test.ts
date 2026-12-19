import { describe, expect, it } from 'vitest';
import type { SessionInfo } from '@/api/types';
import { searchTokens } from '@/features/sessions/session-search';
import {
  ancestorsOf,
  branchAncestorsOf,
  buildForest,
  descendantIDs,
  filterForest,
  forkSourceOf,
  inScope,
  mergeSessions,
  missingAncestor,
  ownedChildCount,
  scopeOf,
  sessionTitle,
  UNTITLED,
  type SessionNode,
} from '@/features/sessions/session-tree';

interface Sketch {
  title?: string;
  parentID?: string;
  created?: number;
  updated?: number;
  archived?: number;
  directory?: string;
  projectID?: string;
  /** Conversation dupliquée, comme le serveur la renvoie dans `fork.sessionID`. */
  forkOf?: string;
}

function session(id: string, sketch: Sketch = {}): SessionInfo {
  const fork = sketch.forkOf ? { fork: { sessionID: sketch.forkOf, boundary: { type: 'through' } } } : {};
  return {
    ...fork,
    id,
    parentID: sketch.parentID,
    projectID: sketch.projectID ?? 'prj_fournil',
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    time: { created: sketch.created ?? 0, updated: sketch.updated ?? 0, archived: sketch.archived },
    title: sketch.title ?? id,
    location: { directory: sketch.directory ?? 'C:\\projets\\fournil' },
  };
}

const mapOf = (...sessions: SessionInfo[]): Map<string, SessionInfo> =>
  new Map(sessions.map((item) => [item.id, item]));

/** Arbre réduit aux identifiants : « a(b,c(d)) e ». */
function outline(forest: readonly SessionNode[]): string {
  const show = (node: SessionNode): string =>
    node.children.length > 0 ? `${node.session.id}(${node.children.map(show).join(',')})` : node.session.id;
  return forest.map(show).join(' ');
}

describe('titre affiché', () => {
  it('rend le titre de la conversation', () => {
    expect(sessionTitle({ title: 'Refonte des remises' })).toBe('Refonte des remises');
  });

  it('remplace un titre absent ou blanc par la mention « sans titre »', () => {
    expect(sessionTitle({})).toBe(UNTITLED);
    expect(sessionTitle({ title: '   ' })).toBe(UNTITLED);
  });
});

describe('réunion du store et des lectures à part', () => {
  it('garde les conversations des deux sources', () => {
    const merged = mergeSessions({ a: session('a') }, { b: session('b', { parentID: 'a' }) });
    expect([...merged.keys()].sort()).toEqual(['a', 'b']);
  });

  it('préfère la version la plus récemment modifiée', () => {
    const merged = mergeSessions(
      { a: session('a', { title: 'ancien', updated: 10 }) },
      { a: session('a', { title: 'récent', updated: 20 }) },
    );
    expect(merged.get('a')?.title).toBe('récent');
  });

  it('préfère le store à version égale : il porte les changements faits en direct', () => {
    const merged = mergeSessions(
      { a: session('a', { title: 'renommée ici', updated: 10 }) },
      { a: session('a', { title: 'lue avant', updated: 10 }) },
    );
    expect(merged.get('a')?.title).toBe('renommée ici');
  });
});

describe('arborescence', () => {
  it('classe les racines par dernière activité décroissante', () => {
    const forest = buildForest(mapOf(session('a', { updated: 10 }), session('b', { updated: 30 }), session('c', { updated: 20 })));
    expect(outline(forest)).toBe('b c a');
  });

  it('départage deux racines de même date de façon stable', () => {
    const one = buildForest(mapOf(session('a', { updated: 5 }), session('b', { updated: 5 })));
    const other = buildForest(mapOf(session('b', { updated: 5 }), session('a', { updated: 5 })));
    expect(outline(one)).toBe(outline(other));
  });

  it('range les sous-conversations sous leur parent, de la plus ancienne à la plus récente', () => {
    const forest = buildForest(
      mapOf(
        session('racine', { updated: 50 }),
        session('tard', { parentID: 'racine', created: 30, updated: 99 }),
        session('tot', { parentID: 'racine', created: 10 }),
        session('milieu', { parentID: 'racine', created: 20 }),
      ),
    );
    expect(outline(forest)).toBe('racine(tot,milieu,tard)');
  });

  it('imbrique sur plusieurs niveaux', () => {
    const forest = buildForest(
      mapOf(session('a'), session('b', { parentID: 'a' }), session('c', { parentID: 'b' }), session('d', { parentID: 'c' })),
    );
    expect(outline(forest)).toBe('a(b(c(d)))');
  });

  it('écarte les conversations archivées, avec ce qui en dépend', () => {
    const forest = buildForest(
      mapOf(
        session('vivante', { updated: 2 }),
        session('fille archivée', { parentID: 'vivante', archived: 5 }),
        session('fille', { parentID: 'vivante' }),
        session('archivée', { updated: 9, archived: 9 }),
        session('orpheline de fait', { parentID: 'archivée' }),
      ),
    );
    expect(outline(forest)).toBe('vivante(fille)');
  });

  it('écarte une sous-conversation dont le parent est inconnu', () => {
    expect(outline(buildForest(mapOf(session('a'), session('perdue', { parentID: 'ailleurs' }))))).toBe('a');
  });

  it('ne boucle pas sur une parenté circulaire', () => {
    const forest = buildForest(mapOf(session('a'), session('x', { parentID: 'y' }), session('y', { parentID: 'x' })));
    expect(outline(forest)).toBe('a');
  });

  it('énumère les sous-conversations d’un nœud à tous les niveaux', () => {
    const [root] = buildForest(
      mapOf(session('a'), session('b', { parentID: 'a', created: 1 }), session('c', { parentID: 'b' }), session('d', { parentID: 'a', created: 2 })),
    );
    expect(root ? descendantIDs(root) : null).toEqual(['b', 'c', 'd']);
  });
});

describe('copies (duplications)', () => {
  it('lit la source dans `fork.sessionID` et ignore une valeur mal formée', () => {
    expect(forkSourceOf(session('copie', { forkOf: 'a' }))).toBe('a');
    expect(forkSourceOf(session('a'))).toBeNull();
    expect(forkSourceOf({ ...session('b'), fork: { sessionID: 42 } } as SessionInfo)).toBeNull();
  });

  it('range une copie sous la conversation qu’elle duplique', () => {
    const forest = buildForest(mapOf(session('a', { updated: 10 }), session('copie', { forkOf: 'a', created: 20, updated: 20 })));
    expect(outline(forest)).toBe('a(copie)');
  });

  it('fait remonter la source avec l’activité de sa copie', () => {
    const forest = buildForest(
      mapOf(session('a', { updated: 10 }), session('b', { updated: 30 }), session('copie', { forkOf: 'a', updated: 50 })),
    );
    expect(outline(forest)).toBe('a(copie) b');
    expect(forest[0]?.activity).toBe(50);
  });

  it('laisse au premier niveau une copie dont la source est absente ou archivée', () => {
    expect(outline(buildForest(mapOf(session('copie', { forkOf: 'disparue' }))))).toBe('copie');
    const archived = buildForest(mapOf(session('a', { archived: 5 }), session('copie', { forkOf: 'a' })));
    expect(outline(archived)).toBe('copie');
  });

  it('déplie la source pour montrer une copie, mais ne la compte pas dans ce que la suppression emporte', () => {
    const sessions = mapOf(
      session('a'),
      session('agent', { parentID: 'a' }),
      session('copie', { forkOf: 'a' }),
      session('sous-copie', { parentID: 'copie' }),
    );
    expect(branchAncestorsOf(sessions, 'sous-copie')).toEqual(['copie', 'a']);
    expect(ancestorsOf(sessions, 'sous-copie')).toEqual(['copie']);
    expect(ownedChildCount(sessions, 'a')).toBe(1);
  });
});

describe('périmètre « Ce projet »', () => {
  const here = { directory: 'C:\\projets\\fournil', projectID: null };

  it('accepte tout sans périmètre', () => {
    expect(inScope(session('a', { directory: 'D:\\ailleurs' }), null)).toBe(true);
  });

  it('compare les dossiers sans tenir compte de la casse ni des séparateurs', () => {
    expect(inScope(session('a', { directory: 'c:/Projets/Fournil/' }), here)).toBe(true);
    expect(inScope(session('a', { directory: 'C:\\projets\\fournil-bis' }), here)).toBe(false);
  });

  it('accepte un autre dossier du même projet quand le projet est connu', () => {
    const scope = { directory: 'C:\\projets\\fournil', projectID: 'prj_fournil' };
    expect(inScope(session('a', { directory: 'C:\\projets\\fournil\\docs', projectID: 'prj_fournil' }), scope)).toBe(true);
    expect(inScope(session('a', { directory: 'C:\\projets\\moulin', projectID: 'prj_moulin' }), scope)).toBe(false);
  });

  it('ne se fie pas au projet quand il est inconnu', () => {
    expect(inScope(session('a', { directory: 'D:\\ailleurs', projectID: 'prj_fournil' }), here)).toBe(false);
  });

  it('retrouve le projet du dossier courant parmi ceux du serveur', () => {
    const projects = [
      { id: 'prj_moulin', canonical: 'C:\\projets\\moulin' },
      { id: 'prj_fournil', canonical: 'C:\\projets\\fournil' },
    ];
    expect(scopeOf('c:/projets/fournil/', projects)).toEqual({ directory: 'c:/projets/fournil/', projectID: 'prj_fournil' });
  });

  it('s’en tient au dossier quand aucun projet n’y est connu', () => {
    expect(scopeOf('C:\\projets\\fournil\\docs', [{ id: 'prj_fournil', canonical: 'C:\\projets\\fournil' }])).toEqual({
      directory: 'C:\\projets\\fournil\\docs',
      projectID: null,
    });
  });
});

describe('filtrage', () => {
  const forest = buildForest(
    mapOf(
      session('remises', { title: 'Refonte des remises', updated: 40 }),
      session('tva', { title: 'Calcul de la TVA', parentID: 'remises', created: 1 }),
      session('tests', { title: 'Écrire les tests', parentID: 'remises', created: 2 }),
      session('export', { title: 'Export CSV', updated: 30 }),
      session('moulin', { title: 'Tests du moulin', updated: 20, directory: 'D:\\moulin', projectID: 'prj_moulin' }),
    ),
  );
  const everywhere = (query: string): SessionNode[] => filterForest(forest, { scope: null, tokens: searchTokens(query) });

  it('rend tout sans périmètre ni recherche', () => {
    expect(outline(everywhere(''))).toBe('remises(tva,tests) export moulin');
  });

  it('ne garde que les racines du périmètre, avec leurs sous-conversations', () => {
    const scope = { directory: 'C:\\projets\\fournil', projectID: null };
    expect(outline(filterForest(forest, { scope, tokens: [] }))).toBe('remises(tva,tests) export');
  });

  it('garde une racine trouvée par son titre, sous-conversations comprises et repliables', () => {
    const [found, ...rest] = everywhere('remises');
    expect(rest).toEqual([]);
    expect(found ? outline([found]) : null).toBe('remises(tva,tests)');
    expect(found?.matchBelow).toBe(false);
  });

  it('garde le parent d’une sous-conversation trouvée, réduit aux branches trouvées et ouvert d’office', () => {
    const [found, ...rest] = everywhere('tva');
    expect(rest).toEqual([]);
    expect(found ? outline([found]) : null).toBe('remises(tva)');
    expect(found?.matchBelow).toBe(true);
  });

  it('cherche à la fois dans les racines et les sous-conversations', () => {
    expect(outline(everywhere('tests'))).toBe('remises(tests) moulin');
  });

  it('ignore la casse et les accents', () => {
    expect(outline(everywhere('ECRIRE'))).toBe('remises(tests)');
  });

  it('combine périmètre et recherche', () => {
    const scope = { directory: 'C:\\projets\\fournil', projectID: null };
    expect(outline(filterForest(forest, { scope, tokens: searchTokens('tests') }))).toBe('remises(tests)');
  });

  it('ne rend rien quand rien ne correspond', () => {
    expect(everywhere('introuvable')).toEqual([]);
  });

  it('trouve une conversation sans titre par sa mention', () => {
    const untitled = buildForest(mapOf(session('a', { title: '' }), session('b', { title: 'Export' })));
    expect(outline(filterForest(untitled, { scope: null, tokens: searchTokens('sans titre') }))).toBe('a');
  });

  it('ne modifie pas l’arborescence de départ', () => {
    everywhere('tva');
    expect(outline(forest)).toBe('remises(tva,tests) export moulin');
    expect(forest[0]?.matchBelow).toBe(false);
  });
});

describe('parents d’une conversation', () => {
  const sessions = mapOf(session('a'), session('b', { parentID: 'a' }), session('c', { parentID: 'b' }));

  it('remonte du plus proche à la racine', () => {
    expect(ancestorsOf(sessions, 'c')).toEqual(['b', 'a']);
    expect(ancestorsOf(sessions, 'a')).toEqual([]);
    expect(ancestorsOf(sessions, 'inconnue')).toEqual([]);
  });

  it('s’arrête sur une parenté circulaire', () => {
    const loop = mapOf(session('x', { parentID: 'y' }), session('y', { parentID: 'x' }));
    expect(ancestorsOf(loop, 'x')).toEqual(['y']);
  });

  it('signale le premier parent inconnu', () => {
    expect(missingAncestor(sessions, 'c')).toBeNull();
    expect(missingAncestor(mapOf(session('c', { parentID: 'b' })), 'c')).toBe('b');
    expect(missingAncestor(mapOf(session('b', { parentID: 'a' }), session('c', { parentID: 'b' })), 'c')).toBe('a');
    expect(missingAncestor(sessions, 'inconnue')).toBeNull();
  });
});
