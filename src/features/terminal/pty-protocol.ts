/**
 * Protocole des terminaux d'OpenCode, côté lecture : décodage des trames du WebSocket,
 * suivi du curseur de reprise et lecture de l'état d'un terminal dans la liste du serveur.
 * Aucun accès au réseau ici, pour que tout soit testable.
 *
 * Constaté sur le serveur (v2.4) :
 *   - une trame texte est de la sortie brute du terminal ;
 *   - une trame binaire commençant par l'octet 0x00 porte un message de contrôle JSON,
 *     `{"cursor": n}`, envoyé une fois par connexion, après le rejeu de l'historique ;
 *   - le curseur compte des unités UTF-16 (la longueur JavaScript du texte), pas des octets ;
 *   - se reconnecter avec `cursor=n` rejoue exactement ce qui a été produit depuis `n`.
 */
import type { PtyInfo } from '@/api/types';

export type PtyFrame =
  | { kind: 'output'; text: string }
  | { kind: 'cursor'; cursor: number }
  | { kind: 'ignored' };

const CONTROL_MARKER = 0x00;

function toBytes(data: unknown): Uint8Array | null {
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  return null;
}

/** Interprète une trame reçue du WebSocket d'un terminal. Tout ce qui est inconnu est ignoré. */
export function decodeFrame(data: unknown): PtyFrame {
  if (typeof data === 'string') return { kind: 'output', text: data };
  const bytes = toBytes(data);
  if (!bytes || bytes[0] !== CONTROL_MARKER) return { kind: 'ignored' };

  let payload: unknown;
  try {
    payload = JSON.parse(new TextDecoder().decode(bytes.subarray(1)));
  } catch {
    // Message de contrôle illisible : le curseur compté localement reste valable.
    return { kind: 'ignored' };
  }
  if (!payload || typeof payload !== 'object') return { kind: 'ignored' };
  const cursor = (payload as Record<string, unknown>).cursor;
  if (typeof cursor !== 'number' || !Number.isSafeInteger(cursor) || cursor < 0) return { kind: 'ignored' };
  return { kind: 'cursor', cursor };
}

/**
 * Position de reprise après une trame. La sortie avance le curseur de sa longueur ; un
 * message de contrôle fait autorité (le serveur a pu ne rejouer qu'une partie de l'historique).
 */
export function advanceCursor(cursor: number, frame: PtyFrame): number {
  if (frame.kind === 'output') return cursor + frame.text.length;
  if (frame.kind === 'cursor') return frame.cursor;
  return cursor;
}

/** Ce qu'est devenu un terminal, d'après la liste que renvoie le serveur. */
export type PtyFate =
  | { state: 'running' }
  | { state: 'exited'; exitCode: number | null }
  | { state: 'missing' };

export function ptyFate(list: readonly PtyInfo[], id: string): PtyFate {
  const info = list.find((candidate) => candidate.id === id);
  if (!info) return { state: 'missing' };
  if (info.status !== 'exited') return { state: 'running' };
  return { state: 'exited', exitCode: typeof info.exitCode === 'number' ? info.exitCode : null };
}
