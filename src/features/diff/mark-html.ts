/**
 * Pose le surlignage fin sur une ligne déjà colorée : les portions modifiées sont données
 * en positions dans le texte, alors que la ligne est du HTML (texte échappé et
 * `<span class="hljs-…">`). Il faut donc compter les caractères tels qu'ils seront lus.
 */
import type { TextRange } from '@/features/diff/word-diff';

/** Une entité (`&quot;`, `&#x27;`…), cherchée à une position précise. */
const ENTITY = /&(?:#x?[0-9a-f]+|[a-z][a-z0-9]*);/iy;

/**
 * Entoure de `<mark class="…">` les portions `ranges` (triées, disjointes) du texte porté
 * par `html`. Une marque ne chevauche jamais une balise : elle est refermée avant et
 * rouverte après, pour que le HTML reste bien formé.
 */
export function markRanges(html: string, ranges: readonly TextRange[], className: string): string {
  if (ranges.length === 0) return html;
  const open = `<mark class="${className}">`;
  const close = '</mark>';
  let output = '';
  let position = 0;
  let rangeIndex = 0;
  let marked = false;
  let index = 0;
  while (index < html.length) {
    if (html[index] === '<') {
      const end = html.indexOf('>', index);
      const stop = end === -1 ? html.length : end + 1;
      if (marked) {
        output += close;
        marked = false;
      }
      output += html.slice(index, stop);
      index = stop;
      continue;
    }
    let unit = html[index] ?? '';
    if (unit === '&') {
      // Une entité compte pour le seul caractère qu'elle représente.
      ENTITY.lastIndex = index;
      unit = ENTITY.exec(html)?.[0] ?? unit;
    }
    while (rangeIndex < ranges.length && position >= (ranges[rangeIndex]?.end ?? 0)) rangeIndex += 1;
    const range = ranges[rangeIndex];
    const inside = range !== undefined && position >= range.start;
    if (inside && !marked) output += open;
    else if (!inside && marked) output += close;
    marked = inside;
    output += unit;
    position += 1;
    index += unit.length;
  }
  return marked ? output + close : output;
}
