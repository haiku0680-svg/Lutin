/**
 * Les tours d'une conversation, pour choisir la portée des modifications.
 *
 * Un tour commence à un message de l'utilisateur et couvre le travail de l'agent jusqu'au
 * message suivant. Le serveur sait donner les modifications d'un tour précis à partir de
 * l'identifiant du message qui l'ouvre.
 */
import type { SessionMessage } from '@/api/types';
import { LOCAL_PREFIX } from '@/state/session-reducer';

export interface Turn {
  /** Identifiant du message de l'utilisateur qui ouvre le tour. */
  id: string;
  /** Première ligne du message, pour reconnaître le tour dans une liste. */
  title: string;
  created: number;
  /** Fichiers que l'agent a touchés pendant ce tour, d'après ses instantanés. */
  files: number;
}

const TITLE_MAX_LENGTH = 72;

function titleOf(text: string): string {
  const firstLine = text.split('\n').find((line) => line.trim().length > 0) ?? '';
  const flat = firstLine.replace(/\s+/g, ' ').trim();
  return flat.length > TITLE_MAX_LENGTH ? `${flat.slice(0, TITLE_MAX_LENGTH - 1).trimEnd()}…` : flat;
}

/**
 * Tours de la conversation, du plus ancien au plus récent, d'après les messages chargés
 * (dans l'ordre chronologique). Les messages pas encore confirmés par le serveur sont
 * ignorés : leur identifiant provisoire ne lui dirait rien.
 */
export function listTurns(messages: readonly SessionMessage[]): Turn[] {
  const turns: Turn[] = [];
  let files = new Set<string>();
  for (const message of messages) {
    if (message.type === 'user') {
      if (message.id.startsWith(LOCAL_PREFIX)) continue;
      files = new Set<string>();
      turns.push({ id: message.id, title: titleOf(message.text), created: message.time.created, files: 0 });
    } else if (message.type === 'assistant') {
      const turn = turns[turns.length - 1];
      if (!turn) continue;
      for (const file of message.snapshot?.files ?? []) files.add(file);
      turn.files = files.size;
    }
  }
  return turns;
}
