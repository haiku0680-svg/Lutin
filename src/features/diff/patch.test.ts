/**
 * Analyse des patchs : les cas viennent de réponses réelles du serveur OpenCode (patch
 * « fichier entier », fichier ajouté, supprimé) et des variantes du format git que
 * l'application doit encaisser sans broncher (binaire, renommage, patch coupé…).
 */
import { describe, expect, it } from 'vitest';
import { firstChangedLine, maxLineNumber, parsePatch, unquotePath } from '@/features/diff/patch';

const patchOf = (...lines: string[]): string => `${lines.join('\n')}\n`;

const MODIFIED = patchOf(
  'diff --git a/src/panier.ts b/src/panier.ts',
  'index 0a15395..9269ef9 100644',
  '--- a/src/panier.ts',
  '+++ b/src/panier.ts',
  '@@ -1,4 +1,5 @@',
  " import { prixUnitaire } from './prix';",
  "+import { appliquerRemise } from './remise';",
  ' ',
  ' export interface Ligne {',
  '   produit: string;',
  '@@ -10,6 +11,7 @@ export class Panier {',
  '   private lignes: Ligne[] = [];',
  ' ',
  '   ajouter(produit: string, quantite: number): void {',
  "+    if (quantite <= 0) throw new Error('Quantité invalide');",
  '     this.lignes.push({ produit, quantite });',
  '   }',
  ' ',
  '@@ -23,5 +25,5 @@ export class Panier {',
  '   total(): number {',
  '     const brut = this.sousTotal();',
  '-    return brut;',
  '+    return appliquerRemise(brut);',
  '   }',
  ' }',
);

describe('parsePatch — fichier modifié', () => {
  const parsed = parsePatch(MODIFIED);

  it('lit les chemins et le type de modification', () => {
    expect(parsed.oldPath).toBe('src/panier.ts');
    expect(parsed.newPath).toBe('src/panier.ts');
    expect(parsed.change).toBe('modified');
    expect(parsed.binary).toBe(false);
    expect(parsed.incomplete).toBe(false);
  });

  it('retient les droits du fichier donnés par la ligne « index »', () => {
    expect(parsed.oldMode).toBe('100644');
    expect(parsed.newMode).toBe('100644');
  });

  it('découpe chaque bloc avec ses bornes et sa section', () => {
    expect(parsed.hunks).toHaveLength(3);
    expect(parsed.hunks.map((hunk) => [hunk.oldStart, hunk.oldLines, hunk.newStart, hunk.newLines])).toEqual([
      [1, 4, 1, 5],
      [10, 6, 11, 7],
      [23, 5, 25, 5],
    ]);
    expect(parsed.hunks.map((hunk) => hunk.section)).toEqual(['', 'export class Panier {', 'export class Panier {']);
    expect(parsed.hunks.every((hunk) => !hunk.incomplete)).toBe(true);
  });

  it('numérote les lignes de contexte des deux côtés', () => {
    const lines = parsed.hunks[1]?.lines ?? [];
    expect(lines[0]).toMatchObject({ kind: 'context', oldNumber: 10, newNumber: 11, text: '  private lignes: Ligne[] = [];' });
    expect(lines[6]).toMatchObject({ kind: 'context', oldNumber: 15, newNumber: 17, text: '' });
  });

  it('numérote une ligne ajoutée du seul côté nouveau', () => {
    const added = parsed.hunks[1]?.lines[3];
    expect(added).toMatchObject({ kind: 'add', oldNumber: null, newNumber: 14, anchor: 14 });
    expect(added?.text).toBe("    if (quantite <= 0) throw new Error('Quantité invalide');");
  });

  it('numérote une ligne supprimée du seul côté ancien et l’ancre sur la ligne qui la remplace', () => {
    const removed = parsed.hunks[2]?.lines[2];
    expect(removed).toMatchObject({ kind: 'del', oldNumber: 25, newNumber: null, anchor: 27, text: '    return brut;' });
    expect(parsed.hunks[2]?.lines[3]).toMatchObject({ kind: 'add', newNumber: 27 });
  });

  it('compte les ajouts et les suppressions', () => {
    expect(parsed.additions).toBe(3);
    expect(parsed.deletions).toBe(1);
  });

  it('donne la plus grande ligne et la première ligne modifiée', () => {
    expect(maxLineNumber(parsed.hunks)).toBe(29);
    expect(firstChangedLine(parsed.hunks)).toBe(2);
  });
});

describe('parsePatch — fichier ajouté ou supprimé', () => {
  it('reconnaît un fichier ajouté', () => {
    const parsed = parsePatch(
      patchOf(
        'diff --git a/src/tva.ts b/src/tva.ts',
        'new file mode 100644',
        'index 0000000..6783088',
        '--- /dev/null',
        '+++ b/src/tva.ts',
        '@@ -0,0 +1,3 @@',
        '+export const TAUX_TVA = 0.055;',
        '+',
        '+export const ttc = (ht: number): number => ht * (1 + TAUX_TVA);',
      ),
    );
    expect(parsed.change).toBe('added');
    expect(parsed.oldPath).toBeNull();
    expect(parsed.newPath).toBe('src/tva.ts');
    expect(parsed.newMode).toBe('100644');
    expect(parsed.additions).toBe(3);
    expect(parsed.deletions).toBe(0);
    expect(parsed.hunks[0]?.lines.map((line) => line.newNumber)).toEqual([1, 2, 3]);
    expect(parsed.hunks[0]?.lines.every((line) => line.oldNumber === null)).toBe(true);
    expect(parsed.incomplete).toBe(false);
  });

  it('reconnaît un fichier supprimé', () => {
    const parsed = parsePatch(
      patchOf(
        'diff --git a/docs/notes.md b/docs/notes.md',
        'deleted file mode 100644',
        'index 9c10755..0000000',
        '--- a/docs/notes.md',
        '+++ /dev/null',
        '@@ -1,2 +0,0 @@',
        '-# Notes en vrac',
        '-- revoir la TVA',
      ),
    );
    expect(parsed.change).toBe('deleted');
    expect(parsed.oldPath).toBe('docs/notes.md');
    expect(parsed.newPath).toBeNull();
    expect(parsed.oldMode).toBe('100644');
    expect(parsed.deletions).toBe(2);
    expect(parsed.hunks[0]?.lines.map((line) => [line.oldNumber, line.newNumber, line.anchor])).toEqual([
      [1, null, 1],
      [2, null, 1],
    ]);
    expect(parsed.hunks[0]?.lines[1]?.text).toBe('- revoir la TVA');
  });

  it('déduit l’ajout de « /dev/null » quand la ligne « new file mode » manque', () => {
    const parsed = parsePatch(patchOf('--- /dev/null', '+++ b/a.txt', '@@ -0,0 +1 @@', '+bonjour'));
    expect(parsed.change).toBe('added');
    expect(parsed.newPath).toBe('a.txt');
    expect(parsed.hunks[0]).toMatchObject({ oldStart: 0, oldLines: 0, newStart: 1, newLines: 1 });
  });

  it('ne prend pas un fichier ajouté vide pour une erreur', () => {
    const parsed = parsePatch(patchOf('diff --git a/vide.txt b/vide.txt', 'new file mode 100644', 'index 0000000..e69de29'));
    expect(parsed.change).toBe('added');
    expect(parsed.newPath).toBe('vide.txt');
    expect(parsed.oldPath).toBeNull();
    expect(parsed.hunks).toEqual([]);
  });
});

describe('parsePatch — fin de fichier sans saut de ligne', () => {
  it('marque la ligne concernée, de chaque côté', () => {
    const parsed = parsePatch(
      patchOf(
        '--- a/a.txt',
        '+++ b/a.txt',
        '@@ -1,2 +1,2 @@',
        ' un',
        '-deux',
        '\\ No newline at end of file',
        '+trois',
        '\\ No newline at end of file',
      ),
    );
    const lines = parsed.hunks[0]?.lines ?? [];
    expect(lines.map((line) => [line.kind, line.text, line.noNewline])).toEqual([
      ['context', 'un', false],
      ['del', 'deux', true],
      ['add', 'trois', true],
    ]);
    expect(parsed.incomplete).toBe(false);
  });

  it('ne compte pas le marqueur comme une ligne', () => {
    const parsed = parsePatch(patchOf('--- a/a.txt', '+++ b/a.txt', '@@ -1 +1,2 @@', ' un', '+deux', '\\ No newline at end of file'));
    expect(parsed.additions).toBe(1);
    expect(parsed.hunks[0]?.lines).toHaveLength(2);
    expect(parsed.hunks[0]?.lines[1]?.noNewline).toBe(true);
  });
});

describe('parsePatch — binaire, renommage, droits', () => {
  it('reconnaît un fichier binaire et prend ses chemins dans la ligne « diff --git »', () => {
    const parsed = parsePatch(
      patchOf('diff --git a/logo.png b/logo.png', 'index 1a2b3c4..5d6e7f8 100644', 'Binary files a/logo.png and b/logo.png differ'),
    );
    expect(parsed.binary).toBe(true);
    expect(parsed.hunks).toEqual([]);
    expect(parsed.oldPath).toBe('logo.png');
    expect(parsed.newPath).toBe('logo.png');
    expect(parsed.change).toBe('modified');
  });

  it('reconnaît un binaire ajouté dont le nom contient des espaces', () => {
    const parsed = parsePatch(
      patchOf(
        'diff --git a/mes images/logo final.png b/mes images/logo final.png',
        'new file mode 100644',
        'index 0000000..5d6e7f8',
        'Binary files /dev/null and b/mes images/logo final.png differ',
      ),
    );
    expect(parsed.binary).toBe(true);
    expect(parsed.change).toBe('added');
    expect(parsed.newPath).toBe('mes images/logo final.png');
  });

  it('ne lit pas le contenu encodé d’un « GIT binary patch »', () => {
    const parsed = parsePatch(
      patchOf(
        'diff --git a/a.bin b/a.bin',
        'index 1a2b3c4..5d6e7f8 100644',
        'GIT binary patch',
        'literal 12',
        'TcmZQzU|?imU|?ckU|?Wm0000G0096',
        '',
        '@@ -1 +1 @@',
        '-ceci ressemble à un bloc mais fait partie des données',
      ),
    );
    expect(parsed.binary).toBe(true);
    expect(parsed.hunks).toEqual([]);
  });

  it('reconnaît un renommage avec modification', () => {
    const parsed = parsePatch(
      patchOf(
        'diff --git a/src/ancien.ts b/src/nouveau.ts',
        'similarity index 92%',
        'rename from src/ancien.ts',
        'rename to src/nouveau.ts',
        'index 1a2b3c4..5d6e7f8 100644',
        '--- a/src/ancien.ts',
        '+++ b/src/nouveau.ts',
        '@@ -1,2 +1,2 @@',
        '-export const nom = 1;',
        '+export const nom = 2;',
        ' export {};',
      ),
    );
    expect(parsed.change).toBe('renamed');
    expect(parsed.similarity).toBe(92);
    expect(parsed.oldPath).toBe('src/ancien.ts');
    expect(parsed.newPath).toBe('src/nouveau.ts');
    expect(parsed.additions).toBe(1);
    expect(parsed.deletions).toBe(1);
  });

  it('reconnaît un renommage pur, sans bloc', () => {
    const parsed = parsePatch(
      patchOf('diff --git a/a.txt b/b.txt', 'similarity index 100%', 'rename from a.txt', 'rename to b.txt'),
    );
    expect(parsed.change).toBe('renamed');
    expect(parsed.similarity).toBe(100);
    expect(parsed.oldPath).toBe('a.txt');
    expect(parsed.newPath).toBe('b.txt');
    expect(parsed.hunks).toEqual([]);
  });

  it('reconnaît une copie', () => {
    const parsed = parsePatch(
      patchOf('diff --git a/a.txt b/c.txt', 'similarity index 100%', 'copy from a.txt', 'copy to c.txt'),
    );
    expect(parsed.change).toBe('copied');
    expect(parsed.oldPath).toBe('a.txt');
    expect(parsed.newPath).toBe('c.txt');
  });

  it('lit un simple changement de droits', () => {
    const parsed = parsePatch(patchOf('diff --git a/bin/run.sh b/bin/run.sh', 'old mode 100644', 'new mode 100755'));
    expect(parsed.oldMode).toBe('100644');
    expect(parsed.newMode).toBe('100755');
    expect(parsed.change).toBe('modified');
    expect(parsed.newPath).toBe('bin/run.sh');
    expect(parsed.hunks).toEqual([]);
  });
});

describe('parsePatch — chemins délicats', () => {
  it('décode un chemin entre guillemets (octets UTF-8 en octal)', () => {
    const parsed = parsePatch(
      patchOf(
        'diff --git "a/docs/caf\\303\\251.md" "b/docs/caf\\303\\251.md"',
        'index 1a2b3c4..5d6e7f8 100644',
        '--- "a/docs/caf\\303\\251.md"',
        '+++ "b/docs/caf\\303\\251.md"',
        '@@ -1 +1 @@',
        '-thé',
        '+café',
      ),
    );
    expect(parsed.oldPath).toBe('docs/café.md');
    expect(parsed.newPath).toBe('docs/café.md');
  });

  it('décode les échappements du C', () => {
    expect(unquotePath('"a/tab\\tet \\"guillemets\\" \\\\ fin"')).toBe('a/tab\tet "guillemets" \\ fin');
  });

  it('coupe le chemin à la tabulation qui suit un nom avec espaces', () => {
    const parsed = parsePatch(patchOf('--- a/mon fichier.txt\t', '+++ b/mon fichier.txt\t', '@@ -1 +1 @@', '-a', '+b'));
    expect(parsed.oldPath).toBe('mon fichier.txt');
    expect(parsed.newPath).toBe('mon fichier.txt');
  });

  it('accepte un patch sans préfixes a/ et b/', () => {
    const parsed = parsePatch(patchOf('--- src/a.ts', '+++ src/a.ts', '@@ -1 +1 @@', '-a', '+b'));
    expect(parsed.oldPath).toBe('src/a.ts');
    expect(parsed.newPath).toBe('src/a.ts');
  });
});

describe('parsePatch — contenus piégeux', () => {
  it('ne confond pas une ligne supprimée « -- x » ou ajoutée « ++ x » avec un en-tête de fichier', () => {
    const parsed = parsePatch(
      patchOf(
        '--- a/requete.sql',
        '+++ b/requete.sql',
        '@@ -1,3 +1,3 @@',
        ' select 1;',
        '--- ancien commentaire',
        '+++ nouveau commentaire',
        ' select 2;',
      ),
    );
    expect(parsed.oldPath).toBe('requete.sql');
    expect(parsed.hunks[0]?.lines.map((line) => [line.kind, line.text])).toEqual([
      ['context', 'select 1;'],
      ['del', '-- ancien commentaire'],
      ['add', '++ nouveau commentaire'],
      ['context', 'select 2;'],
    ]);
  });

  it('ne confond pas une ligne de contenu « @@ … @@ » avec un en-tête de bloc', () => {
    const parsed = parsePatch(patchOf('--- a/a.diff', '+++ b/a.diff', '@@ -1,2 +1,2 @@', ' @@ -1,9 +1,9 @@', '-a', '+b'));
    expect(parsed.hunks).toHaveLength(1);
    expect(parsed.hunks[0]?.lines[0]).toMatchObject({ kind: 'context', text: '@@ -1,9 +1,9 @@' });
  });

  it('compte une ligne pour un en-tête de bloc sans nombre de lignes', () => {
    const parsed = parsePatch(patchOf('--- a/a.txt', '+++ b/a.txt', '@@ -3 +3 @@', '-a', '+b'));
    expect(parsed.hunks[0]).toMatchObject({ oldStart: 3, oldLines: 1, newStart: 3, newLines: 1, incomplete: false });
    expect(parsed.hunks[0]?.lines.map((line) => line.oldNumber ?? line.newNumber)).toEqual([3, 3]);
  });

  it('retire le retour chariot des fichiers aux fins de ligne Windows', () => {
    const parsed = parsePatch('--- a/a.txt\r\n+++ b/a.txt\r\n@@ -1,2 +1,2 @@\r\n un\r\n-deux\r\n+trois\r\n');
    expect(parsed.newPath).toBe('a.txt');
    expect(parsed.hunks[0]?.lines.map((line) => line.text)).toEqual(['un', 'deux', 'trois']);
  });

  it('prend une ligne vide pour une ligne de contexte vide', () => {
    const parsed = parsePatch(patchOf('--- a/a.txt', '+++ b/a.txt', '@@ -1,3 +1,3 @@', ' un', '', '-deux', '+trois'));
    expect(parsed.hunks[0]?.lines.map((line) => [line.kind, line.text])).toEqual([
      ['context', 'un'],
      ['context', ''],
      ['del', 'deux'],
      ['add', 'trois'],
    ]);
    expect(parsed.incomplete).toBe(false);
  });

  it('accepte un patch sans saut de ligne final', () => {
    const parsed = parsePatch('--- a/a.txt\n+++ b/a.txt\n@@ -1 +1 @@\n-a\n+b');
    expect(parsed.additions).toBe(1);
    expect(parsed.deletions).toBe(1);
    expect(parsed.incomplete).toBe(false);
  });

  it('s’arrête au fichier suivant si le texte en contient deux', () => {
    const parsed = parsePatch(
      patchOf(
        'diff --git a/a.txt b/a.txt',
        '--- a/a.txt',
        '+++ b/a.txt',
        '@@ -1 +1 @@',
        '-a',
        '+b',
        'diff --git a/b.txt b/b.txt',
        '--- a/b.txt',
        '+++ b/b.txt',
        '@@ -1 +1 @@',
        '-c',
        '+d',
      ),
    );
    expect(parsed.newPath).toBe('a.txt');
    expect(parsed.hunks).toHaveLength(1);
    expect(parsed.additions).toBe(1);
  });
});

describe('parsePatch — patch vide ou coupé', () => {
  it('rend un patch sans bloc pour une chaîne vide', () => {
    const parsed = parsePatch('');
    expect(parsed).toMatchObject({ oldPath: null, newPath: null, change: 'modified', binary: false, incomplete: false });
    expect(parsed.hunks).toEqual([]);
    expect(parsed.additions).toBe(0);
    expect(parsed.deletions).toBe(0);
    expect(maxLineNumber(parsed.hunks)).toBe(0);
    expect(firstChangedLine(parsed.hunks)).toBeUndefined();
  });

  it('rend un patch sans bloc pour un texte quelconque', () => {
    const parsed = parsePatch('ceci n’est pas un patch\nni cela\n');
    expect(parsed.hunks).toEqual([]);
    expect(parsed.incomplete).toBe(false);
  });

  it('signale un bloc coupé avant la fin annoncée', () => {
    const parsed = parsePatch(patchOf('--- a/a.txt', '+++ b/a.txt', '@@ -1,10 +1,12 @@', ' un', '+deux', ' trois'));
    expect(parsed.hunks[0]?.incomplete).toBe(true);
    expect(parsed.incomplete).toBe(true);
    expect(parsed.hunks[0]?.lines).toHaveLength(3);
    expect(parsed.additions).toBe(1);
  });

  it('signale un bloc dont il ne reste que l’en-tête', () => {
    const parsed = parsePatch(patchOf('--- a/a.txt', '+++ b/a.txt', '@@ -1,3 +1,4 @@ function suite() {'));
    expect(parsed.hunks).toHaveLength(1);
    expect(parsed.hunks[0]).toMatchObject({ section: 'function suite() {', incomplete: true });
    expect(parsed.hunks[0]?.lines).toEqual([]);
  });

  it('garde les blocs entiers qui précèdent un bloc coupé', () => {
    const parsed = parsePatch(
      patchOf('--- a/a.txt', '+++ b/a.txt', '@@ -1 +1 @@', '-a', '+b', '@@ -10,4 +10,4 @@', ' c', '-d'),
    );
    expect(parsed.hunks.map((hunk) => hunk.incomplete)).toEqual([false, true]);
    expect(parsed.incomplete).toBe(true);
    expect(parsed.deletions).toBe(2);
  });
});
