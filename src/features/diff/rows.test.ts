/** Modèle d'affichage : repli des lignes inchangées, dépliage progressif, repères de section. */
import { describe, expect, it } from 'vitest';
import { parsePatch } from '@/features/diff/patch';
import { buildRows, expandGap, isSectionLine, type DiffRow, type GapRow, type Reveal } from '@/features/diff/rows';

/**
 * Patch « fichier entier » d'un fichier de `size` lignes (« ligne 1 », « ligne 2 »…) dont
 * les lignes `changed` (numéros de l'ancien fichier) sont remplacées.
 */
function fullFilePatch(size: number, changed: number[], text: (line: number) => string = (line) => `ligne ${line}`): string {
  const body: string[] = [];
  for (let line = 1; line <= size; line += 1) {
    if (changed.includes(line)) body.push(`-${text(line)}`, `+${text(line)} modifiée`);
    else body.push(` ${text(line)}`);
  }
  return ['--- a/a.txt', '+++ b/a.txt', `@@ -1,${size} +1,${size} @@`, ...body, ''].join('\n');
}

/** Résumé lisible des rangées : numéros de ligne, ou « [n] » pour un repli de n lignes. */
function sketch(rows: readonly DiffRow[]): string {
  return rows
    .map((row) => {
      if (row.type === 'gap') return `[${row.count}]`;
      const number = row.line.newNumber ?? row.line.oldNumber;
      return row.line.kind === 'context' ? `${number}` : `${row.line.kind === 'add' ? '+' : '-'}${number}`;
    })
    .join(' ');
}

const gaps = (rows: readonly DiffRow[]): GapRow[] => rows.filter((row): row is GapRow => row.type === 'gap');

const NOTHING: Reveal = {};

describe('buildRows — repli des lignes inchangées', () => {
  it('garde trois lignes de contexte autour d’une modification', () => {
    const rows = buildRows(parsePatch(fullFilePatch(30, [15])).hunks, NOTHING, false);
    expect(sketch(rows)).toBe('[11] 12 13 14 -15 +15 16 17 18 [12]');
  });

  it('dit où se trouve chaque repli et lui donne un identifiant stable', () => {
    const rows = buildRows(parsePatch(fullFilePatch(40, [10, 30])).hunks, NOTHING, false);
    expect(sketch(rows)).toBe('[6] 7 8 9 -10 +10 11 12 13 [13] 27 28 29 -30 +30 31 32 33 [7]');
    expect(gaps(rows).map((gap) => [gap.edge, gap.id])).toEqual([
      ['start', '0:0'],
      ['middle', '0:11'],
      ['end', '0:32'],
    ]);
  });

  it('ne replie pas moins de quatre lignes', () => {
    // Entre les lignes 10 et 20 : neuf lignes inchangées, dont six de contexte. Restent trois.
    const rows = buildRows(parsePatch(fullFilePatch(20, [10, 20])).hunks, NOTHING, false);
    expect(sketch(rows)).toBe('[6] 7 8 9 -10 +10 11 12 13 14 15 16 17 18 19 -20 +20');
  });

  it('replie dès quatre lignes', () => {
    const rows = buildRows(parsePatch(fullFilePatch(21, [10, 21])).hunks, NOTHING, false);
    expect(sketch(rows)).toBe('[6] 7 8 9 -10 +10 11 12 13 [4] 18 19 20 -21 +21');
  });

  it('montre tout un petit fichier', () => {
    const rows = buildRows(parsePatch(fullFilePatch(7, [4])).hunks, NOTHING, false);
    expect(sketch(rows)).toBe('1 2 3 -4 +4 5 6 7');
  });

  it('ne replie rien dans un fichier ajouté ou supprimé', () => {
    const added = parsePatch(['--- /dev/null', '+++ b/a.txt', '@@ -0,0 +1,3 @@', '+a', '+b', '+c', ''].join('\n'));
    expect(sketch(buildRows(added.hunks, NOTHING, false))).toBe('+1 +2 +3');
    const removed = parsePatch(['--- a/a.txt', '+++ /dev/null', '@@ -1,2 +0,0 @@', '-a', '-b', ''].join('\n'));
    expect(sketch(buildRows(removed.hunks, NOTHING, false))).toBe('-1 -2');
  });

  it('donne à chaque rangée une clé unique', () => {
    const rows = buildRows(parsePatch(fullFilePatch(60, [10, 30, 50])).hunks, NOTHING, false);
    expect(new Set(rows.map((row) => row.key)).size).toBe(rows.length);
  });

  it('ne rend rien pour un patch sans bloc', () => {
    expect(buildRows([], NOTHING, false)).toEqual([]);
  });
});

describe('buildRows — blocs partiels envoyés par le serveur', () => {
  const patch = [
    '--- a/a.ts',
    '+++ b/a.ts',
    '@@ -10,7 +10,7 @@ export class Panier {',
    ' a',
    ' b',
    ' c',
    '-d',
    '+D',
    ' e',
    ' f',
    ' g',
    '@@ -40,4 +40,5 @@ function total() {',
    ' h',
    '+i',
    ' j',
    ' k',
    ' l',
    '',
  ].join('\n');

  it('signale les lignes absentes avant et entre les blocs, sans proposer de les déplier', () => {
    const rows = buildRows(parsePatch(patch).hunks, NOTHING, true);
    expect(sketch(rows)).toBe('[9] 10 11 12 -13 +13 14 15 16 [23] 40 +41 42 43 44');
    expect(gaps(rows).map((gap) => [gap.id, gap.edge, gap.section])).toEqual([
      [null, 'start', 'export class Panier {'],
      [null, 'middle', 'function total() {'],
    ]);
  });

  it('laisse intact le contexte envoyé au bord des blocs', () => {
    const wide = [
      '--- a/a.ts',
      '+++ b/a.ts',
      '@@ -20,11 +20,11 @@',
      ...Array.from({ length: 8 }, (_, index) => ` avant ${index}`),
      '-x',
      '+y',
      ' apres 0',
      ' apres 1',
      '@@ -60,2 +60,2 @@',
      '-z',
      '+w',
      ' fin',
      '',
    ].join('\n');
    const rows = buildRows(parsePatch(wide).hunks, NOTHING, false);
    expect(sketch(rows)).toBe('[19] 20 21 22 23 24 25 26 27 -28 +28 29 30 [29] -60 +60 61');
  });
});

describe('buildRows — dépliage', () => {
  const hunks = parsePatch(fullFilePatch(200, [50, 150])).hunks;
  const gapAt = (rows: readonly DiffRow[], edge: GapRow['edge']): GapRow => {
    const gap = gaps(rows).find((candidate) => candidate.edge === edge);
    if (!gap) throw new Error(`pas de repli « ${edge} »`);
    return gap;
  };

  it('déplie vingt lignes de chaque côté d’un repli central', () => {
    const before = buildRows(hunks, NOTHING, false);
    expect(gapAt(before, 'middle').count).toBe(93);
    const after = buildRows(hunks, expandGap(NOTHING, gapAt(before, 'middle')), false);
    expect(gapAt(after, 'middle').count).toBe(53);
    const numbers = after.flatMap((row) => (row.type === 'line' && row.line.kind === 'context' ? [row.line.newNumber] : []));
    expect(numbers).toContain(73);
    expect(numbers).not.toContain(74);
    expect(numbers).not.toContain(126);
    expect(numbers).toContain(127);
  });

  it('déplie le repli de tête depuis le bas, celui de fin depuis le haut', () => {
    const before = buildRows(hunks, NOTHING, false);
    let reveal = expandGap(NOTHING, gapAt(before, 'start'));
    reveal = expandGap(reveal, gapAt(before, 'end'));
    const after = buildRows(hunks, reveal, false);
    expect(gapAt(after, 'start').count).toBe(26);
    expect(gapAt(after, 'end').count).toBe(27);
    const first = after[1];
    expect(first?.type === 'line' ? first.line.newNumber : null).toBe(27);
    const last = after[after.length - 2];
    expect(last?.type === 'line' ? last.line.newNumber : null).toBe(173);
  });

  it('garde le même identifiant de repli d’un dépliage au suivant', () => {
    const before = buildRows(hunks, NOTHING, false);
    const once = buildRows(hunks, expandGap(NOTHING, gapAt(before, 'middle')), false);
    expect(gapAt(once, 'middle').id).toBe(gapAt(before, 'middle').id);
  });

  it('finit par tout montrer', () => {
    let reveal: Reveal = NOTHING;
    for (let pass = 0; pass < 10; pass += 1) {
      for (const gap of gaps(buildRows(hunks, reveal, false))) reveal = expandGap(reveal, gap);
    }
    const rows = buildRows(hunks, reveal, false);
    expect(gaps(rows)).toEqual([]);
    expect(rows).toHaveLength(202);
  });

  it('montre d’un coup un repli presque épuisé', () => {
    // 44 lignes cachées au centre : deux crans de vingt n'en laisseraient que quatre.
    const small = parsePatch(fullFilePatch(100, [20, 71])).hunks;
    const before = buildRows(small, NOTHING, false);
    expect(gapAt(before, 'middle').count).toBe(44);
    const after = buildRows(small, expandGap(NOTHING, gapAt(before, 'middle')), false);
    expect(gaps(after).map((gap) => gap.edge)).toEqual(['start', 'end']);
  });

  it('ignore un repli dont les lignes ne sont pas dans le patch', () => {
    const absent: GapRow = { type: 'gap', key: 'between:1', id: null, count: 12, section: '', edge: 'middle' };
    expect(expandGap(NOTHING, absent)).toBe(NOTHING);
  });
});

describe('buildRows — repère de section', () => {
  const code = (line: number): string => {
    if (line === 1) return "import { prix } from './prix';";
    if (line === 3) return 'export class Panier {';
    if (line === 30) return 'export function total(panier: Panier): number {';
    return `  instruction(${line});`;
  };

  it('nomme la déclaration qui englobe le code visible après le repli', () => {
    const rows = buildRows(parsePatch(fullFilePatch(60, [20, 45], code)).hunks, NOTHING, true);
    expect(gaps(rows).map((gap) => [gap.edge, gap.section])).toEqual([
      ['start', 'export class Panier {'],
      ['middle', 'export function total(panier: Panier): number {'],
      ['end', ''],
    ]);
  });

  it('ne cherche pas de section quand on ne le demande pas', () => {
    const rows = buildRows(parsePatch(fullFilePatch(60, [20, 45], code)).hunks, NOTHING, false);
    expect(gaps(rows).every((gap) => gap.section === '')).toBe(true);
  });

  it('n’a pas de section à donner avant la première déclaration', () => {
    const rows = buildRows(parsePatch(fullFilePatch(40, [20], (line) => `  instruction(${line});`)).hunks, NOTHING, true);
    expect(gaps(rows)[0]?.section).toBe('');
  });

  it.each<[string, boolean]>([
    ['export class Panier {', true],
    ['function total() {', true],
    ['def total(panier):', true],
    ['$handler = function () {', true],
    ['_interne() {', true],
    ["import { prix } from './prix';", false],
    ['from decimal import Decimal', false],
    ['const TAUX = 0.055;', false],
    ['  methode() {', false],
    ['// commentaire', false],
    ['}', false],
    ['', false],
  ])('isSectionLine(%s) → %s', (text, expected) => {
    expect(isSectionLine(text)).toBe(expected);
  });
});
