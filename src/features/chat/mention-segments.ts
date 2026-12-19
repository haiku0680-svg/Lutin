/**
 * Découpe le texte d'un message selon ses mentions (`@fichier`, `@agent`), pour les mettre
 * en valeur à l'affichage sans toucher au texte.
 */
import type { PromptMention } from '@/api/types';

export interface TextSegment {
  text: string;
  mention: boolean;
}

function isUsable(text: string, mention: PromptMention | undefined): mention is PromptMention {
  if (!mention || !Number.isInteger(mention.start) || !Number.isInteger(mention.end)) return false;
  if (mention.start < 0 || mention.end <= mention.start || mention.end > text.length) return false;
  // Une position qui ne retombe pas sur le texte annoncé est fausse (message modifié, autre
  // façon de compter les caractères) : mieux vaut ne rien surligner que surligner à côté.
  return typeof mention.text !== 'string' || text.slice(mention.start, mention.end) === mention.text;
}

/**
 * Segments de `text`, dans l'ordre, marqués « mention » ou non. Les positions invalides ou
 * qui se chevauchent sont ignorées ; les segments mis bout à bout redonnent toujours `text`.
 */
export function splitMentions(text: string, mentions: readonly (PromptMention | undefined)[]): TextSegment[] {
  const usable = mentions
    .filter((mention): mention is PromptMention => isUsable(text, mention))
    .sort((a, b) => a.start - b.start);
  const segments: TextSegment[] = [];
  let cursor = 0;
  for (const mention of usable) {
    if (mention.start < cursor) continue;
    if (mention.start > cursor) segments.push({ text: text.slice(cursor, mention.start), mention: false });
    segments.push({ text: text.slice(mention.start, mention.end), mention: true });
    cursor = mention.end;
  }
  if (cursor < text.length || segments.length === 0) segments.push({ text: text.slice(cursor), mention: false });
  return segments;
}
