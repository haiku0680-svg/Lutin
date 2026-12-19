/** Tests de `search-match.ts` : où la requête se retrouve dans un chemin. */
import { describe, expect, it } from 'vitest';
import { matchRanges, sliceRanges, splitByRanges } from '@/features/files/search-match';

/** Texte mis en évidence, pour des attentes lisibles. */
const marked = (path: string, query: string): string =>
  splitByRanges(path, matchRanges(path, query))
    .map((segment) => (segment.match ? `[${segment.text}]` : segment.text))
    .join('');

describe('matchRanges', () => {
  it('met en évidence le mot cherché dans le nom du fichier', () => {
    expect(marked('src/panier.ts', 'pan')).toBe('src/[pan]ier.ts');
  });

  it('préfère le nom du fichier au dossier', () => {
    expect(marked('tests/tva.test.ts', 'te')).toBe('tests/tva.[te]st.ts');
  });

  it('cherche dans le dossier quand le nom ne contient pas le mot', () => {
    expect(marked('src/utils/format.ts', 'util')).toBe('src/[util]s/format.ts');
  });

  it('ignore la casse', () => {
    expect(marked('README.md', 'read')).toBe('[READ]ME.md');
    expect(marked('src/tva.ts', 'TVA')).toBe('src/[tva].ts');
  });

  it('traite chaque mot de la requête', () => {
    expect(marked('tests/tva.test.ts', 'tva tests')).toBe('[tests]/[tva].test.ts');
  });

  it('accepte un fragment de chemin à cheval sur un séparateur', () => {
    expect(marked('src/panier.ts', 'c/pa')).toBe('sr[c/pa]nier.ts');
    expect(marked('src/panier.ts', 's/p')).toBe('[s]rc[/p]anier.ts');
  });

  it('retrouve des lettres dispersées, dans l’ordre', () => {
    expect(marked('src/panier.ts', 'pnr')).toBe('src/[p]a[n]ie[r].ts');
  });

  it('fusionne les portions qui se touchent ou se recouvrent', () => {
    expect(matchRanges('src/panier.ts', 'pan ani')).toEqual([{ start: 4, end: 8 }]);
  });

  it('ne met rien en évidence quand la requête est introuvable ou vide', () => {
    expect(matchRanges('src/panier.ts', 'xyz')).toEqual([]);
    expect(matchRanges('src/panier.ts', '   ')).toEqual([]);
  });

  it('renonce quand les minuscules décaleraient les positions', () => {
    expect(matchRanges('İstanbul.md', 'stan')).toEqual([]);
  });
});

describe('sliceRanges', () => {
  it('restreint les portions à une fenêtre et les exprime depuis son début', () => {
    const ranges = [
      { start: 0, end: 3 },
      { start: 4, end: 7 },
    ];
    expect(sliceRanges(ranges, 4, 13)).toEqual([{ start: 0, end: 3 }]);
    expect(sliceRanges(ranges, 0, 3)).toEqual([{ start: 0, end: 3 }]);
  });

  it('coupe une portion à cheval sur la limite', () => {
    expect(sliceRanges([{ start: 2, end: 6 }], 4, 10)).toEqual([{ start: 0, end: 2 }]);
    expect(sliceRanges([{ start: 2, end: 6 }], 0, 4)).toEqual([{ start: 2, end: 4 }]);
  });
});

describe('splitByRanges', () => {
  it('rend le texte entier quand rien n’est à mettre en évidence', () => {
    expect(splitByRanges('panier.ts', [])).toEqual([{ text: 'panier.ts', match: false }]);
  });

  it('alterne les morceaux ordinaires et mis en évidence', () => {
    expect(splitByRanges('panier.ts', [{ start: 0, end: 3 }])).toEqual([
      { text: 'pan', match: true },
      { text: 'ier.ts', match: false },
    ]);
  });

  it('ne produit aucun morceau pour un texte vide', () => {
    expect(splitByRanges('', [])).toEqual([]);
  });
});
