/** Tests de `git-index.ts` : marques des fichiers et des dossiers qui les contiennent. */
import { describe, expect, it } from 'vitest';
import type { VcsFileStatus } from '@/api/types';
import { buildGitIndex, EMPTY_GIT_INDEX, entryStatus, fileStatus } from '@/features/files/git-index';

const change = (file: string, status: VcsFileStatus['status'], additions = 0, deletions = 0): VcsFileStatus => ({
  file,
  status,
  additions,
  deletions,
});

const STATUS: VcsFileStatus[] = [
  change('docs/notes.md', 'deleted', 0, 5),
  change('README.md', 'modified', 1, 0),
  change('src/panier.ts', 'modified', 12, 1),
  change('src/tva.ts', 'added', 11, 0),
  change('tests/tva.test.ts', 'added', 14, 0),
];

describe('buildGitIndex', () => {
  it('retient le statut et les compteurs de chaque fichier', () => {
    const index = buildGitIndex(STATUS);
    expect(index.files.get('src/panier.ts')).toEqual({ status: 'modified', additions: 12, deletions: 1 });
    expect(index.files.get('docs/notes.md')).toEqual({ status: 'deleted', additions: 0, deletions: 5 });
    expect(index.files.size).toBe(5);
  });

  it('marque un dossier du statut commun à ses fichiers', () => {
    const index = buildGitIndex(STATUS);
    expect(index.directories.get('tests')).toBe('added');
    expect(index.directories.get('docs')).toBe('deleted');
  });

  it('marque « modifié » un dossier dont les fichiers changent différemment', () => {
    expect(buildGitIndex(STATUS).directories.get('src')).toBe('modified');
  });

  it('remonte la marque jusqu’au premier niveau', () => {
    const index = buildGitIndex([change('src/utils/format.ts', 'added')]);
    expect([...index.directories.keys()].sort()).toEqual(['src', 'src/utils']);
  });

  it('ne marque pas les dossiers sans changement', () => {
    expect(buildGitIndex(STATUS).directories.has('public')).toBe(false);
  });

  it('liste les fichiers supprimés, triés', () => {
    const index = buildGitIndex([change('src/z.ts', 'deleted'), change('a.ts', 'deleted'), change('b.ts', 'modified')]);
    expect(index.deleted).toEqual(['a.ts', 'src/z.ts']);
  });

  it('accepte les chemins de Windows', () => {
    const index = buildGitIndex([change('src\\utils\\format.ts', 'modified')]);
    expect(index.files.has('src/utils/format.ts')).toBe(true);
    expect(index.directories.get('src/utils')).toBe('modified');
  });

  it('traite un chemin terminé par « / » comme un dossier entièrement nouveau', () => {
    const index = buildGitIndex([change('brouillons/', 'added')]);
    expect(index.addedDirectories).toEqual(['brouillons']);
    expect(index.directories.get('brouillons')).toBe('added');
    expect(index.files.size).toBe(0);
  });

  it('ignore les entrées mal formées', () => {
    const raw = [null, { file: 12, status: 'added' }, { file: 'a.ts', status: 'renamed' }, { file: '', status: 'added' }, change('b.ts', 'added')];
    const index = buildGitIndex(raw as unknown as VcsFileStatus[]);
    expect([...index.files.keys()]).toEqual(['b.ts']);
  });

  it('ramène à zéro un compteur absent ou absurde', () => {
    const raw = [{ file: 'a.ts', status: 'modified', additions: -3 }] as unknown as VcsFileStatus[];
    expect(buildGitIndex(raw).files.get('a.ts')).toEqual({ status: 'modified', additions: 0, deletions: 0 });
  });

  it('renvoie le même index vide quand rien n’a changé', () => {
    expect(buildGitIndex([])).toBe(EMPTY_GIT_INDEX);
  });
});

describe('fileStatus', () => {
  it('donne le statut propre du fichier', () => {
    expect(fileStatus(buildGitIndex(STATUS), 'src/tva.ts')).toBe('added');
  });

  it('ne donne rien pour un fichier inchangé', () => {
    expect(fileStatus(buildGitIndex(STATUS), 'src/prix.ts')).toBeUndefined();
  });

  it('considère ajouté tout fichier d’un dossier entièrement nouveau', () => {
    const index = buildGitIndex([change('brouillons/', 'added')]);
    expect(fileStatus(index, 'brouillons/idee.md')).toBe('added');
    expect(fileStatus(index, 'brouillons-anciens/idee.md')).toBeUndefined();
  });
});

describe('entryStatus', () => {
  it('donne à un dossier la marque de son contenu', () => {
    const index = buildGitIndex(STATUS);
    expect(entryStatus(index, 'src', 'directory')).toBe('modified');
    expect(entryStatus(index, 'public', 'directory')).toBeUndefined();
  });

  it('marque ajouté un sous-dossier d’un dossier entièrement nouveau', () => {
    const index = buildGitIndex([change('brouillons/', 'added')]);
    expect(entryStatus(index, 'brouillons/2024', 'directory')).toBe('added');
  });

  it('ne confond pas un fichier et un dossier du même nom', () => {
    const index = buildGitIndex([change('src/a.ts', 'modified')]);
    expect(entryStatus(index, 'src', 'file')).toBeUndefined();
  });
});
