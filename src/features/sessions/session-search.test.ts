import { describe, expect, it } from 'vitest';
import { foldText, matchRanges, searchTokens, splitByRanges } from '@/features/sessions/session-search';

/** Passages trouvés, rendus sous forme de textes pour des attentes lisibles. */
function found(text: string, query: string): string[] | null {
  const ranges = matchRanges(text, searchTokens(query));
  return ranges ? ranges.map((range) => text.slice(range.start, range.end)) : null;
}

describe('forme de comparaison', () => {
  it('ignore la casse et les accents', () => {
    expect(foldText('Réécrire l’Énoncé')).toBe("reecrire l'enonce");
    expect(foldText('CHÂTEAU à Noël')).toBe('chateau a noel');
  });

  it('développe les ligatures', () => {
    expect(foldText('Cœur de bœuf')).toBe('coeur de boeuf');
    expect(foldText('Ex æquo, Straße')).toBe('ex aequo, strasse');
  });

  it('traite pareil un accent composé et un accent écrit à part', () => {
    expect(foldText('e\u0301te\u0301')).toBe(foldText('été'));
  });

  it('ramène les apostrophes typographiques à l’apostrophe du clavier', () => {
    expect(foldText('l’inventaire')).toBe("l'inventaire");
  });
});

describe('mots d’une recherche', () => {
  it('ne donne aucun mot pour une recherche vide ou blanche', () => {
    expect(searchTokens('')).toEqual([]);
    expect(searchTokens('  \t\u00a0 ')).toEqual([]);
  });

  it('sépare sur les blancs et plie chaque mot', () => {
    expect(searchTokens('  Pâtisserie   DIMANCHE ')).toEqual(['patisserie', 'dimanche']);
  });

  it('ne garde qu’une fois un mot répété', () => {
    expect(searchTokens('test Test TEST')).toEqual(['test']);
  });
});

describe('passages trouvés', () => {
  it('accepte tout texte quand il n’y a aucun mot, sans rien surligner', () => {
    expect(matchRanges('n’importe quoi', [])).toEqual([]);
    expect(matchRanges('', [])).toEqual([]);
  });

  it('renvoie null quand un mot manque', () => {
    expect(found('Refonte des remises', 'facture')).toBeNull();
    expect(found('Refonte des remises', 'refonte facture')).toBeNull();
    expect(found('', 'x')).toBeNull();
  });

  it('trouve sans tenir compte de la casse ni des accents, et rend le texte d’origine', () => {
    expect(found('Réécrire l’énoncé du château', 'ENONCE')).toEqual(['énoncé']);
    expect(found('test patisserie', 'Pâtisserie')).toEqual(['patisserie']);
  });

  it('exige tous les mots, dans n’importe quel ordre', () => {
    expect(found('Export CSV des tarifs', 'tarifs export')).toEqual(['Export', 'tarifs']);
  });

  it('trouve un mot au milieu d’un autre', () => {
    expect(found('Viennoiseries', 'noise')).toEqual(['noise']);
  });

  it('relève toutes les occurrences d’un mot', () => {
    expect(found('test du test', 'test')).toEqual(['test', 'test']);
  });

  it('fusionne les passages qui se chevauchent ou se touchent', () => {
    expect(found('facturation', 'factu turation')).toEqual(['facturation']);
    expect(found('abcd', 'ab cd')).toEqual(['abcd']);
  });

  it('couvre la ligature entière quand la recherche l’écrit en deux lettres', () => {
    expect(found('Un cœur gros', 'coeur')).toEqual(['cœur']);
    expect(found('Un cœur gros', 'oe')).toEqual(['œ']);
  });

  it('garde l’accent écrit à part avec sa lettre', () => {
    expect(found('cafe\u0301 noir', 'cafe')).toEqual(['cafe\u0301']);
  });

  it('reste juste après un caractère hors du plan de base', () => {
    expect(found('\u{1f950} croissants au beurre', 'beurre')).toEqual(['beurre']);
  });

  it('trouve l’apostrophe du clavier dans un titre typographié', () => {
    expect(found('Réécrire l’énoncé', "l'enonce")).toEqual(['l’énoncé']);
  });
});

describe('découpage pour le surlignage', () => {
  it('rend le texte entier quand rien n’est trouvé', () => {
    expect(splitByRanges('Refonte', [])).toEqual([{ text: 'Refonte', match: false }]);
  });

  it('alterne les morceaux trouvés et les autres, sans rien perdre du texte', () => {
    const text = 'Export CSV des tarifs';
    const pieces = splitByRanges(text, matchRanges(text, searchTokens('csv tarif')) ?? []);
    expect(pieces).toEqual([
      { text: 'Export ', match: false },
      { text: 'CSV', match: true },
      { text: ' des ', match: false },
      { text: 'tarif', match: true },
      { text: 's', match: false },
    ]);
    expect(pieces.map((piece) => piece.text).join('')).toBe(text);
  });

  it('ne produit pas de morceau vide quand le texte commence ou finit par un passage trouvé', () => {
    expect(splitByRanges('test', [{ start: 0, end: 4 }])).toEqual([{ text: 'test', match: true }]);
    expect(splitByRanges('', [])).toEqual([]);
  });
});
