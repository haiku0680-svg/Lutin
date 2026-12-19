/**
 * Reconnaître, dans l'échec d'une réponse à une demande de l'agent, le cas où le serveur
 * ne l'attend plus. Fichier sans magasin ni DOM, pour être testé seul.
 */
import { ApiError } from '@/api/client';

/** Statuts HTTP d'une demande déjà traitée, expirée ou disparue avec son tour. */
const STALE_STATUSES: readonly number[] = [404, 409, 410];

/** Le serveur dit-il que la demande n'attend plus de réponse ? */
export function isStaleRequest(error: unknown): boolean {
  return error instanceof ApiError && STALE_STATUSES.includes(error.status);
}
