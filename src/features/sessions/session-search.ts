/**
 * Recherche dans les titres de conversation : comparaison insensible à la casse et aux
 * accents, et repérage des passages trouvés pour pouvoir les surligner.
 */

/** Portion `[start, end[` d'un texte, en positions de la chaîne d'origine. */
export interface TextRange {
  start: number;
  end: number;
}

// Caractères que la décomposition Unicode ne ramène pas à leur forme de saisie : ligatures
// (« cœur » doit se trouver en tapant « coeur ») et apostrophes typographiques.
const EXPANSIONS: Readonly<Record<string, string>> = {
  œ: 'oe',
  æ: 'ae',
  ß: 'ss',
  '\u2019': "'",
  '\u02bc': "'",
};

const COMBINING_MARK = /\p{M}/u;

function foldChar(char: string): string {
  const lower = char.toLowerCase();
  return EXPANSIONS[lower] ?? lower.normalize('NFD').replace(/\p{M}/gu, '');
}

/** Forme de comparaison d'un texte : minuscules, sans accents, ligatures développées. */
export function foldText(text: string): string {
  let folded = '';
  for (const char of text) folded += foldChar(char);
  return folded;
}

/** Mots d'une recherche, prêts à comparer. Une recherche vide ne donne aucun mot. */
export function searchTokens(query: string): string[] {
  return [...new Set(foldText(query).split(/\s+/).filter((token) => token.length > 0))];
}

function mergeRanges(ranges: TextRange[]): TextRange[] {
  const sorted = [...ranges].sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: TextRange[] = [];
  for (const range of sorted) {
    const last = merged[merged.length - 1];
    if (last && range.start <= last.end) last.end = Math.max(last.end, range.end);
    else merged.push({ ...range });
  }
  return merged;
}

/**
 * Cherche chaque mot de `tokens` dans `text`. Renvoie `null` si un mot manque (le texte ne
 * correspond pas), sinon les passages trouvés, fusionnés et triés ; aucun mot : aucun passage.
 */
export function matchRanges(text: string, tokens: readonly string[]): TextRange[] | null {
  if (tokens.length === 0) return [];

  // Le texte plié n'a pas la longueur de l'original (« œ » devient « oe », un accent
  // décomposé disparaît) : on garde, pour chaque caractère plié, d'où il vient.
  let folded = '';
  const starts: number[] = [];
  const ends: number[] = [];
  let offset = 0;
  for (const char of text) {
    const piece = foldChar(char);
    for (let index = 0; index < piece.length; index += 1) {
      starts.push(offset);
      ends.push(offset + char.length);
    }
    folded += piece;
    offset += char.length;
  }

  const found: TextRange[] = [];
  for (const token of tokens) {
    let from = folded.indexOf(token);
    if (from === -1) return null;
    while (from !== -1) {
      let end = ends[from + token.length - 1] ?? text.length;
      // Un accent écrit à part (forme décomposée) reste attaché à sa lettre.
      while (end < text.length && COMBINING_MARK.test(text.charAt(end))) end += 1;
      found.push({ start: starts[from] ?? 0, end });
      from = folded.indexOf(token, from + token.length);
    }
  }
  return mergeRanges(found);
}

/** Découpe `text` en morceaux alternés, trouvés ou non, pour l'affichage surligné. */
export function splitByRanges(text: string, ranges: readonly TextRange[]): { text: string; match: boolean }[] {
  const pieces: { text: string; match: boolean }[] = [];
  let cursor = 0;
  for (const range of ranges) {
    if (range.start > cursor) pieces.push({ text: text.slice(cursor, range.start), match: false });
    pieces.push({ text: text.slice(range.start, range.end), match: true });
    cursor = range.end;
  }
  if (cursor < text.length) pieces.push({ text: text.slice(cursor), match: false });
  return pieces;
}
