import { useCallback, useEffect, useState } from 'react';
import type { SessionID } from '@/api/types';
import { useAppStore } from '@/state/app-store';
import { useSessionStore } from '@/state/session-store';

/** Temps laissé pour confirmer par une seconde pression sur Échap. */
const CONFIRM_MS = 3000;

export interface AgentStop {
  /** Une première pression sur Échap attend sa confirmation. */
  armed: boolean;
  /** La demande d'arrêt est partie et attend la réponse du serveur. */
  stopping: boolean;
  /** Échap dans le champ : arme l'arrêt, puis l'exécute à la seconde pression. */
  pressEscape: () => void;
  /** Toute autre action de l'utilisateur annule la confirmation en attente. */
  disarm: () => void;
  /** Arrêt immédiat (le bouton « Arrêter »). */
  stop: () => void;
}

/**
 * Arrêt de l'agent depuis le compositeur. Par le bouton, il est immédiat. Par Échap, il
 * demande deux pressions rapprochées : cette touche sert aussi à fermer menus et
 * suggestions, et ne doit jamais couper l'agent par accident.
 */
export function useAgentStop(sessionID: SessionID | null, busy: boolean): AgentStop {
  // L'armement vaut pour une conversation : en changer le fait oublier sans autre forme de procès.
  const [armedFor, setArmedFor] = useState<SessionID | null>(null);
  const [stoppingFor, setStoppingFor] = useState<SessionID | null>(null);
  const armed = busy && sessionID !== null && armedFor === sessionID;

  useEffect(() => {
    if (armedFor === null) return undefined;
    const timer = setTimeout(() => setArmedFor(null), CONFIRM_MS);
    return () => clearTimeout(timer);
  }, [armedFor]);

  const disarm = useCallback((): void => setArmedFor(null), []);

  const stop = useCallback((): void => {
    if (sessionID === null) return;
    setArmedFor(null);
    setStoppingFor(sessionID);
    useSessionStore
      .getState()
      .interrupt(sessionID)
      .catch((error: unknown) => useAppStore.getState().reportError('Arrêt de l’agent impossible', error))
      .finally(() => setStoppingFor((current) => (current === sessionID ? null : current)));
  }, [sessionID]);

  const pressEscape = (): void => {
    if (!busy || sessionID === null) return;
    if (armed) stop();
    else setArmedFor(sessionID);
  };

  return { armed, stopping: stoppingFor !== null && stoppingFor === sessionID, pressEscape, disarm, stop };
}
