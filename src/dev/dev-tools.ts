/**
 * Outils de développement, chargés uniquement par `npm run dev` (jamais dans l'app publiée).
 *
 * `window.__lutin` permet de rejouer des événements du serveur depuis la console du
 * navigateur, pour voir l'interface réagir (agent qui réfléchit, outil en cours, demande de
 * permission…) sans envoyer de message à un vrai modèle. L'état ainsi simulé est volatil :
 * la prochaine resynchronisation avec le serveur l'efface.
 */
import type { ServerEvent } from '@/api/types';
import { useAppStore } from '@/state/app-store';
import { emitServerEvent } from '@/state/event-bus';
import { useSessionStore } from '@/state/session-store';

export interface LutinDevTools {
  app: typeof useAppStore;
  sessions: typeof useSessionStore;
  /** Injecte des événements comme s'ils arrivaient par le flux du serveur. */
  emit: (...events: ServerEvent[]) => void;
}

declare global {
  interface Window {
    __lutin?: LutinDevTools;
  }
}

export function installDevTools(): void {
  window.__lutin = {
    app: useAppStore,
    sessions: useSessionStore,
    emit: (...events) => {
      for (const event of events) {
        useSessionStore.getState().handleEvent(event);
        emitServerEvent(event);
      }
    },
  };
}
