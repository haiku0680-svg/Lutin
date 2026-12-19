/**
 * Recherche floue de la palette. Une requête correspond à un texte quand ses lettres s'y
 * retrouvent dans l'ordre (sous-séquence), sans tenir compte de la casse ni des accents.
 *
 * Toutes les correspondances ne se valent pas : le score récompense ce qu'un humain voit
 * comme un bon résultat (début du texte, début d'un mot, lettres qui se suivent) et pénalise
 * les lettres éparpillées. Parmi toutes les façons de placer la requête dans le texte, on
 * retient la mieux notée : c'est elle qui est mise en évidence à l'écran.
 */

export interface Range {
  /** Index de début dans le texte d'origine (inclus). */
  start: number;
  /** Index de fin dans le texte d'origine (exclu). */
  end: number;
}

export interface FuzzyMatch {
  /** Plus il est élevé, meilleure est la correspondance. Comparable entre textes pour une même requête. */
  score: number;
  /** Portions du texte d'origine à mettre en évidence, triées et sans chevauchement. */
  ranges: Range[];
}

/** Texte « replié » pour la comparaison : minuscules, sans accents, positions d'origine conservées. */
export interface FoldedText {
  readonly source: string;
  /** Peut différer en longueur de `source` (« œ » devient « oe », un accent isolé disparaît). */
  readonly chars: string;
  /** Pour chaque caractère replié, début et fin du caractère d'origine dont il provient. */
  readonly starts: readonly number[];
  readonly ends: readonly number[];
  /** Bonus de position de chaque caractère replié : non nul au début du texte ou d'un mot. */
  readonly bonus: readonly number[];
}

/* Barème. Les valeurs n'ont de sens que les unes par rapport aux autres. */
const SCORE_LETTER = 16;
const BONUS_FIRST = 12;
const BONUS_WORD = 10;
/** Majuscule au milieu d'un mot (`sessionStore`) ou passage d'une lettre à un chiffre (`v2`). */
const BONUS_CAMEL = 6;
const BONUS_CONSECUTIVE = 10;
/** Un saut coûte de plus en plus cher avec sa longueur, puis plafonne : « nc » doit rester
    un bon résultat pour « Nouvelle conversation », quelle que soit la longueur du premier mot. */
const GAP_OPEN = 4;
const GAP_EXTEND = 1;
const GAP_MAX = 10;
const GAP_WINDOW = (GAP_MAX - GAP_OPEN) / GAP_EXTEND;
const LEADING = 1;
const LEADING_MAX = 6;
/** Lettre trouvée seule au milieu d'un mot : le signe d'une correspondance fortuite. */
const ORPHAN = 8;
/** À correspondance égale, le texte le plus court est le plus proche de ce qui a été tapé. */
const LENGTH = 0.25;
const LENGTH_MAX = 32;

/** Garde-fous : au-delà, la fin d'un texte n'est pas cherchée et la requête est tronquée. */
const MAX_TEXT = 240;
const MAX_TERM = 64;
const MAX_TERMS = 8;

const NONE = Number.NEGATIVE_INFINITY;

const SEPARATOR = 0;
const LOWER = 1;
const UPPER = 2;
const DIGIT = 3;

const MARKS = /\p{M}+/gu;
const LETTER = /\p{L}/u;
const NUMBER = /\p{N}/u;

/** Caractères que la décomposition Unicode ne ramène pas à leur équivalent tapé au clavier. */
const REPLACEMENTS: Readonly<Record<string, string>> = {
  œ: 'oe',
  Œ: 'oe',
  æ: 'ae',
  Æ: 'ae',
  ß: 'ss',
  '’': "'",
  '‘': "'",
  ʼ: "'",
  '–': '-',
  '—': '-',
  '‑': '-',
  '\u00a0': ' ',
  '\u202f': ' ',
  '\u2009': ' ',
};

function foldCharacter(character: string): string {
  const code = character.charCodeAt(0);
  if (code < 128) return code >= 65 && code <= 90 ? String.fromCharCode(code + 32) : character;
  const replacement = REPLACEMENTS[character];
  if (replacement !== undefined) return replacement;
  return character.normalize('NFD').replace(MARKS, '').toLowerCase();
}

function classOf(character: string): number {
  const code = character.charCodeAt(0);
  if (code < 128) {
    if (code >= 97 && code <= 122) return LOWER;
    if (code >= 65 && code <= 90) return UPPER;
    if (code >= 48 && code <= 57) return DIGIT;
    return SEPARATOR;
  }
  if (NUMBER.test(character)) return DIGIT;
  if (!LETTER.test(character)) return SEPARATOR;
  return character !== character.toLowerCase() ? UPPER : LOWER;
}

/**
 * Replie un texte une fois pour toutes : la comparaison se fait ensuite caractère à
 * caractère, et chaque position trouvée sait à quelle portion du texte d'origine elle renvoie.
 */
export function foldText(source: string): FoldedText {
  let chars = '';
  const starts: number[] = [];
  const ends: number[] = [];
  const bonus: number[] = [];
  let offset = 0;
  let previous = SEPARATOR;
  let wordSeen = false;

  for (const character of source) {
    const start = offset;
    offset += character.length;
    const folded = foldCharacter(character);
    // Un accent isolé (texte en forme décomposée) ne produit rien et ne coupe pas le mot.
    if (folded.length === 0) continue;

    const kind = classOf(character);
    let value = 0;
    if (kind !== SEPARATOR) {
      if (!wordSeen) value = BONUS_FIRST;
      else if (previous === SEPARATOR) value = BONUS_WORD;
      else if (previous === LOWER && kind === UPPER) value = BONUS_CAMEL;
      else if ((previous === DIGIT) !== (kind === DIGIT)) value = BONUS_CAMEL;
      wordSeen = true;
    }
    for (let index = 0; index < folded.length; index += 1) {
      chars += folded.charAt(index);
      starts.push(start);
      ends.push(offset);
      bonus.push(index === 0 ? value : 0);
    }
    previous = kind;
    if (chars.length >= MAX_TEXT) break;
  }
  return { source, chars, starts, ends, bonus };
}

/**
 * Découpe une requête en termes repliés. Chaque terme devra être trouvé, dans n'importe
 * quel ordre : « term atelier » trouve « Atelier : terminal ».
 */
export function queryTerms(query: string): string[] {
  const terms: string[] = [];
  for (const word of foldText(query).chars.split(/\s+/)) {
    if (word.length === 0) continue;
    const term = word.slice(0, MAX_TERM);
    if (!terms.includes(term)) terms.push(term);
    if (terms.length === MAX_TERMS) break;
  }
  return terms;
}

/** Fusionne des plages qui se touchent ou se chevauchent ; le résultat est trié. */
export function mergeRanges(ranges: readonly Range[]): Range[] {
  const sorted = [...ranges].sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: Range[] = [];
  for (const range of sorted) {
    if (range.end <= range.start) continue;
    const last = merged[merged.length - 1];
    if (last && range.start <= last.end) last.end = Math.max(last.end, range.end);
    else merged.push({ start: range.start, end: range.end });
  }
  return merged;
}

function gapCost(length: number): number {
  return Math.min(GAP_OPEN + (length - 1) * GAP_EXTEND, GAP_MAX);
}

/**
 * Cherche un terme (déjà replié, sans espace) dans un texte et renvoie son meilleur placement.
 *
 * `strict` écarte les correspondances fortuites : chaque groupe de lettres trouvé doit alors
 * commencer un mot ou compter au moins trois lettres qui se suivent. « term » ne trouve plus
 * « in-ter-ro-m-pre », « tva » ne trouve plus « T-hème sui-va-nt », mais « term » trouve
 * toujours « terminal » et « at » « Atelier : terminal ». Deux lettres au milieu d'un mot se
 * rencontrent partout : elles ne suffisent pas à dire qu'on a trouvé.
 */
export function matchTerm(term: string, target: FoldedText, strict = false): FuzzyMatch | null {
  const text = target.chars;
  const columns = text.length;
  const rows = term.length;
  if (rows === 0) return { score: 0, ranges: [] };
  if (rows > columns) return null;

  // Rejet rapide : la plupart des textes ne contiennent même pas les lettres dans l'ordre.
  let found = 0;
  for (let column = 0; column < columns && found < rows; column += 1) {
    if (text.charCodeAt(column) === term.charCodeAt(found)) found += 1;
  }
  if (found < rows) return null;

  const bonus = target.bonus;
  const orphanCost = strict ? Number.POSITIVE_INFINITY : ORPHAN;
  const pairCost = strict ? Number.POSITIVE_INFINITY : 0;
  const size = rows * columns;
  // Meilleur score quand la lettre `row` du terme est placée en `column`…
  // … en troisième lettre (ou plus) d'un groupe de lettres qui se suivent (`run`),
  const run = new Float64Array(size).fill(NONE);
  // … en deuxième lettre d'un groupe, qui a donc commencé en `column - 1` (`pair`),
  const pair = new Float64Array(size).fill(NONE);
  // … ou après un saut, ou en première lettre (`jump`) ; `via` retient d'où venait le saut.
  const jump = new Float64Array(size).fill(NONE);
  const via = new Int32Array(size).fill(-1);
  // Score d'une position quand le groupe de lettres s'arrête là : un groupe trop court au
  // milieu d'un mot y paie sa faiblesse. Recalculé pour chaque rangée, lu par la suivante.
  const closed = new Float64Array(columns).fill(NONE);

  /** Le groupe qui commence en `start` est-il fiable même court ? Oui au début d'un mot. */
  const opensWord = (start: number): boolean => (bonus[start] ?? 0) > 0;
  const closedRun = (index: number): number => run[index] ?? NONE;
  const closedPair = (index: number, column: number): number =>
    (pair[index] ?? NONE) - (opensWord(column - 1) ? 0 : pairCost);
  const closedJump = (index: number, column: number): number =>
    (jump[index] ?? NONE) - (opensWord(column) ? 0 : orphanCost);

  const close = (row: number): void => {
    const base = row * columns;
    for (let column = 0; column < columns; column += 1) {
      const index = base + column;
      closed[column] = Math.max(closedRun(index), closedPair(index, column), closedJump(index, column));
    }
  };

  /** État (groupe long, paire, saut) qui donne son score à `closed` en (`row`, `column`). */
  const closingState = (row: number, column: number): 'run' | 'pair' | 'jump' => {
    const index = row * columns + column;
    const long = closedRun(index);
    const short = closedPair(index, column);
    if (long >= short && long >= closedJump(index, column)) return 'run';
    return short >= closedJump(index, column) ? 'pair' : 'jump';
  };

  const first = term.charCodeAt(0);
  for (let column = 0; column <= columns - rows; column += 1) {
    if (text.charCodeAt(column) !== first) continue;
    jump[column] = SCORE_LETTER + (bonus[column] ?? 0) - Math.min(column, LEADING_MAX) * LEADING;
  }
  close(0);

  for (let row = 1; row < rows; row += 1) {
    const code = term.charCodeAt(row);
    const base = row * columns;
    const above = base - columns;
    // Meilleure position de la lettre précédente parmi celles assez loin pour que le saut
    // coûte son plafond : elle se met à jour d'une colonne à l'autre, sans tout reparcourir.
    let farBest = NONE;
    let farFrom = -1;
    for (let column = row; column <= columns - rows + row; column += 1) {
      const entering = column - GAP_WINDOW - 2;
      if (entering >= row - 1 && (closed[entering] ?? NONE) > farBest) {
        farBest = closed[entering] ?? NONE;
        farFrom = entering;
      }
      if (text.charCodeAt(column) !== code) continue;

      const gain = SCORE_LETTER + Math.max(BONUS_CONSECUTIVE, bonus[column] ?? 0);
      const started = jump[above + column - 1] ?? NONE;
      if (started > NONE) pair[base + column] = started + gain;
      const continued = Math.max(run[above + column - 1] ?? NONE, pair[above + column - 1] ?? NONE);
      if (continued > NONE) run[base + column] = continued + gain;

      let best = farBest - GAP_MAX;
      let from = farFrom;
      for (let previous = Math.max(row - 1, column - GAP_WINDOW - 1); previous <= column - 2; previous += 1) {
        const value = (closed[previous] ?? NONE) - gapCost(column - previous - 1);
        // À égalité, le saut le plus court : les lettres mises en évidence restent groupées.
        if (value >= best) {
          best = value;
          from = previous;
        }
      }
      if (best > NONE) {
        jump[base + column] = best + SCORE_LETTER + (bonus[column] ?? 0);
        via[base + column] = from;
      }
    }
    close(row);
  }

  let end = -1;
  let total = NONE;
  for (let column = rows - 1; column < columns; column += 1) {
    const value = closed[column] ?? NONE;
    // À égalité, la position la plus à gauche.
    if (value > total) {
      total = value;
      end = column;
    }
  }
  if (end === -1) return null;

  // Remontée : de la dernière lettre à la première, en suivant l'état qui a donné le score.
  const positions = new Array<number>(rows).fill(0);
  let column = end;
  let state = closingState(rows - 1, end);
  for (let row = rows - 1; row >= 0; row -= 1) {
    positions[row] = column;
    if (row === 0) break;
    const above = (row - 1) * columns;
    if (state === 'run') {
      column -= 1;
      state = (run[above + column] ?? NONE) >= (pair[above + column] ?? NONE) ? 'run' : 'pair';
    } else if (state === 'pair') {
      column -= 1;
      state = 'jump';
    } else {
      column = via[row * columns + column] ?? -1;
      state = closingState(row - 1, column);
    }
  }

  const ranges: Range[] = [];
  for (const position of positions) {
    const start = target.starts[position] ?? 0;
    const stop = target.ends[position] ?? start;
    const last = ranges[ranges.length - 1];
    if (last && start <= last.end) last.end = Math.max(last.end, stop);
    else ranges.push({ start, end: stop });
  }
  return { score: total - Math.min(columns - rows, LENGTH_MAX) * LENGTH, ranges };
}

/**
 * Cherche une requête entière dans un texte : tous ses termes doivent y figurer. Une
 * requête vide correspond à tout, avec un score nul.
 */
export function fuzzyMatch(query: string, text: string | FoldedText, strict = false): FuzzyMatch | null {
  const target = typeof text === 'string' ? foldText(text) : text;
  let score = 0;
  const ranges: Range[] = [];
  for (const term of queryTerms(query)) {
    const match = matchTerm(term, target, strict);
    if (!match) return null;
    score += match.score;
    ranges.push(...match.ranges);
  }
  return { score, ranges: mergeRanges(ranges) };
}
