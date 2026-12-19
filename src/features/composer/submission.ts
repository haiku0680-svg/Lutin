/**
 * Ce que le texte du compositeur veut dire au moment de l'envoi : un message pour l'agent,
 * une commande nommée (`/review …`) ou une commande shell (`!git status`).
 *
 * Le premier caractère décide, sans tolérance pour les espaces : commencer par une espace
 * est le moyen d'envoyer tel quel un message qui débute par « / » ou « ! ».
 */
import type { CommandInfo } from '@/api/types';

export type Submission =
  | { kind: 'empty' }
  | { kind: 'prompt'; text: string }
  | { kind: 'command'; name: string; text: string }
  | { kind: 'shell'; command: string };

/** Mode du champ pendant la saisie, pour l'afficher avant même l'envoi. */
export type InputMode = { kind: 'prompt' } | { kind: 'shell' } | { kind: 'command'; name: string };

type KnownCommands = readonly Pick<CommandInfo, 'name'>[];

const COMMAND = /^\/(\S+)(?:\s+([\s\S]*))?$/;

function knownCommand(text: string, commands: KnownCommands): { name: string; rest: string } | null {
  if (!text.startsWith('/')) return null;
  const match = COMMAND.exec(text.trimEnd());
  const name = match?.[1];
  if (name === undefined || !commands.some((command) => command.name === name)) return null;
  return { name, rest: (match?.[2] ?? '').trim() };
}

export function inputMode(text: string, commands: KnownCommands): InputMode {
  if (text.startsWith('!')) return { kind: 'shell' };
  const command = knownCommand(text, commands);
  return command ? { kind: 'command', name: command.name } : { kind: 'prompt' };
}

/**
 * Interprète le texte à envoyer. Un « / » suivi d'un nom inconnu reste un message ordinaire :
 * un chemin (`/usr/bin`) ou une faute de frappe ne doivent pas être refusés.
 */
export function parseSubmission(text: string, commands: KnownCommands): Submission {
  if (text.startsWith('!')) {
    const command = text.slice(1).trim();
    return command.length > 0 ? { kind: 'shell', command } : { kind: 'empty' };
  }
  const trimmed = text.trim();
  if (trimmed.length === 0) return { kind: 'empty' };
  const command = knownCommand(text, commands);
  if (command) return { kind: 'command', name: command.name, text: command.rest };
  return { kind: 'prompt', text: trimmed };
}
