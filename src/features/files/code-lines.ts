/**
 * Géométrie de l'aperçu de code : préparation du texte, découpage en blocs de lignes et
 * position d'une ligne. Les lignes ont une hauteur fixe, ce qui permet d'aller à une ligne
 * par simple calcul, sans mesurer le rendu. Logique pure.
 */

/** Hauteur d'une ligne de code, en pixels. La feuille de style reprend cette valeur. */
export const LINE_HEIGHT = 20;
/** Marge au-dessus de la première ligne et sous la dernière, en pixels. */
export const CODE_PADDING = 8;
/** Lignes par bloc : le navigateur ne met en page que les blocs proches de l'écran. */
export const CHUNK_LINES = 200;
/** Au-delà, une ligne est si longue (code minifié) que la colorer figerait l'aperçu. */
export const MAX_HIGHLIGHT_COLUMNS = 5000;
/** Largeur minimale de la marge des numéros, en chiffres : elle ne saute pas d'un petit fichier à l'autre. */
const MIN_GUTTER_DIGITS = 3;

export interface PreparedText {
  /** Texte à afficher : fins de ligne unifiées, sans ligne finale incomplète. */
  text: string;
  lineCount: number;
  /** Longueur de la plus longue ligne, en colonnes (une tabulation en vaut deux). */
  columns: number;
}

/**
 * Prépare le contenu d'un fichier pour l'affichage. `truncated` : seul le début a été lu,
 * et la coupure tombe en général au milieu d'une ligne (voire d'un caractère).
 */
export function prepareText(raw: string, truncated: boolean): PreparedText {
  let text = raw.replace(/\r\n?/g, '\n');
  if (truncated) {
    const lastBreak = text.lastIndexOf('\n');
    // On ne garde que les lignes entières ; s'il n'y en a qu'une, au moins sans le caractère coupé.
    text = lastBreak === -1 ? text.replace(/�+$/, '') : text.slice(0, lastBreak);
  } else if (text.endsWith('\n')) {
    // Le saut final termine la dernière ligne, il n'en ouvre pas une nouvelle.
    text = text.slice(0, -1);
  }
  if (text.length === 0) return { text, lineCount: 0, columns: 0 };

  let lineCount = 1;
  let columns = 0;
  let current = 0;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code === 10) {
      lineCount += 1;
      if (current > columns) columns = current;
      current = 0;
    } else {
      current += code === 9 ? 2 : 1;
    }
  }
  return { text, lineCount, columns: Math.max(columns, current) };
}

export interface CodeChunk {
  /** Rang (à partir de 0) de la première ligne du bloc. */
  start: number;
  count: number;
  html: string;
}

/** Regroupe des lignes HTML autonomes (voir `highlightLines`) en blocs de `size` lignes. */
export function chunkLines(lines: readonly string[], size = CHUNK_LINES): CodeChunk[] {
  const chunks: CodeChunk[] = [];
  for (let start = 0; start < lines.length; start += size) {
    const slice = lines.slice(start, start + size);
    // Chaque ligne se termine par un saut : une ligne vide en fin de bloc garde ainsi sa hauteur.
    chunks.push({ start, count: slice.length, html: slice.map((line) => `${line}\n`).join('') });
  }
  return chunks;
}

/** Numéros de ligne, un par ligne, pour la marge. */
export function lineNumbers(count: number): string {
  let text = '';
  for (let line = 1; line <= count; line += 1) text += `${line}\n`;
  return text;
}

/** Largeur de la marge des numéros, en chiffres. */
export function gutterDigits(lineCount: number): number {
  return Math.max(MIN_GUTTER_DIGITS, String(Math.max(1, lineCount)).length);
}

/** Ramène un numéro de ligne demandé dans le fichier réel. */
export function clampLine(line: number, lineCount: number): number {
  if (!Number.isFinite(line)) return 1;
  return Math.min(Math.max(1, Math.floor(line)), Math.max(1, lineCount));
}

/** Distance entre le haut de la feuille de code et le haut de la ligne `line` (à partir de 1). */
export function lineTop(line: number): number {
  return CODE_PADDING + (line - 1) * LINE_HEIGHT;
}

/**
 * Défilement qui amène `line` au tiers supérieur d'une zone haute de `viewportHeight` :
 * assez haut pour lire la suite, assez bas pour voir ce qui précède.
 */
export function scrollTopForLine(line: number, viewportHeight: number): number {
  return Math.max(0, Math.round(lineTop(line) - viewportHeight / 3));
}
