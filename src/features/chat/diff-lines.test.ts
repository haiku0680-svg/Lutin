/** Tests de `diff-lines.ts` : correctifs unifiés, format « Begin Patch », comparaison de textes. */
import { describe, expect, it } from 'vitest';
import {
  additionsOnly,
  countChanges,
  diffTexts,
  parsePatchText,
  parseUnifiedPatch,
  type DiffHunk,
} from '@/features/chat/diff-lines';

/** Forme compacte d'un bloc : signe et texte de chaque ligne. */
function compact(hunk: DiffHunk | undefined): string[] {
  const signs = { context: ' ', add: '+', del: '-' } as const;
  return (hunk?.lines ?? []).map((line) => `${signs[line.kind]}${line.text}`);
}

describe('parseUnifiedPatch', () => {
  const patch = [
    'Index: C:/projet/src/prix.ts',
    '===================================================================',
    '--- C:/projet/src/prix.ts',
    '+++ C:/projet/src/prix.ts',
    '@@ -3,5 +3,6 @@ export function prix()',
    ' const taux = 0.2;',
    '-return ht * taux;',
    '+const tva = ht * taux;',
    '+return ht + tva;',
    '',
    ' }',
    '\\ No newline at end of file',
    '',
  ].join('\n');

  it('ignore les en-têtes et lit les lignes du bloc avec leurs numéros', () => {
    const hunks = parseUnifiedPatch(patch);
    expect(hunks).toHaveLength(1);
    expect(hunks[0]?.label).toBe('export function prix()');
    expect(compact(hunks[0])).toEqual([' const taux = 0.2;', '-return ht * taux;', '+const tva = ht * taux;', '+return ht + tva;', ' ', ' }']);
    expect(hunks[0]?.lines.map((line) => [line.oldNumber, line.newNumber])).toEqual([
      [3, 3],
      [4, null],
      [null, 4],
      [null, 5],
      [5, 6],
      [6, 7],
    ]);
  });

  it('accepte les fins de ligne Windows et les blocs sans longueur', () => {
    const hunks = parseUnifiedPatch('@@ -1 +1 @@\r\n-ancien\r\n+nouveau\r\n');
    expect(compact(hunks[0])).toEqual(['-ancien', '+nouveau']);
    expect(hunks[0]?.label).toBeNull();
  });

  it('sépare les blocs et ne prend pas l’en-tête d’un second fichier pour des modifications', () => {
    const two = ['@@ -1,1 +1,1 @@', '-a', '+b', 'Index: autre.ts', '--- autre.ts', '+++ autre.ts', '@@ -9,1 +9,1 @@', '-c', '+d'].join('\n');
    const hunks = parseUnifiedPatch(two);
    expect(hunks.map(compact)).toEqual([
      ['-a', '+b'],
      ['-c', '+d'],
    ]);
    expect(hunks[1]?.lines[0]?.oldNumber).toBe(9);
  });

  it('rend une liste vide pour un texte qui n’est pas un correctif', () => {
    expect(parseUnifiedPatch('')).toEqual([]);
    expect(parseUnifiedPatch('Edited src/prix.ts (1 replacement)')).toEqual([]);
  });
});

describe('diffTexts', () => {
  it('rend une liste vide pour deux textes identiques', () => {
    expect(diffTexts('a\nb\n', 'a\nb\n')).toEqual([]);
    expect(diffTexts('', '')).toEqual([]);
  });

  it('retire puis ajoute la ligne modifiée, entourée de son contexte', () => {
    const before = ['un', 'deux', 'trois', 'quatre', 'cinq', 'six', 'sept', 'huit', 'neuf'].join('\n');
    const after = before.replace('cinq', 'CINQ');
    const hunks = diffTexts(before, after, 2);
    expect(hunks).toHaveLength(1);
    expect(compact(hunks[0])).toEqual([' trois', ' quatre', '-cinq', '+CINQ', ' six', ' sept']);
    expect(hunks[0]?.lines[2]).toEqual({ kind: 'del', text: 'cinq', oldNumber: 5, newNumber: null });
    expect(hunks[0]?.lines[3]).toEqual({ kind: 'add', text: 'CINQ', oldNumber: null, newNumber: 5 });
  });

  it('sépare en blocs les modifications éloignées et fusionne les voisines', () => {
    const lines = Array.from({ length: 30 }, (_, index) => `ligne ${index + 1}`);
    const changed = [...lines];
    changed[1] = 'A';
    changed[4] = 'B';
    changed[25] = 'C';
    const hunks = diffTexts(lines.join('\n'), changed.join('\n'), 1);
    expect(hunks).toHaveLength(2);
    expect(compact(hunks[0])).toEqual([' ligne 1', '-ligne 2', '+A', ' ligne 3', ' ligne 4', '-ligne 5', '+B', ' ligne 6']);
    expect(compact(hunks[1])).toEqual([' ligne 25', '-ligne 26', '+C', ' ligne 27']);
  });

  it('gère les ajouts et retraits purs, y compris depuis ou vers un texte vide', () => {
    expect(compact(diffTexts('a\nc', 'a\nb\nc', 0)[0])).toEqual(['+b']);
    expect(compact(diffTexts('a\nb\nc', 'a\nc', 0)[0])).toEqual(['-b']);
    expect(compact(diffTexts('', 'a\nb')[0])).toEqual(['+a', '+b']);
    expect(compact(diffTexts('a\nb', '')[0])).toEqual(['-a', '-b']);
  });

  it('aligne les lignes communes au milieu d’un remaniement', () => {
    const hunks = diffTexts('début\nA\ncommun\nB\nfin', 'début\nX\ncommun\nY\nfin', 0);
    expect(hunks.map(compact)).toEqual([
      ['-A', '+X'],
      ['-B', '+Y'],
    ]);
  });

  it('ne compte pas le saut de ligne final comme une ligne', () => {
    expect(diffTexts('a\nb\n', 'a\nb')).toEqual([]);
    expect(compact(diffTexts('a\n', 'a\nb\n', 0)[0])).toEqual(['+b']);
  });

  it('renonce à aligner deux textes énormes plutôt que de saturer la mémoire', () => {
    const before = Array.from({ length: 1500 }, (_, index) => `a${index}`).join('\n');
    const after = Array.from({ length: 1500 }, (_, index) => `b${index}`).join('\n');
    const hunks = diffTexts(before, after);
    expect(countChanges(hunks)).toEqual({ additions: 1500, deletions: 1500 });
    expect(hunks[0]?.lines[0]?.kind).toBe('del');
    expect(hunks[0]?.lines[1499]?.kind).toBe('del');
    expect(hunks[0]?.lines[1500]?.kind).toBe('add');
  });
});

describe('additionsOnly', () => {
  it('numérote chaque ligne du fichier comme un ajout', () => {
    const hunks = additionsOnly('un\ndeux\n');
    expect(compact(hunks[0])).toEqual(['+un', '+deux']);
    expect(hunks[0]?.lines.map((line) => line.newNumber)).toEqual([1, 2]);
    expect(countChanges(hunks)).toEqual({ additions: 2, deletions: 0 });
  });

  it('ne rend rien pour un fichier vide', () => {
    expect(additionsOnly('')).toEqual([]);
  });
});

describe('parsePatchText', () => {
  const patch = [
    '*** Begin Patch',
    '*** Add File: docs/notes.md',
    '+# Notes',
    '+À faire',
    '*** Delete File: src/ancien.ts',
    '*** Update File: src/prix.ts',
    '*** Move to: src/tarifs.ts',
    '@@ export function prix()',
    ' const taux = 0.2;',
    '-return ht * taux;',
    '+return ht * (1 + taux);',
    '@@',
    '-// fin',
    '*** End Patch',
  ].join('\n');

  it('lit chaque section avec son statut, ses blocs et ses comptes', () => {
    const files = parsePatchText(patch);
    expect(files.map((file) => [file.path, file.status, file.additions, file.deletions])).toEqual([
      ['docs/notes.md', 'added', 2, 0],
      ['src/ancien.ts', 'deleted', 0, 0],
      ['src/prix.ts', 'modified', 1, 2],
    ]);
    expect(files[2]?.movedTo).toBe('src/tarifs.ts');
    expect(files[2]?.hunks.map((hunk) => hunk.label)).toEqual(['export function prix()', null]);
    expect(compact(files[2]?.hunks[0])).toEqual([' const taux = 0.2;', '-return ht * taux;', '+return ht * (1 + taux);']);
  });

  it('ne numérote que les fichiers ajoutés, seuls à avoir des numéros sûrs', () => {
    const files = parsePatchText(patch);
    expect(files[0]?.numbered).toBe(true);
    expect(files[0]?.hunks[0]?.lines.map((line) => line.newNumber)).toEqual([1, 2]);
    expect(files[2]?.numbered).toBe(false);
    expect(files[2]?.hunks[0]?.lines.every((line) => line.oldNumber === null && line.newNumber === null)).toBe(true);
  });

  it('rend une liste vide pour un texte sans section de fichier', () => {
    expect(parsePatchText('')).toEqual([]);
    expect(parsePatchText('*** Begin Patch\n*** End Patch')).toEqual([]);
  });
});
