/**
 * Échec d'une réponse à une demande de l'agent (permission ou question) : l'erreur est
 * notifiée, et si le serveur ne connaît plus la demande, la liste est resynchronisée pour
 * que la carte devenue sans objet quitte l'écran.
 */
import type { SessionID } from '@/api/types';
import { isStaleRequest } from '@/features/composer/stale-request';
import { useAppStore } from '@/state/app-store';
import { useSessionStore } from '@/state/session-store';

export function reportReplyFailure(sessionID: SessionID, title: string, error: unknown): void {
  useAppStore.getState().reportError(title, error);
  if (!isStaleRequest(error)) return;
  useSessionStore
    .getState()
    .loadThread(sessionID)
    .catch((reason: unknown) => console.warn('[compositeur] resynchronisation des demandes impossible :', reason));
}
