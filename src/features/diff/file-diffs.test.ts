/** Relecture de la réponse du serveur et stabilité des fichiers d'un chargement à l'autre. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { isLargeFile, LARGE_FILE_LINES, readDiffs, reuseFiles, sumTotals, type DiffFile } from '@/features/diff/file-diffs';

const MODIFIED_PATCH = [
  'diff --git a/src/panier.ts b/src/panier.ts',
  'index 0a15395..9269ef9 100644',
  '--- a/src/panier.ts',
  '+++ b/src/panier.ts',
  '@@ -1,2 +1,3 @@',
  ' un',
  '-deux',
  '+trois',
  '+quatre',
  '',
].join('\n');

const RENAMED_PATCH = [
  'diff --git a/src/ancien.ts b/src/nouveau.ts',
  'similarity index 90%',
  'rename from src/ancien.ts',
  'rename to src/nouveau.ts',
  '--- a/src/ancien.ts',
  '+++ b/src/nouveau.ts',
  '@@ -1 +1 @@',
  '-a',
  '+b',
  '',
].join('\n');

const file = (overrides: Partial<DiffFile> = {}): DiffFile => ({
  path: 'src/panier.ts',
  previousPath: null,
  status: 'modified',
  patch: MODIFIED_PATCH,
  additions: 2,
  deletions: 1,
  truncated: false,
  binary: false,
  ...overrides,
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('readDiffs', () => {
  it('relit une réponse bien formée', () => {
    const files = readDiffs([{ file: 'src/panier.ts', patch: MODIFIED_PATCH, additions: 2, deletions: 1, status: 'modified' }]);
    expect(files).toEqual([file()]);
  });

  it('rend une liste vide pour autre chose qu’une liste', () => {
    expect(readDiffs(undefined)).toEqual([]);
    expect(readDiffs(null)).toEqual([]);
    expect(readDiffs({ data: [] })).toEqual([]);
    expect(readDiffs('diff')).toEqual([]);
  });

  it('retient qu’un patch a été tronqué par le serveur', () => {
    const files = readDiffs([{ file: 'a.ts', patch: '', additions: 0, deletions: 0, status: 'modified', more: true }]);
    expect(files[0]?.truncated).toBe(true);
  });

  it('reconnaît un renommage dans les en-têtes du patch', () => {
    const files = readDiffs([{ file: 'src/nouveau.ts', patch: RENAMED_PATCH, additions: 1, deletions: 1, status: 'modified' }]);
    expect(files[0]).toMatchObject({ status: 'renamed', previousPath: 'src/ancien.ts' });
  });

  it('décode l’ancien chemin d’un renommage mis entre guillemets', () => {
    const patch = RENAMED_PATCH.replace('rename from src/ancien.ts', 'rename from "src/caf\\303\\251.ts"');
    const files = readDiffs([{ file: 'src/nouveau.ts', patch, additions: 1, deletions: 1, status: 'modified' }]);
    expect(files[0]?.previousPath).toBe('src/café.ts');
  });

  it('ne prend pas une ligne de code « rename from » pour un renommage', () => {
    const patch = MODIFIED_PATCH.replace('+trois', '+rename from ici');
    const files = readDiffs([{ file: 'src/panier.ts', patch, additions: 2, deletions: 1, status: 'modified' }]);
    expect(files[0]).toMatchObject({ status: 'modified', previousPath: null });
  });

  it('recompte les lignes d’après le patch quand les compteurs manquent', () => {
    const files = readDiffs([{ file: 'src/panier.ts', patch: MODIFIED_PATCH, additions: 'beaucoup', status: 'modified' }]);
    expect(files[0]).toMatchObject({ additions: 2, deletions: 1 });
  });

  it('déduit l’état du patch quand il manque', () => {
    const added = '--- /dev/null\n+++ b/a.ts\n@@ -0,0 +1 @@\n+a\n';
    const patch = `diff --git a/a.ts b/a.ts\nnew file mode 100644\n${added}`;
    const removed = 'diff --git a/b.ts b/b.ts\ndeleted file mode 100644\n--- a/b.ts\n+++ /dev/null\n@@ -1 +0,0 @@\n-a\n';
    const files = readDiffs([
      { file: 'a.ts', patch, additions: 1, deletions: 0 },
      { file: 'b.ts', patch: removed, additions: 0, deletions: 1, status: 'inconnu' },
      { file: 'c.ts', patch: MODIFIED_PATCH, additions: 2, deletions: 1 },
    ]);
    expect(files.map((entry) => entry.status)).toEqual(['added', 'deleted', 'modified']);
  });

  it('reconnaît un fichier binaire', () => {
    const header = 'diff --git a/logo.png b/logo.png\nindex 1a2b3c4..5d6e7f8 100644\n';
    const files = readDiffs([
      { file: 'logo.png', patch: `${header}Binary files a/logo.png and b/logo.png differ\n`, additions: 0, deletions: 0, status: 'modified' },
      { file: 'icone.ico', patch: `${header}GIT binary patch\nliteral 12\nTcmZQzU|?im\n`, additions: 0, deletions: 0, status: 'modified' },
      { file: 'notes.md', patch: '--- a/notes.md\n+++ b/notes.md\n@@ -1 +1 @@\n-a\n+Binary files a and b differ\n', additions: 1, deletions: 1, status: 'modified' },
    ]);
    expect(files.map((entry) => entry.binary)).toEqual([true, true, false]);
  });

  it('accepte une entrée sans patch', () => {
    const files = readDiffs([{ file: 'image.png', additions: 0, deletions: 0, status: 'added' }]);
    expect(files[0]).toMatchObject({ path: 'image.png', patch: '', status: 'added' });
  });

  it('écarte les entrées inutilisables et les doublons, et le signale sans rien divulguer', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const files = readDiffs([
      null,
      'src/a.ts',
      { patch: MODIFIED_PATCH },
      { file: '', patch: MODIFIED_PATCH },
      { file: 'src/panier.ts', patch: MODIFIED_PATCH, additions: 2, deletions: 1, status: 'modified' },
      { file: 'src/panier.ts', patch: '', additions: 0, deletions: 0, status: 'modified' },
    ]);
    expect(files).toEqual([file()]);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toContain('5 entrée(s) ignorée(s)');
    expect(String(warn.mock.calls[0]?.[0])).not.toContain('panier');
  });
});

describe('reuseFiles', () => {
  it('rend la liste précédente quand rien n’a changé', () => {
    const previous = [file(), file({ path: 'src/tva.ts' })];
    const next = [file(), file({ path: 'src/tva.ts' })];
    expect(reuseFiles(previous, next)).toBe(previous);
  });

  it('garde l’objet des fichiers inchangés et prend le nouveau pour les autres', () => {
    const previous = [file(), file({ path: 'src/tva.ts' })];
    const changed = file({ path: 'src/tva.ts', patch: RENAMED_PATCH, additions: 9 });
    const merged = reuseFiles(previous, [file(), changed]);
    expect(merged).not.toBe(previous);
    expect(merged[0]).toBe(previous[0]);
    expect(merged[1]).toBe(changed);
  });

  it('suit un fichier inchangé même si sa place change', () => {
    const previous = [file(), file({ path: 'src/tva.ts' })];
    const merged = reuseFiles(previous, [file({ path: 'README.md' }), file(), file({ path: 'src/tva.ts' })]);
    expect(merged).toHaveLength(3);
    expect(merged[1]).toBe(previous[0]);
    expect(merged[2]).toBe(previous[1]);
  });

  it('remarque un fichier disparu', () => {
    const previous = [file(), file({ path: 'src/tva.ts' })];
    const merged = reuseFiles(previous, [file()]);
    expect(merged).not.toBe(previous);
    expect(merged).toEqual([file()]);
  });

  it.each<[string, Partial<DiffFile>]>([
    ['le patch', { patch: `${MODIFIED_PATCH}+cinq\n` }],
    ['l’état', { status: 'added' }],
    ['les ajouts', { additions: 3 }],
    ['les suppressions', { deletions: 0 }],
    ['la troncature', { truncated: true }],
    ['l’ancien chemin', { previousPath: 'src/ancien.ts' }],
  ])('remarque un changement dans %s', (_, change) => {
    const previous = [file()];
    const next = [file(change)];
    expect(reuseFiles(previous, next)[0]).toBe(next[0]);
  });
});

describe('sumTotals et isLargeFile', () => {
  it('additionne les lignes ajoutées et supprimées', () => {
    expect(sumTotals([file(), file({ path: 'b.ts', additions: 10, deletions: 4 })])).toEqual({ additions: 12, deletions: 5 });
    expect(sumTotals([])).toEqual({ additions: 0, deletions: 0 });
  });

  it('tient pour volumineux un fichier très modifié ou un patch énorme', () => {
    expect(isLargeFile(file())).toBe(false);
    expect(isLargeFile(file({ additions: LARGE_FILE_LINES, deletions: 0 }))).toBe(false);
    expect(isLargeFile(file({ additions: LARGE_FILE_LINES, deletions: 1 }))).toBe(true);
    expect(isLargeFile(file({ patch: ' x\n'.repeat(120_000) }))).toBe(true);
  });
});
