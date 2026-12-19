/** Tests de `tree-model.ts` : tri, cache des dossiers, mise à plat et navigation au clavier. */
import { describe, expect, it } from 'vitest';
import type { FsEntry } from '@/api/types';
import {
  buildGhostIndex,
  cleanEntries,
  compareEntries,
  directoriesToLoad,
  edgeRow,
  EMPTY_TREE,
  flattenTree,
  isHiddenPath,
  MAX_CHILDREN,
  parentRow,
  sortEntries,
  stepRow,
  treeReducer,
  typeAheadRow,
  visibleDirectories,
  type TreeAction,
  type TreeRow,
  type TreeState,
} from '@/features/files/tree-model';

const file = (path: string): FsEntry => ({ path, type: 'file' });
const dir = (path: string): FsEntry => ({ path, type: 'directory' });

function run(actions: readonly TreeAction[], from: TreeState = EMPTY_TREE): TreeState {
  return actions.reduce(treeReducer, from);
}

const loaded = (path: string, entries: FsEntry[]): TreeAction => ({ type: 'load-succeeded', path, entries });

/** Projet d'exemple : la racine et `src` sont lus, `src` est déplié. */
function sample(): TreeState {
  return run([
    loaded('', [file('README.md'), dir('src'), dir('docs'), file('package.json')]),
    { type: 'toggled', path: 'src' },
    loaded('src', [file('src/tva.ts'), dir('src/utils'), file('src/panier.ts')]),
  ]);
}

const names = (rows: readonly TreeRow[]): string[] => rows.map((row) => (row.kind === 'entry' ? row.path : `(${row.note}) ${row.parent}`));

describe('sortEntries', () => {
  it('place les dossiers avant les fichiers', () => {
    expect(sortEntries([file('b.ts'), dir('z'), file('a.ts'), dir('a')]).map((entry) => entry.path)).toEqual(['a', 'z', 'a.ts', 'b.ts']);
  });

  it('ignore la casse et les accents', () => {
    expect(sortEntries([file('Zèbre.md'), file('abeille.md'), file('Écureuil.md'), file('chat.md')]).map((entry) => entry.path)).toEqual([
      'abeille.md',
      'chat.md',
      'Écureuil.md',
      'Zèbre.md',
    ]);
  });

  it('classe les nombres selon leur valeur', () => {
    expect(sortEntries([file('page10.md'), file('page2.md'), file('page1.md')]).map((entry) => entry.path)).toEqual([
      'page1.md',
      'page2.md',
      'page10.md',
    ]);
  });

  it('compare les noms, pas les chemins entiers', () => {
    expect(sortEntries([file('src/zeta/b.ts'), file('src/alpha/c.ts'), file('src/a.ts')]).map((entry) => entry.path)).toEqual([
      'src/a.ts',
      'src/zeta/b.ts',
      'src/alpha/c.ts',
    ]);
  });

  it('départage de façon stable deux noms qui ne diffèrent que par la casse', () => {
    expect(compareEntries(file('README.md'), file('readme.md'))).toBeLessThan(0);
    expect(compareEntries(file('readme.md'), file('README.md'))).toBeGreaterThan(0);
    expect(compareEntries(file('a.ts'), file('a.ts'))).toBe(0);
  });

  it('écarte le dépôt git, les doublons et les entrées mal formées', () => {
    const raw = [dir('.git'), file('a.ts'), file('a.ts'), { path: 12, type: 'file' }, { path: 'b.ts', type: 'lien' }, null] as unknown as FsEntry[];
    expect(sortEntries(raw)).toEqual([file('a.ts')]);
  });
});

describe('cleanEntries', () => {
  it('conserve l’ordre reçu', () => {
    expect(cleanEntries([file('b.ts'), dir('a'), file('a.ts')]).map((entry) => entry.path)).toEqual(['b.ts', 'a', 'a.ts']);
  });

  it('écarte ce qui se trouve dans le dépôt git', () => {
    expect(cleanEntries([file('.git/config'), file('src/.git/HEAD'), file('.gitignore')])).toEqual([file('.gitignore')]);
  });
});

describe('isHiddenPath', () => {
  it('ne cache que le dossier « .git » lui-même', () => {
    expect(isHiddenPath('.git')).toBe(true);
    expect(isHiddenPath('.git/objects/ab')).toBe(true);
    expect(isHiddenPath('.gitignore')).toBe(false);
    expect(isHiddenPath('.github/workflows/ci.yml')).toBe(false);
  });
});

describe('treeReducer', () => {
  it('marque un dossier en cours de lecture', () => {
    expect(run([{ type: 'load-started', path: '' }]).dirs['']).toEqual({ status: 'loading', entries: [] });
  });

  it('range et trie la liste reçue', () => {
    const state = run([{ type: 'load-started', path: '' }, loaded('', [file('b.ts'), dir('src')])]);
    expect(state.dirs['']).toEqual({ status: 'ready', entries: [dir('src'), file('b.ts')] });
  });

  it('garde la liste affichée pendant une relecture', () => {
    const before = sample();
    expect(treeReducer(before, { type: 'load-started', path: 'src' })).toBe(before);
  });

  it('ne change rien quand la relecture rend la même liste', () => {
    const before = sample();
    expect(treeReducer(before, loaded('src', [dir('src/utils'), file('src/panier.ts'), file('src/tva.ts')]))).toBe(before);
  });

  it('oublie un sous-dossier lu qui a disparu de la liste', () => {
    const before = run([{ type: 'toggled', path: 'src/utils' }, loaded('src/utils', [file('src/utils/format.ts')])], sample());
    const after = treeReducer(before, loaded('src', [file('src/tva.ts')]));
    expect(Object.keys(after.dirs).sort()).toEqual(['', 'src']);
  });

  it('garde les sous-dossiers lus qui figurent toujours dans la liste', () => {
    const before = run([{ type: 'toggled', path: 'src/utils' }, loaded('src/utils', [file('src/utils/format.ts')])], sample());
    const after = treeReducer(before, loaded('', [dir('src'), file('LISEZMOI.md')]));
    expect(Object.keys(after.dirs).sort()).toEqual(['', 'src', 'src/utils']);
  });

  it('retient l’échec d’une première lecture', () => {
    const state = run([{ type: 'load-started', path: 'src' }, { type: 'load-failed', path: 'src', message: 'Accès refusé', missing: false }]);
    expect(state.dirs.src).toEqual({ status: 'error', entries: [], error: 'Accès refusé', missing: false });
  });

  it('garde la liste affichée quand une relecture échoue', () => {
    const before = sample();
    expect(treeReducer(before, { type: 'load-failed', path: 'src', message: 'Serveur injoignable', missing: false })).toBe(before);
  });

  it('remplace la liste par l’erreur quand le dossier a disparu', () => {
    const after = treeReducer(sample(), { type: 'load-failed', path: 'src', message: 'Directory not found', missing: true });
    expect(after.dirs.src).toMatchObject({ status: 'error', missing: true });
  });

  it('relance la lecture d’un dossier en échec', () => {
    const failed = run([{ type: 'load-failed', path: '', message: 'Serveur injoignable', missing: false }]);
    expect(treeReducer(failed, { type: 'load-started', path: '' }).dirs['']).toEqual({ status: 'loading', entries: [] });
  });

  it('déplie puis replie un dossier', () => {
    const open = treeReducer(EMPTY_TREE, { type: 'toggled', path: 'src' });
    expect([...open.expanded]).toEqual(['src']);
    expect([...treeReducer(open, { type: 'toggled', path: 'src' }).expanded]).toEqual([]);
  });

  it('déplie les parents d’un fichier à révéler, pas le fichier', () => {
    const state = treeReducer(EMPTY_TREE, { type: 'revealed', path: 'src/utils/format.ts' });
    expect([...state.expanded].sort()).toEqual(['src', 'src/utils']);
  });

  it('déplie un dossier avec ses parents', () => {
    const state = treeReducer(EMPTY_TREE, { type: 'expanded', path: 'src/utils' });
    expect([...state.expanded].sort()).toEqual(['src', 'src/utils']);
  });

  it('ne change rien quand tout est déjà déplié', () => {
    const before = sample();
    expect(treeReducer(before, { type: 'revealed', path: 'src/tva.ts' })).toBe(before);
    expect(treeReducer(before, { type: 'collapsed', path: 'docs' })).toBe(before);
  });

  it('replie tout', () => {
    expect(treeReducer(sample(), { type: 'collapsed-all' }).expanded.size).toBe(0);
  });

  it('oublie les dossiers lus qui ne sont plus à l’écran', () => {
    const before = run([{ type: 'collapsed', path: 'src' }], sample());
    expect(Object.keys(treeReducer(before, { type: 'pruned' }).dirs)).toEqual(['']);
  });

  it('oublie un dossier supprimé, son contenu et son dépliage', () => {
    const before = run([{ type: 'toggled', path: 'src/utils' }, loaded('src/utils', [file('src/utils/format.ts')])], sample());
    const after = treeReducer(before, { type: 'removed', path: 'src' });
    expect(Object.keys(after.dirs)).toEqual(['']);
    expect(after.expanded.size).toBe(0);
  });
});

describe('visibleDirectories', () => {
  it('commence toujours par la racine', () => {
    expect(visibleDirectories(EMPTY_TREE)).toEqual(['']);
  });

  it('suit les dossiers dépliés, les parents avant leurs enfants', () => {
    const state = run([{ type: 'toggled', path: 'src/utils' }, { type: 'toggled', path: 'docs' }], sample());
    expect(visibleDirectories(state)).toEqual(['', 'docs', 'src', 'src/utils']);
  });

  it('attend qu’un parent soit lu avant de descendre', () => {
    const state = run([loaded('', [dir('src')]), { type: 'expanded', path: 'src/utils' }]);
    expect(visibleDirectories(state)).toEqual(['', 'src']);
  });

  it('ignore un dossier déplié qui n’existe pas dans son parent', () => {
    const state = run([{ type: 'toggled', path: 'fantome' }], sample());
    expect(visibleDirectories(state)).toEqual(['', 'src']);
  });
});

describe('flattenTree', () => {
  it('ne produit aucune ligne tant que la racine n’est pas lue', () => {
    expect(flattenTree(EMPTY_TREE)).toEqual([]);
    expect(flattenTree(run([{ type: 'load-started', path: '' }]))).toEqual([]);
  });

  it('met à plat les dossiers dépliés, enfants sous leur parent', () => {
    expect(names(flattenTree(sample()))).toEqual(['docs', 'src', 'src/utils', 'src/panier.ts', 'src/tva.ts', 'package.json', 'README.md']);
  });

  it('renseigne la profondeur, le parent et le rang de chaque ligne', () => {
    const rows = flattenTree(sample());
    expect(rows.find((row) => row.id === 'src')).toMatchObject({ depth: 0, parent: '', position: 2, setSize: 4, expanded: true, busy: false });
    expect(rows.find((row) => row.id === 'src/panier.ts')).toMatchObject({ name: 'panier.ts', depth: 1, parent: 'src', position: 2, setSize: 3 });
  });

  it('signale un dossier déplié dont la liste n’est pas encore arrivée', () => {
    const rows = flattenTree(run([{ type: 'toggled', path: 'docs' }], sample()));
    expect(rows.find((row) => row.id === 'docs')).toMatchObject({ expanded: true, busy: true });
    expect(names(rows).slice(0, 2)).toEqual(['docs', '(loading) docs']);
  });

  it('signale un dossier vide et un dossier illisible', () => {
    const state = run(
      [
        { type: 'toggled', path: 'docs' },
        loaded('docs', []),
        { type: 'toggled', path: 'src/utils' },
        { type: 'load-failed', path: 'src/utils', message: 'Accès refusé', missing: false },
      ],
      sample(),
    );
    const rows = flattenTree(state);
    expect(names(rows)).toEqual([
      'docs',
      '(empty) docs',
      'src',
      'src/utils',
      '(error) src/utils',
      'src/panier.ts',
      'src/tva.ts',
      'package.json',
      'README.md',
    ]);
    expect(rows.find((row) => row.kind === 'note' && row.note === 'error')).toMatchObject({ depth: 2, message: 'Accès refusé' });
  });

  it('abrège un dossier démesuré et dit combien d’entrées manquent', () => {
    const many = Array.from({ length: MAX_CHILDREN + 25 }, (_, index) => file(`f${index}.txt`));
    const rows = flattenTree(run([loaded('', many)]));
    expect(rows).toHaveLength(MAX_CHILDREN + 1);
    expect(rows[rows.length - 1]).toMatchObject({ kind: 'note', note: 'more', hidden: 25, depth: 0 });
    expect(rows[0]).toMatchObject({ setSize: MAX_CHILDREN + 25 });
  });

  it('fait réapparaître les fichiers supprimés à leur place', () => {
    const rows = flattenTree(sample(), buildGhostIndex(['src/remise.ts', 'LICENCE']));
    expect(names(rows)).toEqual(['docs', 'src', 'src/utils', 'src/panier.ts', 'src/remise.ts', 'src/tva.ts', 'LICENCE', 'package.json', 'README.md']);
    expect(rows.find((row) => row.id === 'src/remise.ts')).toMatchObject({ ghost: true, type: 'file' });
    expect(rows.find((row) => row.id === 'src/tva.ts')).toMatchObject({ ghost: false });
  });

  it('reconstitue un dossier supprimé avec ses fichiers', () => {
    const ghosts = buildGhostIndex(['archives/2024/bilan.md']);
    const state = run([{ type: 'expanded', path: 'archives/2024' }], sample());
    const rows = flattenTree(state, ghosts);
    expect(names(rows).slice(0, 3)).toEqual(['archives', 'archives/2024', 'archives/2024/bilan.md']);
    expect(rows[0]).toMatchObject({ ghost: true, type: 'directory', busy: false, expanded: true });
    expect(rows[2]).toMatchObject({ ghost: true, depth: 2 });
  });

  it('ne double pas un fichier supprimé puis recréé', () => {
    const rows = flattenTree(sample(), buildGhostIndex(['src/tva.ts']));
    expect(rows.filter((row) => row.id === 'src/tva.ts')).toHaveLength(1);
    expect(rows.find((row) => row.id === 'src/tva.ts')).toMatchObject({ ghost: false });
  });
});

describe('navigation au clavier', () => {
  const state = run(
    [{ type: 'toggled', path: 'src/utils' }, { type: 'load-failed', path: 'src/utils', message: 'Accès refusé', missing: false }, { type: 'toggled', path: 'docs' }],
    sample(),
  );
  // docs, (loading) docs, src, src/utils, (error) src/utils, src/panier.ts, src/tva.ts, package.json, README.md
  const rows = flattenTree(state);

  it('descend et monte en sautant les lignes d’information', () => {
    expect(stepRow(rows, 0, 1)).toBe(2);
    expect(stepRow(rows, 2, -1)).toBe(0);
  });

  it('s’arrête sur un échec, pour pouvoir réessayer', () => {
    expect(stepRow(rows, 3, 1)).toBe(4);
  });

  it('reste sur place aux extrémités', () => {
    expect(stepRow(rows, 0, -1)).toBe(0);
    expect(stepRow(rows, rows.length - 1, 1)).toBe(rows.length - 1);
  });

  it('trouve la première et la dernière ligne', () => {
    expect(edgeRow(rows, 'first')).toBe(0);
    expect(edgeRow(rows, 'last')).toBe(rows.length - 1);
    expect(edgeRow([], 'first')).toBe(-1);
    expect(edgeRow([], 'last')).toBe(-1);
  });

  it('remonte au dossier parent', () => {
    expect(parentRow(rows, 5)).toBe(2);
    expect(parentRow(rows, 4)).toBe(3);
    expect(parentRow(rows, 2)).toBe(-1);
  });

  it('saute à l’entrée suivante commençant par la lettre tapée', () => {
    expect(typeAheadRow(rows, 0, 'p')).toBe(5);
    expect(typeAheadRow(rows, 5, 'p')).toBe(7);
    expect(typeAheadRow(rows, 7, 'p')).toBe(5);
  });

  it('ignore la casse de la lettre tapée', () => {
    expect(typeAheadRow(rows, 0, 'R')).toBe(8);
    expect(typeAheadRow(rows, 0, 'r')).toBe(8);
  });

  it('affine sur place quand le préfixe s’allonge', () => {
    expect(typeAheadRow(rows, 5, 'pa')).toBe(5);
    expect(typeAheadRow(rows, 5, 'pac')).toBe(7);
  });

  it('ne trouve rien pour un préfixe absent ou vide', () => {
    expect(typeAheadRow(rows, 0, 'x')).toBe(-1);
    expect(typeAheadRow(rows, 0, '')).toBe(-1);
    expect(typeAheadRow([], -1, 'a')).toBe(-1);
  });
});

describe('directoriesToLoad', () => {
  const opened = (): TreeState => run([{ type: 'toggled', path: 'docs' }, { type: 'load-started', path: 'docs' }], sample());

  it('demande les dossiers à l’écran jamais lus', () => {
    const state = run([{ type: 'toggled', path: 'docs' }], sample());
    expect(directoriesToLoad(state, new Set(), new Map())).toEqual(['docs']);
  });

  it('ne relance pas une lecture dont la réponse est peut-être déjà arrivée (pas de boucle sur un échec immédiat)', () => {
    expect(directoriesToLoad(opened(), new Set(), new Map())).toEqual([]);
  });

  it('relance une lecture interrompue par un démontage', () => {
    expect(directoriesToLoad(opened(), new Set(['docs']), new Map())).toEqual(['docs']);
  });

  it('ne double pas une lecture en cours', () => {
    expect(directoriesToLoad(opened(), new Set(['docs']), new Map([['docs', null]]))).toEqual([]);
  });

  it('laisse un dossier en échec attendre « Réessayer »', () => {
    const state = run([{ type: 'load-failed', path: 'docs', message: 'boom', missing: false }], opened());
    expect(directoriesToLoad(state, new Set(['docs']), new Map())).toEqual([]);
  });
});
