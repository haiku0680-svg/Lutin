import { useCallback, useEffect, useRef } from 'react';
import { changedPath } from '@/features/files/file-paths';
import { isHiddenPath } from '@/features/files/tree-model';
import { samePath } from '@/lib/path';
import { useAppStore } from '@/state/app-store';
import { useServerEvent } from '@/state/event-bus';
import { useSessionStore } from '@/state/session-store';

const FILE_EVENTS = ['filesystem.changed'] as const;
/** Fin d'une étape ou d'un tour de l'agent, changement de branche : le disque a pu bouger. */
const TURN_EVENTS = [
  'session.step.ended',
  'session.execution.succeeded',
  'session.execution.failed',
  'session.execution.interrupted',
  'vcs.branch.updated',
] as const;

/** Fenêtre pendant laquelle les changements de fichiers sont regroupés, en millisecondes. */
const CHANGE_DELAY = 250;
const REFRESH_DELAY = 300;
/** Le retour sur la fenêtre ne relance pas une relecture plus souvent que cela. */
const FOCUS_INTERVAL = 5000;

export interface FileChange {
  /** Chemin relatif au projet. */
  path: string;
  /** Le fichier est apparu ou a disparu : la liste de son dossier a changé. */
  listed: boolean;
  /** Dernier état connu : supprimé. */
  removed: boolean;
}

interface LiveRefreshOptions {
  directory: string;
  /** Faux tant que l'onglet est caché : la relecture d'ensemble attend son retour. */
  visible: boolean;
  /** Fichiers signalés par le serveur, regroupés. */
  onChanges: (changes: readonly FileChange[]) => void;
  /** Le disque a pu changer sans qu'on sache où : relire ce qui est à l'écran. */
  onRefresh: () => void;
}

/**
 * Tient l'onglet Fichiers à jour : changements signalés fichier par fichier, et relecture
 * d'ensemble quand l'agent finit une étape, que la branche change, que le flux d'événements
 * se rétablit ou que l'utilisateur revient sur la fenêtre (il a pu modifier des fichiers ailleurs).
 */
export function useLiveRefresh({ directory, visible, onChanges, onRefresh }: LiveRefreshOptions): void {
  const latest = useRef({ visible, onChanges, onRefresh });
  useEffect(() => {
    latest.current = { visible, onChanges, onRefresh };
  });

  const changes = useRef(new Map<string, FileChange>());
  const changeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stale = useRef(false);
  const refreshedAt = useRef(0);

  const scheduleRefresh = useCallback((): void => {
    if (!latest.current.visible) {
      stale.current = true;
      return;
    }
    if (refreshTimer.current !== null) clearTimeout(refreshTimer.current);
    refreshTimer.current = setTimeout(() => {
      refreshTimer.current = null;
      stale.current = false;
      refreshedAt.current = Date.now();
      latest.current.onRefresh();
    }, REFRESH_DELAY);
  }, []);

  useServerEvent(FILE_EVENTS, (event) => {
    // L'événement vient du réseau : sa forme est vérifiée avant usage.
    const data: unknown = event.data;
    if (!data || typeof data !== 'object') return;
    const { file, event: kind } = data as Record<string, unknown>;
    if (typeof file !== 'string' || (kind !== 'add' && kind !== 'change' && kind !== 'unlink')) return;
    const path = changedPath(directory, file, event.location?.directory);
    if (path === null || isHiddenPath(path)) return;

    const known = changes.current.get(path);
    changes.current.set(path, { path, listed: (known?.listed ?? false) || kind !== 'change', removed: kind === 'unlink' });
    // Fenêtre fixe plutôt que glissante : une rafale continue ne doit pas repousser sans fin la mise à jour.
    if (changeTimer.current !== null) return;
    changeTimer.current = setTimeout(() => {
      changeTimer.current = null;
      const batch = [...changes.current.values()];
      changes.current.clear();
      latest.current.onChanges(batch);
    }, CHANGE_DELAY);
  });

  useServerEvent(TURN_EVENTS, (event) => {
    if (event.type === 'vcs.branch.updated') {
      if (event.location && !samePath(event.location.directory, directory)) return;
    } else {
      const sessionID: unknown = event.data.sessionID;
      const session = typeof sessionID === 'string' ? useSessionStore.getState().sessions[sessionID] : undefined;
      // Une conversation connue qui travaille ailleurs ne touche pas à ce projet.
      if (session && !samePath(session.location.directory, directory)) return;
    }
    scheduleRefresh();
  });

  // Des événements ont pu se perdre pendant une coupure du flux.
  const stream = useAppStore((state) => state.stream);
  const previousStream = useRef(stream);
  useEffect(() => {
    const reconnected = stream === 'open' && previousStream.current !== 'open';
    previousStream.current = stream;
    if (reconnected) scheduleRefresh();
  }, [stream, scheduleRefresh]);

  useEffect(() => {
    if (visible && stale.current) scheduleRefresh();
  }, [visible, scheduleRefresh]);

  useEffect(() => {
    const onFocus = (): void => {
      if (Date.now() - refreshedAt.current >= FOCUS_INTERVAL) scheduleRefresh();
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [scheduleRefresh]);

  useEffect(
    () => () => {
      if (changeTimer.current !== null) clearTimeout(changeTimer.current);
      if (refreshTimer.current !== null) clearTimeout(refreshTimer.current);
      changeTimer.current = null;
      refreshTimer.current = null;
    },
    [],
  );
}
