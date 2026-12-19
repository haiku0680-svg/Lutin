/**
 * Ce que la lecture automatique lit à la fin d'un tour, et pour quelles conversations.
 * Logique pure, testée sans navigateur.
 */
import type { SessionID, SessionInfo, SessionMessage } from '@/api/types';

export interface TurnAnswer {
  /**
   * Repère du tour lu : l'identifiant du message de fin de tour quand il est connu (c'est
   * aussi celui du bouton « Lire à voix haute » de ce tour), sinon celui de la dernière étape.
   */
  key: string;
  text: string;
  /** Le message de fin de tour est arrivé : le texte est définitif. */
  ended: boolean;
}

/** Profondeur maximale de sous-conversations parcourue : une garde contre un cycle. */
const MAX_DEPTH = 32;

/**
 * Texte final du dernier tour : celui de la dernière étape du modèle qui a écrit quelque
 * chose. Les messages intermédiaires (« Je regarde le fichier… ») ne sont pas lus : c'est
 * la conclusion que l'on veut entendre, pas le récit du travail. `null` sans réponse.
 */
export function finalAnswer(messages: readonly SessionMessage[]): TurnAnswer | null {
  let end: string | null = null;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (!message) continue;
    // Le tour commence au dernier message de l'utilisateur : rien avant ne le concerne.
    if (message.type === 'user') return null;
    if (message.type === 'idle') {
      // Fin d'un tour plus ancien déjà rencontrée : celui-ci n'a pas écrit de réponse.
      if (end !== null) return null;
      end = message.id;
      continue;
    }
    if (message.type !== 'assistant') continue;
    const text = message.content
      .filter((part) => part.type === 'text')
      .map((part) => part.text.trim())
      .filter((part) => part !== '')
      .join('\n\n');
    if (text !== '') return { key: end ?? message.id, text, ended: end !== null };
  }
  return null;
}

/**
 * La lecture automatique concerne-t-elle `sessionID` ? Oui pour la conversation ouverte ;
 * pour ses sous-conversations (à n'importe quelle profondeur) seulement si on le demande.
 */
export function concernsOpenConversation(
  sessionID: SessionID,
  activeID: SessionID | null,
  sessions: Readonly<Record<SessionID, SessionInfo>>,
  includeSubConversations: boolean,
): boolean {
  if (activeID === null) return false;
  if (sessionID === activeID) return true;
  if (!includeSubConversations) return false;
  let current = sessions[sessionID];
  for (let depth = 0; current?.parentID && depth < MAX_DEPTH; depth += 1) {
    if (current.parentID === activeID) return true;
    current = sessions[current.parentID];
  }
  return false;
}
