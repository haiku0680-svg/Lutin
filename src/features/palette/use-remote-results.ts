/**
 * Résultats d'une recherche confiée au serveur pendant la frappe (conversations, fichiers).
 *
 * La liste ne doit jamais sauter : tant que la réponse à la saisie en cours n'est pas arrivée,
 * la précédente reste disponible (`fresh` dit laquelle des deux on tient), et une requête déjà
 * faite depuis l'ouverture de la palette est resservie sans attendre.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { errorMessage, isAbort } from '@/api/client';

export interface RemoteResults<T> {
  /** Dernière réponse reçue ; `undefined` tant qu'aucune n'est arrivée, ou sans requête. */
  data: T | undefined;
  /** Vrai quand `data` répond à la requête en cours, faux si elle date d'une frappe précédente. */
  fresh: boolean;
  /** Une réponse à la requête en cours est attendue. */
  pending: boolean;
  /** La requête en cours a échoué. */
  error: string | undefined;
  retry: () => void;
}

interface Settled<T> {
  /** Requête à laquelle `data` ou `error` répond ; `null` une fois périmée par « Réessayer ». */
  key: string | null;
  data: T | undefined;
  error: string | undefined;
}

/** Temps de pause dans la frappe avant d'interroger le serveur. */
const DEFAULT_DELAY_MS = 140;
const TIMEOUT_MS = 8000;
const TIMEOUT_MESSAGE = 'Le serveur ne répond pas';

/**
 * - `query` : ce qu'il faut chercher, ou `null` s'il n'y a rien à demander au serveur.
 * - `scope` : ce dont dépend aussi la réponse (le dossier de travail) ; s'il change, plus rien
 *   de ce qui a été reçu ne vaut.
 * - `load` peut changer d'un rendu à l'autre sans relancer la recherche.
 */
export function useRemoteResults<T>(
  query: string | null,
  scope: string,
  load: (query: string, signal: AbortSignal) => Promise<T>,
  delayMs = DEFAULT_DELAY_MS,
): RemoteResults<T> {
  const key = query === null ? null : `${scope}\n${query}`;
  const [settled, setSettled] = useState<Settled<T> | null>(null);
  // Réponses déjà reçues. La palette est démontée à chaque fermeture : ce cache ne vit que le
  // temps d'une recherche, les données ne sont donc jamais anciennes de plus de quelques secondes.
  const [cache] = useState(() => new Map<string, T>());
  const [attempt, setAttempt] = useState(0);
  const latest = useRef(load);
  useEffect(() => {
    latest.current = load;
  });

  useEffect(() => {
    if (key === null || query === null) return undefined;
    const known = cache.get(key);
    if (known !== undefined) {
      setSettled({ key, data: known, error: undefined });
      return undefined;
    }
    const controller = new AbortController();
    let deadline: number | undefined;
    const timer = window.setTimeout(() => {
      // Sans réponse, la palette resterait sur « Recherche… » : au bout d'un moment, on le
      // dit, et « Réessayer » relance la demande.
      deadline = window.setTimeout(() => {
        controller.abort();
        setSettled((previous) => ({ key, data: previous?.data, error: TIMEOUT_MESSAGE }));
      }, TIMEOUT_MS);
      latest.current(query, controller.signal).then(
        (data) => {
          // Réponse à une frappe déjà dépassée : la suivante est en route, on l'ignore.
          window.clearTimeout(deadline);
          if (controller.signal.aborted) return;
          cache.set(key, data);
          setSettled({ key, data, error: undefined });
        },
        (error: unknown) => {
          window.clearTimeout(deadline);
          if (controller.signal.aborted || isAbort(error)) return;
          setSettled((previous) => ({ key, data: previous?.data, error: errorMessage(error) }));
        },
      );
    }, delayMs);
    return () => {
      window.clearTimeout(timer);
      window.clearTimeout(deadline);
      controller.abort();
    };
  }, [key, query, cache, attempt, delayMs]);

  const retry = useCallback(() => {
    setSettled((previous) => (previous ? { ...previous, key: null, error: undefined } : previous));
    setAttempt((value) => value + 1);
  }, []);

  if (key === null) return { data: undefined, fresh: false, pending: false, error: undefined, retry };
  const known = cache.get(key);
  if (known !== undefined) return { data: known, fresh: true, pending: false, error: undefined, retry };
  if (settled?.key === key && settled.error !== undefined) {
    return { data: settled.data, fresh: false, pending: false, error: settled.error, retry };
  }
  return { data: settled?.data, fresh: false, pending: true, error: undefined, retry };
}
