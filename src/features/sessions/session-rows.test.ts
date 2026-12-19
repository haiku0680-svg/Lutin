import { describe, expect, it } from 'vitest';
import type { SessionInfo } from '@/api/types';
import {
  groupRows,
  NO_EXPANSION,
  reopenMatches,
  revealBranches,
  rowAfterRemoval,
  sameRow,
  setBranchOpen,
  treeMove,
  typeaheadTarget,
  type Expansion,
  type SessionRowModel,
} from '@/features/sessions/session-rows';
import { searchTokens } from '@/features/sessions/session-search';
import { buildForest, filterForest } from '@/features/sessions/session-tree';

// Dates locales : le regroupement par jour suit le fuseau de la machine.
const NOW = new Date(2026, 11, 3, 15, 0).getTime();
const TODAY = new Date(2026, 11, 3, 9, 30).getTime();
const YESTERDAY = new Date(2026, 11, 2, 23, 50).getTime();
const THIS_WEEK = new Date(2026, 10, 29, 12, 0).getTime();
const LONG_AGO = new Date(2026, 8, 14, 8, 0).getTime();

function session(id: string, updated: number, parentID?: string, created = 0): SessionInfo {
  return {
    id,
    parentID,
    projectID: 'prj',
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    time: { created, updated },
    title: id,
    location: { directory: '/projets/fournil' },
  };
}

const forestOf = (...sessions: SessionInfo[]) => buildForest(new Map(sessions.map((item) => [item.id, item])));

const expansion = (expanded: string[] = [], collapsedMatches: string[] = []): Expansion => ({
  expanded: new Set(expanded),
  collapsedMatches: new Set(collapsedMatches),
});

/** Une branche à trois niveaux et deux autres racines, toutes d'aujourd'hui. */
const family = forestOf(
  session('a', TODAY + 3),
  session('a1', TODAY, 'a', 1),
  session('a1x', TODAY, 'a1', 1),
  session('a1y', TODAY, 'a1', 2),
  session('a2', TODAY, 'a', 2),
  session('b', TODAY + 2),
  session('c', TODAY + 1),
);

const flat = (expanded: string[] = []): SessionRowModel[] =>
  groupRows(family, expansion(expanded), NOW).flatMap((group) => group.rows);
const ids = (rows: readonly SessionRowModel[]): string => rows.map((row) => row.id).join(' ');
const byID = (rows: readonly SessionRowModel[], id: string): SessionRowModel | undefined => rows.find((row) => row.id === id);

describe('regroupement par jour', () => {
  const groups = groupRows(
    forestOf(session('ancienne', LONG_AGO), session('hier', YESTERDAY), session('matin', TODAY), session('semaine', THIS_WEEK), session('midi', TODAY + 1)),
    expansion(),
    NOW,
  );

  it('range les conversations sous le jour de leur dernière activité, du plus récent au plus ancien', () => {
    expect(groups.map((group) => `${group.bucket}: ${ids(group.rows)}`)).toEqual([
      'today: midi matin',
      'yesterday: hier',
      'week: semaine',
      'older: ancienne',
    ]);
  });

  it('compte les conversations de premier niveau de chaque groupe', () => {
    expect(groups.map((group) => group.count)).toEqual([2, 1, 1, 1]);
  });

  it('range une branche sous le jour de son activité la plus récente, copie comprise', () => {
    const copy = { ...session('copie', TODAY), fork: { sessionID: 'source' } };
    const rows = groupRows(forestOf(session('source', LONG_AGO), copy), expansion(['source']), NOW);
    expect(rows.map((group) => `${group.bucket}: ${ids(group.rows)}`)).toEqual(['today: source copie']);
  });

  it('omet les groupes vides', () => {
    const only = groupRows(forestOf(session('ancienne', LONG_AGO)), expansion(), NOW);
    expect(only.map((group) => group.bucket)).toEqual(['older']);
    expect(groupRows([], expansion(), NOW)).toEqual([]);
  });

  it('laisse une sous-conversation dans le groupe de sa racine, quelle que soit sa propre date', () => {
    const mixed = groupRows(forestOf(session('racine', TODAY), session('fille', LONG_AGO, 'racine')), expansion(['racine']), NOW);
    expect(mixed.map((group) => `${group.bucket}: ${ids(group.rows)}`)).toEqual(['today: racine fille']);
    expect(mixed[0]?.count).toBe(1);
    expect(byID(mixed[0]?.rows ?? [], 'fille')?.bucket).toBe('today');
  });
});

describe('mise à plat', () => {
  it('n’affiche que les racines tant que rien n’est déplié', () => {
    expect(ids(flat())).toBe('a b c');
  });

  it('insère les sous-conversations d’une branche dépliée juste sous leur parent', () => {
    expect(ids(flat(['a']))).toBe('a a1 a2 b c');
    expect(ids(flat(['a', 'a1']))).toBe('a a1 a1x a1y a2 b c');
  });

  it('ignore un nœud déplié dont le parent est replié', () => {
    expect(ids(flat(['a1']))).toBe('a b c');
  });

  it('donne à chaque ligne son niveau, son parent, son rang et le nombre de ses sous-conversations', () => {
    const rows = flat(['a', 'a1']);
    expect(byID(rows, 'a')).toMatchObject({ level: 1, parentID: null, posInSet: 1, setSize: 3, childCount: 2, expanded: true });
    expect(byID(rows, 'a1')).toMatchObject({ level: 2, parentID: 'a', posInSet: 1, setSize: 2, childCount: 2, expanded: true });
    expect(byID(rows, 'a1y')).toMatchObject({ level: 3, parentID: 'a1', posInSet: 2, setSize: 2, childCount: 0, expanded: null });
    expect(byID(rows, 'c')).toMatchObject({ level: 1, posInSet: 3, setSize: 3, expanded: null });
  });

  it('trace les filets : té pour une sœur suivie, coude pour la dernière, filet continu sous un té', () => {
    const rows = flat(['a', 'a1']);
    expect(byID(rows, 'a')?.guides).toBe('');
    expect(byID(rows, 'a1')?.guides).toBe('├');
    expect(byID(rows, 'a1x')?.guides).toBe('│├');
    expect(byID(rows, 'a1y')?.guides).toBe('│└');
    expect(byID(rows, 'a2')?.guides).toBe('└');
  });

  it('laisse un blanc sous un coude', () => {
    const rows = groupRows(
      forestOf(session('r', TODAY), session('seule', TODAY, 'r'), session('petite', TODAY, 'seule')),
      expansion(['r', 'seule']),
      NOW,
    ).flatMap((group) => group.rows);
    expect(byID(rows, 'petite')?.guides).toBe(' └');
  });

  it('retient ce qu’un repli masque, à tous les niveaux', () => {
    expect(byID(flat(), 'a')?.hidden).toBe('a1,a1x,a1y,a2');
    expect(byID(flat(['a']), 'a')?.hidden).toBe('');
    expect(byID(flat(['a']), 'a1')?.hidden).toBe('a1x,a1y');
    expect(byID(flat(), 'b')?.hidden).toBe('');
  });

  it('ouvre d’office une branche trouvée par la recherche, que l’utilisateur peut replier', () => {
    const found = filterForest(family, { scope: null, tokens: searchTokens('a1y') });
    expect(ids(groupRows(found, expansion(), NOW).flatMap((group) => group.rows))).toBe('a a1 a1y');
    expect(ids(groupRows(found, expansion([], ['a1']), NOW).flatMap((group) => group.rows))).toBe('a a1');
    expect(ids(groupRows(found, expansion([], ['a']), NOW).flatMap((group) => group.rows))).toBe('a');
  });
});

describe('branches dépliées', () => {
  const members = (value: Expansion): string =>
    `${[...value.expanded].join(',')} | ${[...value.collapsedMatches].join(',')}`;

  it('déplie puis replie une branche à la demande', () => {
    const open = setBranchOpen(NO_EXPANSION, 'a', true);
    expect(members(open)).toBe('a | ');
    expect(members(setBranchOpen(open, 'a', false))).toBe(' | a');
  });

  it('fait valoir le choix de l’utilisateur avec ou sans recherche', () => {
    const found = filterForest(family, { scope: null, tokens: searchTokens('a1y') });
    const closed = setBranchOpen(NO_EXPANSION, 'a', false);
    expect(ids(groupRows(found, closed, NOW).flatMap((group) => group.rows))).toBe('a');
    const reopened = setBranchOpen(closed, 'a', true);
    expect(ids(groupRows(found, reopened, NOW).flatMap((group) => group.rows))).toBe('a a1 a1y');
    expect(ids(groupRows(family, reopened, NOW).flatMap((group) => group.rows))).toBe('a a1 a2 b c');
  });

  it('rend le même objet quand rien ne change', () => {
    const open = setBranchOpen(NO_EXPANSION, 'a', true);
    expect(setBranchOpen(open, 'a', true)).toBe(open);
    expect(revealBranches(open, ['a'])).toBe(open);
    expect(revealBranches(open, [])).toBe(open);
    expect(reopenMatches(open)).toBe(open);
  });

  it('déplie tous les parents d’une conversation à montrer', () => {
    const revealed = revealBranches(setBranchOpen(NO_EXPANSION, 'a1', false), ['a1', 'a']);
    expect(ids(groupRows(family, revealed, NOW).flatMap((group) => group.rows))).toBe('a a1 a1x a1y a2 b c');
    expect(members(revealed)).toBe('a1,a | ');
  });

  it('rouvre, à chaque nouvelle recherche, les branches trouvées que l’utilisateur avait repliées', () => {
    const closed = setBranchOpen(setBranchOpen(NO_EXPANSION, 'b', true), 'a', false);
    expect(members(reopenMatches(closed))).toBe('b | ');
  });

  it('ne modifie pas l’état de départ', () => {
    setBranchOpen(NO_EXPANSION, 'a', true);
    expect(members(NO_EXPANSION)).toBe(' | ');
  });
});

describe('comparaison de deux lignes', () => {
  it('reconnaît deux mises à plat identiques', () => {
    const before = flat(['a']);
    const after = flat(['a']);
    expect(before.every((row, index) => sameRow(row, after[index] ?? row))).toBe(true);
    expect(before[0]).not.toBe(after[0]);
  });

  it('voit un dépliage et un changement de conversation', () => {
    const closed = byID(flat(), 'a');
    const open = byID(flat(['a']), 'a');
    expect(closed && open ? sameRow(closed, open) : null).toBe(false);
    expect(closed ? sameRow(closed, { ...closed, session: { ...closed.session, title: 'autre' } }) : null).toBe(false);
  });
});

describe('déplacements au clavier', () => {
  const rows = flat(['a']);

  it('descend et monte d’une ligne, sans sortir de la liste', () => {
    expect(treeMove(rows, 'a', 'ArrowDown')).toEqual({ kind: 'focus', id: 'a1' });
    expect(treeMove(rows, 'a2', 'ArrowDown')).toEqual({ kind: 'focus', id: 'b' });
    expect(treeMove(rows, 'b', 'ArrowUp')).toEqual({ kind: 'focus', id: 'a2' });
    expect(treeMove(rows, 'a', 'ArrowUp')).toBeNull();
    expect(treeMove(rows, 'c', 'ArrowDown')).toBeNull();
  });

  it('va au début et à la fin', () => {
    expect(treeMove(rows, 'b', 'Home')).toEqual({ kind: 'focus', id: 'a' });
    expect(treeMove(rows, 'b', 'End')).toEqual({ kind: 'focus', id: 'c' });
  });

  it('déplie avec la flèche droite, puis entre dans la branche', () => {
    expect(treeMove(flat(), 'a', 'ArrowRight')).toEqual({ kind: 'expand', id: 'a' });
    expect(treeMove(rows, 'a', 'ArrowRight')).toEqual({ kind: 'focus', id: 'a1' });
    expect(treeMove(rows, 'a1', 'ArrowRight')).toEqual({ kind: 'expand', id: 'a1' });
    expect(treeMove(rows, 'b', 'ArrowRight')).toBeNull();
  });

  it('replie avec la flèche gauche, sinon remonte au parent', () => {
    expect(treeMove(rows, 'a', 'ArrowLeft')).toEqual({ kind: 'collapse', id: 'a' });
    expect(treeMove(rows, 'a2', 'ArrowLeft')).toEqual({ kind: 'focus', id: 'a' });
    expect(treeMove(rows, 'a1', 'ArrowLeft')).toEqual({ kind: 'focus', id: 'a' });
    expect(treeMove(rows, 'b', 'ArrowLeft')).toBeNull();
  });

  it('reprend à un bout quand la ligne de départ n’est plus affichée', () => {
    expect(treeMove(rows, 'disparue', 'ArrowDown')).toEqual({ kind: 'focus', id: 'a' });
    expect(treeMove(rows, null, 'ArrowUp')).toEqual({ kind: 'focus', id: 'c' });
    expect(treeMove(rows, null, 'ArrowRight')).toEqual({ kind: 'focus', id: 'a' });
  });

  it('ne fait rien dans une liste vide', () => {
    expect(treeMove([], null, 'ArrowDown')).toBeNull();
    expect(treeMove([], 'a', 'End')).toBeNull();
  });
});

describe('focus après une disparition', () => {
  const rows = flat(['a', 'a1']);

  it('passe à la ligne suivante, par-dessus les sous-conversations emportées', () => {
    expect(rowAfterRemoval(rows, 'a')).toBe('b');
    expect(rowAfterRemoval(rows, 'a1')).toBe('a2');
    expect(rowAfterRemoval(rows, 'a1x')).toBe('a1y');
    expect(rowAfterRemoval(rows, 'a2')).toBe('b');
  });

  it('revient à la ligne précédente quand c’était la dernière', () => {
    const lone = groupRows(forestOf(session('r', TODAY), session('f', TODAY, 'r')), expansion(['r']), NOW);
    expect(rowAfterRemoval(rows, 'c')).toBe('b');
    expect(rowAfterRemoval(lone[0]?.rows ?? [], 'f')).toBe('r');
  });

  it('ne propose rien quand la liste se vide ou que la ligne est inconnue', () => {
    expect(rowAfterRemoval(groupRows(forestOf(session('seule', TODAY)), expansion(), NOW)[0]?.rows ?? [], 'seule')).toBeNull();
    expect(rowAfterRemoval(rows, 'inconnue')).toBeNull();
  });
});

describe('saisie de la première lettre', () => {
  const rows = groupRows(
    forestOf(session('Export', TODAY + 4), session('Écrire', TODAY + 3), session('Remises', TODAY + 2), session('essai', TODAY + 1)),
    expansion(),
    NOW,
  ).flatMap((group) => group.rows);

  it('va à la prochaine ligne qui commence par la lettre, sans tenir compte des accents ni de la casse', () => {
    expect(typeaheadTarget(rows, 'Export', 'e')).toBe('Écrire');
    expect(typeaheadTarget(rows, 'Écrire', 'E')).toBe('essai');
  });

  it('repart du début après la dernière', () => {
    expect(typeaheadTarget(rows, 'essai', 'e')).toBe('Export');
    expect(typeaheadTarget(rows, null, 'r')).toBe('Remises');
  });

  it('ne propose rien quand aucune ligne ne commence ainsi', () => {
    expect(typeaheadTarget(rows, 'Export', 'z')).toBeNull();
    expect(typeaheadTarget([], null, 'e')).toBeNull();
  });
});
