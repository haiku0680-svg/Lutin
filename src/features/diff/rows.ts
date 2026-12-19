/**
 * Modèle d'affichage d'un patch : la suite des rangées à dessiner.
 *
 * Le serveur envoie par défaut des patchs « fichier entier » (toutes les lignes inchangées
 * y figurent). On replie donc ici les longues plages inchangées, en gardant quelques
 * lignes de contexte autour de chaque modification ; l'utilisateur les déplie à la demande,
 * sans nouvel appel au serveur.
 */
import type { PatchHunk, PatchLine } from '@/features/diff/patch';

/** Lignes inchangées gardées de part et d'autre d'une modification. */
export const CONTEXT_LINES = 3;
/** En deçà, la rangée de repli prendrait presque autant de place que ce qu'elle cache. */
export const MIN_FOLD = 4;
/** Lignes révélées à chaque dépliage, de chaque côté ouvert du repli. */
export const REVEAL_STEP = 20;

/** Lignes déjà dépliées d'un repli : `top` depuis son début, `bottom` depuis sa fin. */
export interface Revealed {
  top: number;
  bottom: number;
}

/** Dépliages de l'utilisateur, par identifiant de repli. */
export type Reveal = Readonly<Record<string, Revealed>>;

export interface LineRow {
  type: 'line';
  key: string;
  /** Position de la ligne dans le patch : bloc, puis ligne dans le bloc. */
  hunk: number;
  index: number;
  line: PatchLine;
}

export interface GapRow {
  type: 'gap';
  key: string;
  /** Identifiant à passer à `expandGap` ; `null` si les lignes ne sont pas dans le patch. */
  id: string | null;
  /** Nombre de lignes inchangées masquées. */
  count: number;
  /** Déclaration englobante (fonction, classe…) du code qui suit, si on la connaît. */
  section: string;
  /** Place du repli : en tête de fichier, entre deux modifications, ou en fin de fichier. */
  edge: 'start' | 'middle' | 'end';
}

export type DiffRow = LineRow | GapRow;

const SECTION_MAX_LENGTH = 120;
// Même repère que git : une ligne non indentée qui commence comme un identifiant.
const SECTION_START = /^[\p{L}_$]/u;
// Une instruction complète (import, constante, prototype) n'englobe rien.
const STATEMENT_END = /[;,]\s*$/;
const IMPORT_START = /^(import|from|use|using|package|include|require)\b/;

/** La ligne ouvre-t-elle une portée (fonction, classe, section) digne de servir de repère ? */
export function isSectionLine(text: string): boolean {
  return SECTION_START.test(text) && !STATEMENT_END.test(text) && !IMPORT_START.test(text);
}

const firstNewLine = (hunk: PatchHunk): number => (hunk.newLines === 0 ? hunk.newStart + 1 : hunk.newStart);
const lastNewLine = (hunk: PatchHunk): number => (hunk.newLines === 0 ? hunk.newStart : hunk.newStart + hunk.newLines - 1);

function lineRow(hunk: number, index: number, line: PatchLine): LineRow {
  return { type: 'line', key: `${hunk}:${index}`, hunk, index, line };
}

/**
 * Construit les rangées d'un patch.
 *
 * @param sections Chercher la déclaration englobante dans les lignes repliées (à réserver
 *   au code : dans un texte, n'importe quelle phrase passerait pour un titre).
 */
export function buildRows(hunks: readonly PatchHunk[], reveal: Reveal, sections: boolean): DiffRow[] {
  const rows: DiffRow[] = [];
  hunks.forEach((hunk, hunkIndex) => {
    const previous = hunks[hunkIndex - 1];
    const missing = firstNewLine(hunk) - (previous ? lastNewLine(previous) : 0) - 1;
    if (missing > 0) {
      rows.push({
        type: 'gap',
        key: `between:${hunkIndex}`,
        id: null,
        count: missing,
        section: hunk.section,
        edge: previous ? 'middle' : 'start',
      });
    }

    const { lines } = hunk;
    const opensFile = hunkIndex === 0 && missing <= 0;
    const closesPatch = hunkIndex === hunks.length - 1;
    let section = '';
    let scanned = 0;
    /** Dernière déclaration englobante parmi les lignes du nouveau fichier avant `limit`. */
    const sectionBefore = (limit: number): string => {
      for (; scanned < limit; scanned += 1) {
        const line = lines[scanned];
        if (line && line.kind !== 'del' && isSectionLine(line.text)) section = line.text;
      }
      return section.trimEnd().slice(0, SECTION_MAX_LENGTH);
    };

    let index = 0;
    while (index < lines.length) {
      const line = lines[index];
      if (!line) break;
      if (line.kind !== 'context') {
        rows.push(lineRow(hunkIndex, index, line));
        index += 1;
        continue;
      }
      let end = index;
      while (lines[end]?.kind === 'context') end += 1;
      const leading = index === 0;
      const trailing = end === lines.length;
      // Le contexte que le serveur a choisi d'envoyer au bord d'un bloc partiel reste tel
      // quel : on ne replie que ce qui touche vraiment le début ou la fin du fichier.
      const foldable = leading !== trailing ? (leading ? opensFile : closesPatch) : !leading;
      const id = `${hunkIndex}:${index}`;
      const top = (leading ? 0 : CONTEXT_LINES) + (reveal[id]?.top ?? 0);
      const bottom = (trailing ? 0 : CONTEXT_LINES) + (reveal[id]?.bottom ?? 0);
      const hidden = end - index - top - bottom;
      if (!foldable || hidden < MIN_FOLD) {
        for (let cursor = index; cursor < end; cursor += 1) {
          const context = lines[cursor];
          if (context) rows.push(lineRow(hunkIndex, cursor, context));
        }
      } else {
        for (let cursor = index; cursor < index + top; cursor += 1) {
          const context = lines[cursor];
          if (context) rows.push(lineRow(hunkIndex, cursor, context));
        }
        rows.push({
          type: 'gap',
          key: `fold:${id}`,
          id,
          count: hidden,
          section: sections && !trailing ? sectionBefore(end - bottom) : '',
          edge: leading ? 'start' : trailing ? 'end' : 'middle',
        });
        for (let cursor = end - bottom; cursor < end; cursor += 1) {
          const context = lines[cursor];
          if (context) rows.push(lineRow(hunkIndex, cursor, context));
        }
      }
      index = end;
    }
  });
  return rows;
}

/**
 * Déplie un repli d'un cran : `REVEAL_STEP` lignes de chaque côté qui touche du code
 * visible, ou tout le repli s'il n'en resterait presque rien.
 */
export function expandGap(reveal: Reveal, row: GapRow): Reveal {
  if (row.id === null) return reveal;
  const current = reveal[row.id] ?? { top: 0, bottom: 0 };
  const sides = row.edge === 'middle' ? 2 : 1;
  const step = row.count <= REVEAL_STEP * sides + MIN_FOLD ? row.count : REVEAL_STEP;
  return {
    ...reveal,
    [row.id]: {
      // En tête de fichier, le code visible est sous le repli : on déplie depuis le bas.
      top: current.top + (row.edge === 'start' ? 0 : step),
      bottom: current.bottom + (row.edge === 'end' ? 0 : step),
    },
  };
}
