/**
 * Surlignage fin : ce qui a changé, au mot près, entre une ligne supprimée et la ligne
 * ajoutée qui la remplace.
 *
 * Deux étapes, toutes deux pures : apparier les lignes d'un bloc de modifications
 * (`pairChangedLines`), puis comparer chaque paire jeton par jeton (`diffWords`).
 */

/** Portion de texte `[start, end[`, en unités UTF-16 (les indices d'une chaîne JavaScript). */
export interface TextRange {
  start: number;
  end: number;
}

export interface WordDiff {
  /** Portions de l'ancienne ligne absentes de la nouvelle. */
  removed: TextRange[];
  /** Portions de la nouvelle ligne absentes de l'ancienne. */
  added: TextRange[];
}

/** Au-delà (code minifié, données en ligne), la comparaison coûte cher et n'apprend rien. */
const MAX_LINE_LENGTH = 1200;
/** Taille maximale de la table de comparaison de deux lignes (jetons × jetons). */
const MAX_TOKEN_CELLS = 40_000;
/**
 * Part minimale de texte commun pour surligner : en dessous, la ligne a été réécrite et
 * des marques partout ne diraient rien de plus que la couleur de la ligne.
 */
const MIN_SIMILARITY = 0.4;
/** Ressemblance minimale pour apparier deux lignes d'un bloc. */
const MIN_PAIR_SCORE = 0.35;
/** Taille maximale de la table d'appariement d'un bloc (lignes × lignes). */
const MAX_PAIR_CELLS = 4000;

// Un mot, une suite de blancs, ou un seul autre caractère (ponctuation, opérateur).
const TOKEN = /[\p{L}\p{N}_]+|\s+|[^\p{L}\p{N}_\s]/gu;

const isBlank = (token: string): boolean => token.trim().length === 0;

function tokenize(text: string): string[] {
  return text.match(TOKEN) ?? [];
}

/**
 * Jetons communs aux deux suites, dans l'ordre (plus longue sous-suite commune) :
 * `keptA[i]` dit si le jeton `i` de `a` se retrouve dans `b`, et réciproquement.
 */
function commonTokens(a: readonly string[], b: readonly string[]): { keptA: boolean[]; keptB: boolean[] } {
  const keptA = a.map(() => false);
  const keptB = b.map(() => false);

  // Le début et la fin sont presque toujours identiques : les écarter d'abord réduit la table.
  let prefix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) {
    keptA[prefix] = true;
    keptB[prefix] = true;
    prefix += 1;
  }
  let endA = a.length;
  let endB = b.length;
  while (endA > prefix && endB > prefix && a[endA - 1] === b[endB - 1]) {
    endA -= 1;
    endB -= 1;
    keptA[endA] = true;
    keptB[endB] = true;
  }

  const rows = endA - prefix;
  const columns = endB - prefix;
  if (rows === 0 || columns === 0 || rows * columns > MAX_TOKEN_CELLS) return { keptA, keptB };

  const width = columns + 1;
  const lengths = new Uint16Array((rows + 1) * width);
  for (let row = rows - 1; row >= 0; row -= 1) {
    for (let column = columns - 1; column >= 0; column -= 1) {
      const cell = row * width + column;
      lengths[cell] =
        a[prefix + row] === b[prefix + column]
          ? (lengths[cell + width + 1] ?? 0) + 1
          : Math.max(lengths[cell + width] ?? 0, lengths[cell + 1] ?? 0);
    }
  }
  let row = 0;
  let column = 0;
  while (row < rows && column < columns) {
    if (a[prefix + row] === b[prefix + column]) {
      keptA[prefix + row] = true;
      keptB[prefix + column] = true;
      row += 1;
      column += 1;
    } else if ((lengths[(row + 1) * width + column] ?? 0) >= (lengths[row * width + column + 1] ?? 0)) {
      row += 1;
    } else {
      column += 1;
    }
  }
  return { keptA, keptB };
}

/** Portions modifiées d'une ligne, d'après ses jetons conservés ou non. */
function changedRanges(tokens: readonly string[], kept: readonly boolean[]): TextRange[] {
  const ranges: TextRange[] = [];
  let offset = 0;
  /** Fin d'un blanc inchangé qui suit immédiatement la dernière portion, ou -1. */
  let bridge = -1;
  tokens.forEach((token, index) => {
    const start = offset;
    offset += token.length;
    const last = ranges[ranges.length - 1];
    if (kept[index]) {
      bridge = last !== undefined && last.end === start && isBlank(token) ? offset : -1;
      return;
    }
    // Deux mots modifiés que seul un blanc sépare se lisent mieux d'un seul tenant.
    if (last !== undefined && (last.end === start || bridge === start)) last.end = offset;
    else ranges.push({ start, end: offset });
    bridge = -1;
  });
  return ranges;
}

function visibleLength(tokens: readonly string[], kept?: readonly boolean[]): number {
  let length = 0;
  tokens.forEach((token, index) => {
    if (!isBlank(token) && (kept === undefined || kept[index])) length += token.length;
  });
  return length;
}

/**
 * Compare deux lignes au mot près. Renvoie `null` quand un surlignage n'aiderait pas :
 * lignes identiques, trop longues, ou trop différentes pour être « la même, retouchée ».
 */
export function diffWords(oldText: string, newText: string): WordDiff | null {
  if (oldText === newText) return null;
  if (oldText.length > MAX_LINE_LENGTH || newText.length > MAX_LINE_LENGTH) return null;
  const oldTokens = tokenize(oldText);
  const newTokens = tokenize(newText);
  const { keptA, keptB } = commonTokens(oldTokens, newTokens);

  // La ressemblance se mesure hors blancs : une ligne seulement réindentée reste « la même »,
  // et c'est alors son indentation qu'il faut montrer. On la rapporte à la moyenne des deux
  // longueurs pour qu'une ligne enrichie (un appel enveloppé dans un autre) compte encore.
  const total = visibleLength(oldTokens) + visibleLength(newTokens);
  if (total > 0 && (2 * visibleLength(oldTokens, keptA)) / total < MIN_SIMILARITY) return null;

  const removed = changedRanges(oldTokens, keptA);
  const added = changedRanges(newTokens, keptB);
  return removed.length === 0 && added.length === 0 ? null : { removed, added };
}

/**
 * Ressemblance de deux lignes, de 0 à 1 : part de texte portée par des jetons communs,
 * sans tenir compte de l'ordre. Chaque jeton pèse sa longueur, sinon deux lignes qui
 * n'ont que leur ponctuation en commun (`f(x);` et `g(y);`) passeraient pour proches.
 */
function pairScore(a: ReadonlyMap<string, number>, sizeA: number, b: ReadonlyMap<string, number>, sizeB: number): number {
  if (sizeA === 0 || sizeB === 0) return 0;
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  let shared = 0;
  for (const [token, count] of small) shared += Math.min(count, large.get(token) ?? 0) * token.length;
  return (2 * shared) / (sizeA + sizeB);
}

/** Jetons visibles d'une ligne et leur nombre d'occurrences ; `size` : longueur visible totale. */
function tokenBag(text: string): { bag: Map<string, number>; size: number } {
  const bag = new Map<string, number>();
  let size = 0;
  for (const token of tokenize(text)) {
    if (isBlank(token)) continue;
    bag.set(token, (bag.get(token) ?? 0) + 1);
    size += token.length;
  }
  return { bag, size };
}

/**
 * Apparie les lignes supprimées et ajoutées d'un même bloc : chaque paire `[supprimée,
 * ajoutée]` désigne « la même ligne, avant et après ». L'ordre est respecté (pas de
 * croisement) et une ligne sans équivalent reste seule.
 */
export function pairChangedLines(removed: readonly string[], added: readonly string[]): [number, number][] {
  const rows = removed.length;
  const columns = added.length;
  if (rows === 0 || columns === 0) return [];
  if (rows === 1 && columns === 1) return [[0, 0]];
  if (rows * columns > MAX_PAIR_CELLS) {
    // Gros bloc réécrit : seul l'alignement ligne à ligne reste abordable, et il n'a de
    // sens que si le bloc a gardé sa taille.
    return rows === columns ? removed.map((_, index): [number, number] => [index, index]) : [];
  }

  const removedBags = removed.map(tokenBag);
  const addedBags = added.map(tokenBag);
  const width = columns + 1;
  const scores = new Float64Array(rows * columns);
  const best = new Float64Array((rows + 1) * width);
  for (let row = rows - 1; row >= 0; row -= 1) {
    const left = removedBags[row];
    for (let column = columns - 1; column >= 0; column -= 1) {
      const right = addedBags[column];
      const score = left && right ? pairScore(left.bag, left.size, right.bag, right.size) : 0;
      scores[row * columns + column] = score;
      const skip = Math.max(best[(row + 1) * width + column] ?? 0, best[row * width + column + 1] ?? 0);
      const take = score >= MIN_PAIR_SCORE ? (best[(row + 1) * width + column + 1] ?? 0) + score : 0;
      best[row * width + column] = Math.max(skip, take);
    }
  }

  const pairs: [number, number][] = [];
  let row = 0;
  let column = 0;
  while (row < rows && column < columns) {
    const score = scores[row * columns + column] ?? 0;
    const here = best[row * width + column] ?? 0;
    if (score >= MIN_PAIR_SCORE && here === (best[(row + 1) * width + column + 1] ?? 0) + score) {
      pairs.push([row, column]);
      row += 1;
      column += 1;
    } else if (here === (best[(row + 1) * width + column] ?? 0)) {
      row += 1;
    } else {
      column += 1;
    }
  }
  return pairs;
}
