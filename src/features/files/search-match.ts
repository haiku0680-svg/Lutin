/**
 * Mise en évidence de ce que la requête a trouvé dans un chemin. Le serveur classe les
 * résultats (recherche floue) mais ne dit pas où il a trouvé : on le retrouve ici, au mieux,
 * pour que l'œil voie pourquoi un résultat est là. Logique pure.
 */

/** Portion `[start, end[` d'un texte. */
export interface Range {
  start: number;
  end: number;
}

export interface Segment {
  text: string;
  match: boolean;
}

/** Position des caractères de `term` dans `text`, dans l'ordre, à partir de `from` ; `null` s'il en manque. */
function subsequence(text: string, term: string, from: number): Range[] | null {
  const ranges: Range[] = [];
  let cursor = from;
  for (const character of term) {
    const index = text.indexOf(character, cursor);
    if (index === -1) return null;
    const last = ranges[ranges.length - 1];
    if (last && last.end === index) last.end = index + character.length;
    else ranges.push({ start: index, end: index + character.length });
    cursor = index + character.length;
  }
  return ranges;
}

function merge(ranges: Range[]): Range[] {
  const sorted = [...ranges].sort((a, b) => a.start - b.start);
  const merged: Range[] = [];
  for (const range of sorted) {
    const last = merged[merged.length - 1];
    if (last && range.start <= last.end) last.end = Math.max(last.end, range.end);
    else merged.push({ ...range });
  }
  return merged;
}

/**
 * Portions de `path` à mettre en évidence pour `query`. Chaque mot de la requête est cherché
 * tel quel, de préférence dans le nom du fichier, puis dans tout le chemin ; à défaut ses
 * lettres sont cherchées une à une, dans l'ordre, comme le fait une recherche floue.
 */
export function matchRanges(path: string, query: string): Range[] {
  const text = path.toLowerCase();
  // Rare, mais certaines lettres changent de longueur en minuscules : les positions seraient fausses.
  if (text.length !== path.length) return [];
  const nameStart = text.lastIndexOf('/') + 1;
  const found: Range[] = [];
  for (const term of query.toLowerCase().split(/\s+/)) {
    if (term.length === 0) continue;
    const inName = text.indexOf(term, nameStart);
    const exact = inName !== -1 ? inName : text.indexOf(term);
    if (exact !== -1) {
      found.push({ start: exact, end: exact + term.length });
      continue;
    }
    const loose = subsequence(text, term, nameStart) ?? subsequence(text, term, 0);
    if (loose) found.push(...loose);
  }
  return merge(found);
}

/** Restreint des portions à la fenêtre `[from, to[` et les exprime depuis `from`. */
export function sliceRanges(ranges: readonly Range[], from: number, to: number): Range[] {
  const sliced: Range[] = [];
  for (const range of ranges) {
    const start = Math.max(range.start, from);
    const end = Math.min(range.end, to);
    if (start < end) sliced.push({ start: start - from, end: end - from });
  }
  return sliced;
}

/** Découpe `text` en morceaux, mis en évidence ou non, selon des portions triées et disjointes. */
export function splitByRanges(text: string, ranges: readonly Range[]): Segment[] {
  const segments: Segment[] = [];
  let cursor = 0;
  for (const range of ranges) {
    if (range.start > cursor) segments.push({ text: text.slice(cursor, range.start), match: false });
    segments.push({ text: text.slice(range.start, range.end), match: true });
    cursor = range.end;
  }
  if (cursor < text.length) segments.push({ text: text.slice(cursor), match: false });
  return segments;
}
