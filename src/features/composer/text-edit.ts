/**
 * Édition de texte, sans DOM : positions, remplacements et insertion « venue d'ailleurs ».
 * Les positions sont des indices de chaîne JavaScript (unités UTF-16), comme celles du
 * champ de saisie et celles que le serveur attend pour les mentions.
 */

export interface TextRange {
  start: number;
  end: number;
}

/** Remplacement à effectuer dans un texte : ce qui est retiré, ce qui prend sa place. */
export interface TextEdit {
  range: TextRange;
  insert: string;
}

export interface EditedText {
  text: string;
  /** Position du curseur après l'édition : juste après le texte inséré. */
  caret: number;
}

/** Ramène une plage dans les bornes du texte (une sélection peut dater d'un texte plus long). */
export function clampRange(text: string, range: TextRange): TextRange {
  const start = Math.min(Math.max(0, range.start), text.length);
  const end = Math.min(Math.max(start, range.end), text.length);
  return { start, end };
}

export function applyEdit(text: string, edit: TextEdit): EditedText {
  const { start, end } = clampRange(text, edit.range);
  return { text: text.slice(0, start) + edit.insert + text.slice(end), caret: start + edit.insert.length };
}

/** Après ces caractères, un texte inséré n'a pas besoin d'être détaché par une espace. */
const OPENING = /[\s([{"'«]/;

/**
 * Insertion demandée par une autre partie de l'app (idée de départ, chemin de fichier…) :
 * le texte remplace la sélection, et une espace le sépare du mot précédent s'il s'y collerait.
 */
export function insertionEdit(text: string, selection: TextRange, insert: string): TextEdit {
  const range = clampRange(text, selection);
  const before = text[range.start - 1];
  const glued = insert.length > 0 && before !== undefined && !OPENING.test(before) && !/^\s/.test(insert);
  return { range, insert: glued ? ` ${insert}` : insert };
}

/** Le curseur est-il sur la première ligne du texte ? */
export function isOnFirstLine(text: string, caret: number): boolean {
  return !text.slice(0, caret).includes('\n');
}

/** Le curseur est-il sur la dernière ligne du texte ? */
export function isOnLastLine(text: string, caret: number): boolean {
  return !text.slice(caret).includes('\n');
}

/** Minuscules sans accents, pour comparer une saisie à un nom sans se soucier de la casse. */
export function fold(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase();
}

/** Vrai si chaque mot de `query` apparaît dans `haystack` (comparaison sans casse ni accents). */
export function matchesTerms(haystack: string, query: string): boolean {
  const folded = fold(haystack);
  return fold(query)
    .split(/\s+/)
    .filter((term) => term.length > 0)
    .every((term) => folded.includes(term));
}
