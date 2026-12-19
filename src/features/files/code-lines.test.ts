/** Tests de `code-lines.ts` : préparation du texte et géométrie des lignes de l'aperçu. */
import { describe, expect, it } from 'vitest';
import {
  chunkLines,
  clampLine,
  CODE_PADDING,
  gutterDigits,
  LINE_HEIGHT,
  lineNumbers,
  lineTop,
  prepareText,
  scrollTopForLine,
} from '@/features/files/code-lines';

describe('prepareText', () => {
  it('compte les lignes et mesure la plus longue', () => {
    expect(prepareText('const a = 1;\nlet b;\n', false)).toEqual({ text: 'const a = 1;\nlet b;', lineCount: 2, columns: 12 });
  });

  it('ne compte pas de ligne après le saut final', () => {
    expect(prepareText('a\nb\n', false).lineCount).toBe(2);
    expect(prepareText('a\nb', false).lineCount).toBe(2);
  });

  it('garde les lignes vides, y compris à la fin', () => {
    expect(prepareText('a\n\nb\n\n', false)).toMatchObject({ text: 'a\n\nb\n', lineCount: 4 });
  });

  it('unifie les fins de ligne de Windows et des vieux Mac', () => {
    expect(prepareText('a\r\nb\rc', false)).toMatchObject({ text: 'a\nb\nc', lineCount: 3 });
  });

  it('compte une tabulation pour deux colonnes', () => {
    expect(prepareText('\t\tx', false).columns).toBe(5);
  });

  it('tient un fichier vide pour zéro ligne', () => {
    expect(prepareText('', false)).toEqual({ text: '', lineCount: 0, columns: 0 });
    expect(prepareText('\n', false)).toEqual({ text: '', lineCount: 0, columns: 0 });
  });

  it('retire la dernière ligne, incomplète, d’un contenu tronqué', () => {
    expect(prepareText('ligne 1\nligne 2\nlig', true)).toMatchObject({ text: 'ligne 1\nligne 2', lineCount: 2 });
  });

  it('garde la seule ligne d’un contenu tronqué, sans le caractère coupé en deux', () => {
    expect(prepareText('{"a":"ét�', true)).toMatchObject({ text: '{"a":"ét', lineCount: 1 });
  });
});

describe('chunkLines', () => {
  it('regroupe les lignes par blocs, chacune terminée par un saut', () => {
    expect(chunkLines(['a', 'b', 'c', 'd', 'e'], 2)).toEqual([
      { start: 0, count: 2, html: 'a\nb\n' },
      { start: 2, count: 2, html: 'c\nd\n' },
      { start: 4, count: 1, html: 'e\n' },
    ]);
  });

  it('garde une ligne vide en fin de bloc', () => {
    expect(chunkLines(['a', ''], 2)).toEqual([{ start: 0, count: 2, html: 'a\n\n' }]);
  });

  it('ne produit aucun bloc sans ligne', () => {
    expect(chunkLines([])).toEqual([]);
  });
});

describe('lineNumbers', () => {
  it('écrit un numéro par ligne', () => {
    expect(lineNumbers(3)).toBe('1\n2\n3\n');
    expect(lineNumbers(0)).toBe('');
  });
});

describe('gutterDigits', () => {
  it('réserve au moins trois chiffres', () => {
    expect(gutterDigits(0)).toBe(3);
    expect(gutterDigits(42)).toBe(3);
    expect(gutterDigits(999)).toBe(3);
  });

  it('s’élargit pour les longs fichiers', () => {
    expect(gutterDigits(1000)).toBe(4);
    expect(gutterDigits(12345)).toBe(5);
  });
});

describe('clampLine', () => {
  it('ramène la ligne demandée dans le fichier', () => {
    expect(clampLine(12, 40)).toBe(12);
    expect(clampLine(0, 40)).toBe(1);
    expect(clampLine(-4, 40)).toBe(1);
    expect(clampLine(99, 40)).toBe(40);
    expect(clampLine(3.9, 40)).toBe(3);
  });

  it('retombe sur la première ligne quand la demande est illisible', () => {
    expect(clampLine(Number.NaN, 40)).toBe(1);
    expect(clampLine(5, 0)).toBe(1);
  });
});

describe('position d’une ligne', () => {
  it('place la première ligne sous la marge du haut', () => {
    expect(lineTop(1)).toBe(CODE_PADDING);
    expect(lineTop(11)).toBe(CODE_PADDING + 10 * LINE_HEIGHT);
  });

  it('amène la ligne visée au tiers supérieur de la zone visible', () => {
    expect(scrollTopForLine(101, 300)).toBe(lineTop(101) - 100);
  });

  it('ne défile pas quand la ligne est déjà en haut du fichier', () => {
    expect(scrollTopForLine(2, 600)).toBe(0);
  });
});
