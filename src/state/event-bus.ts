/**
 * Diffusion des événements bruts du serveur aux fonctionnalités qui veulent réagir
 * directement (rafraîchir un diff à la fin d'une étape, un arbre de fichiers quand le
 * disque change…) sans passer par un store.
 */
import { useEffect, useRef } from 'react';
import type { EventOf, ServerEvent, ServerEventType } from '@/api/types';

type Listener = (event: ServerEvent) => void;

const listeners = new Set<Listener>();

/** Appelé par la séquence de démarrage pour chaque événement reçu. */
export function emitServerEvent(event: ServerEvent): void {
  for (const listener of listeners) {
    try {
      listener(event);
    } catch (error) {
      // Un abonné défaillant ne doit pas priver les autres de l'événement.
      console.error('[événements] abonné en erreur :', error);
    }
  }
}

/** S'abonne à un ou plusieurs types d'événements. Renvoie le désabonnement. */
export function onServerEvent<T extends ServerEventType>(
  types: readonly T[],
  handler: (event: EventOf<T>) => void,
): () => void {
  const wanted = new Set<string>(types);
  const listener: Listener = (event) => {
    if (wanted.has(event.type)) handler(event as EventOf<T>);
  };
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Variante React : abonne le composant pour la durée de son montage. `types` doit être
 * une constante stable (déclarée hors du composant) ; `handler` peut changer librement.
 */
export function useServerEvent<T extends ServerEventType>(
  types: readonly T[],
  handler: (event: EventOf<T>) => void,
): void {
  const latest = useRef(handler);
  useEffect(() => {
    latest.current = handler;
  });
  useEffect(() => onServerEvent(types, (event) => latest.current(event)), [types]);
}
