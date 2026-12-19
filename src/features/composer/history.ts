/**
 * Rappel des messages déjà envoyés dans la conversation, comme l'historique d'un terminal :
 * flèche haut sur un champ vide pour remonter, flèche bas pour redescendre.
 */
import type { InboxUserItem, SessionMessage } from '@/api/types';
import { isOnFirstLine, isOnLastLine, type TextRange } from '@/features/composer/text-edit';

/**
 * Ce que l'utilisateur a envoyé dans la conversation, du plus ancien au plus récent, tel
 * qu'il l'a tapé : messages, commandes shell (`!…`) et messages encore en file.
 */
export function sentHistory(messages: readonly SessionMessage[], pending: readonly InboxUserItem[]): string[] {
  const history: string[] = [];
  const push = (text: string): void => {
    // Deux envois identiques à la suite ne valent qu'un cran d'historique.
    if (text.trim().length > 0 && history[history.length - 1] !== text) history.push(text);
  };
  for (const message of messages) {
    if (message.type === 'user') push(message.text);
    else if (message.type === 'shell') push(`!${message.command}`);
  }
  for (const item of pending) push(item.payload.text);
  return history;
}

/** Où l'on en est dans l'historique : l'entrée rappelée et son texte. */
export interface Recall {
  index: number;
  text: string;
}

/**
 * Position réelle de l'entrée rappelée. L'historique bouge pendant qu'on le parcourt (un
 * message arrive, des messages plus anciens sont chargés) : on se repère au texte, et à
 * défaut on repart de la fin.
 */
function locate(history: readonly string[], recall: Recall): number {
  if (history[recall.index] === recall.text) return recall.index;
  const found = history.lastIndexOf(recall.text);
  return found === -1 ? history.length : found;
}

/** Entrée précédente (plus ancienne). `recall` inchangé quand il n'y a rien avant. */
export function recallOlder(history: readonly string[], recall: Recall | null): Recall | null {
  const from = recall ? locate(history, recall) : history.length;
  const text = history[from - 1];
  return text === undefined ? recall : { index: from - 1, text };
}

/** Entrée suivante (plus récente), ou `null` une fois revenu au champ vide. */
export function recallNewer(history: readonly string[], recall: Recall): Recall | null {
  const index = locate(history, recall) + 1;
  const text = history[index];
  return text === undefined ? null : { index, text };
}

/**
 * Une flèche verticale doit-elle parcourir l'historique plutôt que déplacer le curseur ?
 * Seulement sur un champ vide, ou sur un texte rappelé resté intact quand le curseur est
 * au bord : dès que l'utilisateur retouche le texte, les flèches redeviennent des flèches.
 */
export function recallDirection(
  key: 'ArrowUp' | 'ArrowDown',
  text: string,
  selection: TextRange,
  recall: Recall | null,
): 'older' | 'newer' | null {
  if (selection.start !== selection.end) return null;
  const browsing = recall !== null && recall.text === text;
  if (key === 'ArrowUp') {
    if (text.length === 0) return 'older';
    return browsing && isOnFirstLine(text, selection.start) ? 'older' : null;
  }
  return browsing && isOnLastLine(text, selection.start) ? 'newer' : null;
}
