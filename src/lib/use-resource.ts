import { useCallback, useEffect, useRef, useState } from 'react';
import { errorMessage, isAbort } from '@/api/client';

export interface Resource<T> {
  /** `idle` : rien à charger (clé nulle). */
  status: 'idle' | 'loading' | 'ready' | 'error';
  /** Dernière valeur connue pour la clé courante ; conservée pendant un rechargement. */
  data: T | undefined;
  error: string | undefined;
  /** Vrai pendant un rechargement alors qu'une valeur est déjà affichée. */
  refreshing: boolean;
  reload: () => void;
}

interface Slot<T> {
  key: string | null;
  loading: boolean;
  loaded: boolean;
  data: T | undefined;
  error: string | undefined;
}

/**
 * Charge une donnée asynchrone identifiée par `key` et donne les trois états que toute
 * vue doit traiter : chargement, erreur, prêt.
 *
 * - `key` résume tout ce dont dépend le chargement (ex. `diff|${sessionID}|${mode}`) ;
 *   quand elle change, la requête en cours est annulée et la valeur précédente oubliée.
 * - `key === null` : rien n'est chargé.
 * - `load` reçoit un `AbortSignal` à transmettre à l'API ; il peut changer d'un rendu à
 *   l'autre sans relancer le chargement (seule la clé compte).
 */
export function useResource<T>(key: string | null, load: (signal: AbortSignal) => Promise<T>): Resource<T> {
  const [slot, setSlot] = useState<Slot<T>>({ key: null, loading: false, loaded: false, data: undefined, error: undefined });
  const [nonce, setNonce] = useState(0);
  const latest = useRef(load);
  useEffect(() => {
    latest.current = load;
  });

  useEffect(() => {
    if (key === null) return undefined;
    const controller = new AbortController();
    setSlot((previous) =>
      previous.key === key
        ? { ...previous, loading: true }
        : { key, loading: true, loaded: false, data: undefined, error: undefined },
    );
    latest.current(controller.signal).then(
      (data) => {
        if (controller.signal.aborted) return;
        setSlot({ key, loading: false, loaded: true, data, error: undefined });
      },
      (error: unknown) => {
        if (controller.signal.aborted || isAbort(error)) return;
        setSlot((previous) => ({
          key,
          loading: false,
          loaded: previous.key === key && previous.loaded,
          data: previous.key === key ? previous.data : undefined,
          error: errorMessage(error),
        }));
      },
    );
    return () => controller.abort();
  }, [key, nonce]);

  const reload = useCallback(() => setNonce((value) => value + 1), []);

  if (key === null) return { status: 'idle', data: undefined, error: undefined, refreshing: false, reload };
  // Le rendu qui suit un changement de clé voit encore l'ancienne tranche : on l'ignore.
  if (slot.key !== key) return { status: 'loading', data: undefined, error: undefined, refreshing: false, reload };
  if (slot.error !== undefined && !slot.loading) {
    return { status: 'error', data: slot.data, error: slot.error, refreshing: false, reload };
  }
  if (!slot.loaded) return { status: 'loading', data: undefined, error: undefined, refreshing: false, reload };
  return { status: 'ready', data: slot.data, error: undefined, refreshing: slot.loading, reload };
}
