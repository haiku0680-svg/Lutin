import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { ApiError, errorMessage, isAbort } from '@/api/client';
import { api } from '@/api/endpoints';
import { isWithin } from '@/features/files/file-paths';
import { directoriesToLoad, EMPTY_TREE, treeReducer, visibleDirectories, type TreeState } from '@/features/files/tree-model';

export interface FileTree {
  state: TreeState;
  /** Au moins une lecture de dossier est en cours. */
  busy: boolean;
  toggle: (path: string) => void;
  /** Déplie le dossier `path` et ses parents. */
  expand: (path: string) => void;
  collapse: (path: string) => void;
  collapseAll: () => void;
  /** Déplie les parents de `path` pour que sa ligne apparaisse. */
  reveal: (path: string) => void;
  /** Relit `path` s'il est à l'écran ; sinon l'oublie, pour qu'il soit relu à sa réouverture. */
  reloadDirectory: (path: string) => void;
  /** `path` a disparu du disque : on oublie ce qu'on savait de lui. */
  remove: (path: string) => void;
  /**
   * Relit tout ce qui est à l'écran et oublie le reste. `restart` interrompt aussi les
   * lectures en cours (bouton d'actualisation) ; sans lui elles sont laissées finir.
   */
  refresh: (restart: boolean) => void;
}

/**
 * Arbre de fichiers paresseux d'un projet : un dossier n'est lu qu'au moment où il doit
 * s'afficher, puis gardé en cache. Une relecture laisse la liste en place jusqu'à la réponse.
 */
export function useFileTree(directory: string): FileTree {
  const [state, dispatch] = useReducer(treeReducer, EMPTY_TREE);
  const [pending, setPending] = useState(0);
  const inflight = useRef(new Map<string, AbortController>());
  /** Dossiers dont la lecture a été interrompue par un démontage, à relancer au remontage. */
  const orphaned = useRef(new Set<string>());
  const latest = useRef(state);
  useEffect(() => {
    latest.current = state;
  });

  const load = useCallback(
    (path: string, restart = false): void => {
      const requests = inflight.current;
      const running = requests.get(path);
      if (running) {
        if (!restart) return;
        running.abort();
      }
      const controller = new AbortController();
      orphaned.current.delete(path);
      requests.set(path, controller);
      setPending(requests.size);
      dispatch({ type: 'load-started', path });
      api.fs
        .list(directory, path, controller.signal)
        .then(
          (entries) => {
            if (!controller.signal.aborted) dispatch({ type: 'load-succeeded', path, entries });
          },
          (error: unknown) => {
            if (controller.signal.aborted || isAbort(error)) return;
            const missing = error instanceof ApiError && error.isNotFound;
            dispatch({ type: 'load-failed', path, message: errorMessage(error), missing });
          },
        )
        .finally(() => {
          // Une lecture relancée entre-temps a pris la place : c'est elle qui compte.
          if (requests.get(path) !== controller) return;
          requests.delete(path);
          setPending(requests.size);
        });
    },
    [directory],
  );

  // Tout dossier à l'écran doit être lu. Un dossier « en lecture » dont la requête a été
  // annulée par le démontage (simulé en mode strict) est relancé. Ne pas se fier à la seule
  // absence de requête en cours : une réponse rapide peut arriver avant que cet effet ne voie
  // l'état qui la contient, et le dossier serait relu sans fin (échec immédiat, serveur coupé).
  useEffect(() => {
    for (const path of directoriesToLoad(state, orphaned.current, inflight.current)) load(path);
  }, [state, load]);

  useEffect(() => {
    const requests = inflight.current;
    const cut = orphaned.current;
    return () => {
      for (const [path, controller] of requests) {
        controller.abort();
        cut.add(path);
      }
      requests.clear();
      setPending(0);
    };
  }, []);

  const toggle = useCallback((path: string) => dispatch({ type: 'toggled', path }), []);
  const expand = useCallback((path: string) => dispatch({ type: 'expanded', path }), []);
  const collapse = useCallback((path: string) => dispatch({ type: 'collapsed', path }), []);
  const collapseAll = useCallback(() => dispatch({ type: 'collapsed-all' }), []);
  const reveal = useCallback((path: string) => dispatch({ type: 'revealed', path }), []);

  const reloadDirectory = useCallback(
    (path: string): void => {
      const current = latest.current;
      if (!current.dirs[path]) return;
      if (visibleDirectories(current).includes(path)) load(path, true);
      else dispatch({ type: 'pruned' });
    },
    [load],
  );

  const remove = useCallback((path: string): void => {
    const requests = inflight.current;
    for (const [key, controller] of requests) {
      if (!isWithin(path, key)) continue;
      controller.abort();
      requests.delete(key);
    }
    setPending(requests.size);
    dispatch({ type: 'removed', path });
  }, []);

  const refresh = useCallback(
    (restart: boolean): void => {
      dispatch({ type: 'pruned' });
      for (const path of visibleDirectories(latest.current)) load(path, restart);
    },
    [load],
  );

  const busy = pending > 0;
  return useMemo(
    () => ({ state, busy, toggle, expand, collapse, collapseAll, reveal, reloadDirectory, remove, refresh }),
    [state, busy, toggle, expand, collapse, collapseAll, reveal, reloadDirectory, remove, refresh],
  );
}
