/**
 * HTML des lignes d'un bloc de patch : coloration syntaxique et surlignage fin.
 *
 * La coloration se fait par côté (ancien fichier, nouveau fichier) et non ligne par ligne :
 * une chaîne ou un commentaire sur plusieurs lignes garde ainsi sa couleur. Avec un patch
 * « fichier entier » elle est exacte ; avec un bloc partiel elle fait au mieux.
 */
import type { PatchHunk } from '@/features/diff/patch';
import { markRanges } from '@/features/diff/mark-html';
import { diffWords, pairChangedLines } from '@/features/diff/word-diff';
import { escapeHtml, highlightLines } from '@/lib/highlight';

/** Classe des portions modifiées au mot près (stylée dans `diff.css`). */
export const WORD_CLASS = 'diff-word';
/** Au-delà, une ligne est coupée à l'affichage : c'est du code minifié ou des données. */
export const MAX_LINE_LENGTH = 2000;
/** Au-delà (par côté d'un bloc), la coloration coûte plus qu'elle n'apporte. */
const MAX_HIGHLIGHT_LENGTH = 200_000;

export interface RenderedLines {
  /** HTML sûr de chaque ligne du bloc (texte échappé, `<span class="hljs-…">`, `<mark>`). */
  html: string[];
  /** Lignes coupées à `MAX_LINE_LENGTH`. */
  clipped: boolean[];
}

function clip(text: string): string {
  if (text.length <= MAX_LINE_LENGTH) return text;
  // On ne coupe pas au milieu d'un caractère codé sur deux unités (émoji, idéogramme rare).
  const code = text.charCodeAt(MAX_LINE_LENGTH - 1);
  return text.slice(0, code >= 0xd800 && code <= 0xdbff ? MAX_LINE_LENGTH - 1 : MAX_LINE_LENGTH);
}

/** Colore un côté du bloc et range chaque ligne obtenue à sa place. */
function highlightSide(
  texts: readonly string[],
  indexes: readonly number[],
  language: string | undefined,
  assign: (index: number, html: string) => void,
): void {
  const side = indexes.map((index) => texts[index] ?? '');
  const length = side.reduce((total, text) => total + text.length + 1, 0);
  const colored = language !== undefined && length <= MAX_HIGHLIGHT_LENGTH ? highlightLines(side.join('\n'), language) : null;
  // Un séparateur de ligne exotique dans le texte décalerait tout : on préfère le texte brut.
  const usable = colored !== null && colored.length === side.length;
  indexes.forEach((index, position) => {
    assign(index, usable ? (colored[position] ?? '') : escapeHtml(side[position] ?? ''));
  });
}

/** Rend les lignes d'un bloc en HTML prêt à injecter. */
export function renderHunkLines(hunk: PatchHunk, language: string | undefined): RenderedLines {
  const texts = hunk.lines.map((line) => clip(line.text));
  const clipped = hunk.lines.map((line, index) => line.text.length !== (texts[index]?.length ?? 0));
  const html = texts.map(() => '');

  const newSide: number[] = [];
  const oldSide: number[] = [];
  let hasRemoved = false;
  hunk.lines.forEach((line, index) => {
    if (line.kind !== 'del') newSide.push(index);
    if (line.kind !== 'add') oldSide.push(index);
    if (line.kind === 'del') hasRemoved = true;
  });
  highlightSide(texts, newSide, language, (index, value) => {
    html[index] = value;
  });
  if (hasRemoved) {
    // Les lignes de contexte ont déjà leur HTML (identique des deux côtés) : seules les
    // lignes supprimées manquent, mais il faut tout l'ancien côté pour les colorer juste.
    highlightSide(texts, oldSide, language, (index, value) => {
      if (hunk.lines[index]?.kind === 'del') html[index] = value;
    });
  }

  let index = 0;
  while (index < hunk.lines.length) {
    if (hunk.lines[index]?.kind !== 'del') {
      index += 1;
      continue;
    }
    const removedStart = index;
    while (hunk.lines[index]?.kind === 'del') index += 1;
    const addedStart = index;
    while (hunk.lines[index]?.kind === 'add') index += 1;
    const removed = texts.slice(removedStart, addedStart);
    const added = texts.slice(addedStart, index);
    for (const [removedOffset, addedOffset] of pairChangedLines(removed, added)) {
      const words = diffWords(removed[removedOffset] ?? '', added[addedOffset] ?? '');
      if (!words) continue;
      const removedIndex = removedStart + removedOffset;
      const addedIndex = addedStart + addedOffset;
      html[removedIndex] = markRanges(html[removedIndex] ?? '', words.removed, WORD_CLASS);
      html[addedIndex] = markRanges(html[addedIndex] ?? '', words.added, WORD_CLASS);
    }
  }
  return { html, clipped };
}
