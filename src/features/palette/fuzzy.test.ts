import { describe, expect, it } from 'vitest';
import { foldText, fuzzyMatch, mergeRanges, queryTerms } from '@/features/palette/fuzzy';

function marked(text: string, query: string, strict = false): string {
  const match = fuzzyMatch(query, text, strict);
  if (!match) return '∅';
  let out = '';
  let cursor = 0;
  for (const range of match.ranges) {
    out += `${text.slice(cursor, range.start)}[${text.slice(range.start, range.end)}]`;
    cursor = range.end;
  }
  return out + text.slice(cursor);
}

function score(text: string, query: string): number {
  return fuzzyMatch(query, text)?.score ?? Number.NEGATIVE_INFINITY;
}

describe('foldText', () => {
  it('replie casse et accents en gardant les positions d’origine', () => {
    const folded = foldText('Élan Œuvre');
    expect(folded.chars).toBe('elan oeuvre');
    // « œ » devient deux lettres qui renvoient toutes deux au même caractère d’origine.
    expect(folded.starts[5]).toBe(5);
    expect(folded.starts[6]).toBe(5);
    expect(folded.ends[6]).toBe(6);
  });

  it('marque le début du texte, des mots et des bosses de chameau', () => {
    const folded = foldText('ab cdEf');
    expect(folded.bonus[0]).toBeGreaterThan(0);
    expect(folded.bonus[1]).toBe(0);
    expect(folded.bonus[3]).toBeGreaterThan(0);
    expect(folded.bonus[5]).toBeGreaterThan(0);
  });

  it('ramène les espaces insécables à une espace ordinaire', () => {
    expect(foldText('a b c').chars).toBe('a b c');
  });
});

describe('queryTerms', () => {
  it('découpe la requête en termes repliés, sans doublon', () => {
    expect(queryTerms('  Thème  thème  CLAIR ')).toEqual(['theme', 'clair']);
  });

  it('renvoie une liste vide pour une requête blanche', () => {
    expect(queryTerms('   ')).toEqual([]);
  });
});

describe('mergeRanges', () => {
  it('fusionne les plages qui se touchent ou se chevauchent, et les trie', () => {
    expect(
      mergeRanges([
        { start: 5, end: 7 },
        { start: 0, end: 2 },
        { start: 2, end: 3 },
        { start: 6, end: 9 },
      ]),
    ).toEqual([
      { start: 0, end: 3 },
      { start: 5, end: 9 },
    ]);
  });
});

describe('fuzzyMatch', () => {
  it('trouve une sous-séquence et met en évidence les lettres trouvées', () => {
    expect(marked('Nouvelle conversation', 'nc')).toBe('[N]ouvelle [c]onversation');
  });

  it('ignore la casse et les accents dans les deux sens', () => {
    expect(marked('Thème suivant', 'THEME')).toBe('[Thème] suivant');
    expect(marked('Aller aux reglages', 'réglages')).toBe('Aller aux [reglages]');
  });

  it('refuse les lettres dans le désordre', () => {
    expect(fuzzyMatch('cn', 'Nouvelle')).toBeNull();
  });

  it('exige chaque terme, dans n’importe quel ordre', () => {
    expect(marked('Atelier : terminal', 'term atel')).toBe('[Atel]ier : [term]inal');
    expect(fuzzyMatch('term zzz', 'Atelier : terminal')).toBeNull();
  });

  it('préfère les lettres consécutives aux lettres éparpillées', () => {
    expect(score('terminal', 'term')).toBeGreaterThan(score('tabler ermite', 'term'));
  });

  it('préfère un début de mot à un milieu de mot', () => {
    expect(score('Aller aux réglages', 'reg')).toBeGreaterThan(score('Interrègne', 'reg'));
  });

  it('préfère le début du texte, puis le texte le plus court', () => {
    expect(score('Palette de commandes', 'pal')).toBeGreaterThan(score('Une palette', 'pal'));
    expect(score('Papier', 'pap')).toBeGreaterThan(score('Papier peint ancien', 'pap'));
  });

  it('choisit le meilleur placement, pas le premier venu', () => {
    // Le « t » du début de « terminal » vaut mieux que celui de « Atelier ».
    expect(marked('Atelier : terminal', 'term')).toBe('Atelier : [term]inal');
  });

  it('en mode strict, écarte les correspondances fortuites', () => {
    expect(fuzzyMatch('term', 'interrompre', true)).toBeNull();
    expect(fuzzyMatch('term', 'Atelier : terminal', true)).not.toBeNull();
    expect(marked('Nouvelle conversation', 'nc', true)).toBe('[N]ouvelle [c]onversation');
  });

  it('en mode strict, refuse deux lettres isolées au milieu d’un mot, mais pas trois', () => {
    // Non-régression : « tva » faisait passer « Thème suivant » devant le fichier tva.ts.
    expect(fuzzyMatch('tva', 'Thème suivant', true)).toBeNull();
    expect(marked('Tableau de bord', 'tbord', true)).toBe('[T]ableau de [bord]');
    expect(marked('Dashboard', 'board', true)).toBe('Dash[board]');
    expect(marked('Thème suivant', 'tsu', true)).toBe('[T]hème [su]ivant');
    // Hors mode strict, la correspondance reste possible, classée après les bonnes.
    expect(fuzzyMatch('tva', 'Thème suivant')).not.toBeNull();
  });

  it('accepte une requête vide avec un score nul', () => {
    expect(fuzzyMatch('', 'peu importe')).toEqual({ score: 0, ranges: [] });
  });

  it('reste rapide et sûr sur un texte très long', () => {
    const long = 'a'.repeat(5000);
    expect(fuzzyMatch('aaa', long)).not.toBeNull();
  });

  it('met en évidence un caractère d’origine entier même s’il se replie en deux lettres', () => {
    expect(marked('Cœur', 'coe')).toBe('[Cœ]ur');
  });
});
