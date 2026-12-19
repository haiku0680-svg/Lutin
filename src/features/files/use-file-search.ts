import { useCallback, useEffect, useState } from 'react';
import { errorMessage, isAbort } from '@/api/client';
import { api } from '@/api/endpoints';
import type { FsEntry } from '@/api/types';
import { cleanEntries } from '@/features/files/tree-model';

/** Délai après la dernière frappe avant d'interroger le serveur, en millisecondes. */
const DEBOUNCE = 160;
const LIMIT = 60;

export interface FileSearch {
  /** `idle` : aucune requête tapée. `loading` : rien à montrer en attendant la réponse. */
  status: 'idle' | 'loading' | 'ready' | 'error';
  /** Résultats de la dernière recherche aboutie ; ils restent affichés pendant la suivante. */
  results: readonly FsEntry[];
  /** Requête à laquelle `results` répond. */
  answered: string;
  error: string | undefined;
  /** La requête tapée n'a pas encore sa réponse. */
  pending: boolean;
  retry: () => void;
}

interface Answer {
  query: string;
  results: readonly FsEntry[];
  error?: string;
}

const NO_ANSWER: Answer = { query: '', results: [] };

/**
 * Recherche de fichiers dans le projet au fil de la frappe. Chaque nouvelle requête annule
 * la précédente : une réponse lente ne peut pas remplacer une réponse plus récente.
 */
export function useFileSearch(directory: string, query: string): FileSearch {
  const wanted = query.trim();
  const [answer, setAnswer] = useState<Answer>(NO_ANSWER);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (wanted.length === 0) {
      // Recherche abandonnée : la prochaine ne doit pas commencer sur d'anciens résultats.
      setAnswer(NO_ANSWER);
      return undefined;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      api.fs.find(directory, wanted, { limit: LIMIT }, controller.signal).then(
        (entries) => {
          if (!controller.signal.aborted) setAnswer({ query: wanted, results: cleanEntries(entries) });
        },
        (error: unknown) => {
          if (controller.signal.aborted || isAbort(error)) return;
          setAnswer({ query: wanted, results: [], error: errorMessage(error) });
        },
      );
    }, DEBOUNCE);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [directory, wanted, attempt]);

  const retry = useCallback(() => {
    setAnswer(NO_ANSWER);
    setAttempt((value) => value + 1);
  }, []);

  if (wanted.length === 0) return { status: 'idle', results: [], answered: '', error: undefined, pending: false, retry };
  const pending = answer.query !== wanted;
  if (!pending && answer.error !== undefined) {
    return { status: 'error', results: [], answered: answer.query, error: answer.error, pending, retry };
  }
  // Sans résultat précédent à garder sous les yeux, mieux vaut l'attente qu'un « aucun résultat » périmé.
  const status = pending && answer.results.length === 0 ? 'loading' : 'ready';
  return { status, results: answer.results, answered: answer.query, error: undefined, pending, retry };
}
