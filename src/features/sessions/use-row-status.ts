/**
 * État en direct d'une ligne. Chaque ligne s'abonne pour elle-même : un agent qui change
 * d'activité ne redessine que sa ligne, pas la liste.
 */
import { useMemo } from 'react';
import type { SessionID } from '@/api/types';
import type { WaitingKind } from '@/features/sessions/session-labels';
import { useSessionStore } from '@/state/session-store';

type Pending = Readonly<Record<SessionID, readonly unknown[]>>;

const hasPending = (lists: Pending, id: SessionID): boolean => (lists[id]?.length ?? 0) > 0;

/** Ce que la conversation attend de l'utilisateur ; une demande d'accord passe avant une question. */
export function useWaitingKind(id: SessionID): WaitingKind | null {
  return useSessionStore((state) => {
    if (hasPending(state.permissions, id)) return 'permission';
    if (hasPending(state.forms, id)) return 'form';
    return null;
  });
}

/** Vrai si l'une des sous-conversations masquées (identifiants séparés par des virgules) attend l'utilisateur. */
export function useHiddenWaiting(hidden: string): boolean {
  const ids = useMemo(() => (hidden ? hidden.split(',') : []), [hidden]);
  return useSessionStore((state) => ids.some((id) => hasPending(state.permissions, id) || hasPending(state.forms, id)));
}

/**
 * Vrai si l'une des sous-conversations masquées est non lue : une copie repliée sous sa
 * source ne doit pas faire disparaître ce que l'agent y a terminé.
 */
export function useHiddenUnread(hidden: string): boolean {
  const ids = useMemo(() => (hidden ? hidden.split(',') : []), [hidden]);
  return useSessionStore((state) => ids.some((id) => state.unread[id] === true));
}

/** Vrai si l'agent a terminé dans cette conversation pendant qu'on regardait ailleurs. */
export function useIsUnread(id: SessionID): boolean {
  return useSessionStore((state) => state.unread[id] === true);
}
