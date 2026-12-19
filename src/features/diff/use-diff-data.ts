/**
 * Chargement des modifications, et rechargement automatique quand le serveur signale que
 * quelque chose a bougé.
 */
import { useEffect, useRef, useState } from 'react';
import { api } from '@/api/endpoints';
import type { FileDiff, VcsDiffMode } from '@/api/types';
import { readDiffs, reuseFiles, type DiffFile } from '@/features/diff/file-diffs';
import { REFRESH_EVENTS, shouldRefresh, type DiffSource } from '@/features/diff/refresh-events';
import { createRefreshScheduler } from '@/features/diff/refresh-scheduler';
import { useResource } from '@/lib/use-resource';
import { useAppStore } from '@/state/app-store';
import { useServerEvent } from '@/state/event-bus';
import { useIsBusy } from '@/state/session-store';

/** Portée des modifications d'une conversation. */
export type DiffScope = { kind: 'last' } | { kind: 'all' } | { kind: 'turn'; messageID: string };

export interface DiffData {
  status: 'idle' | 'loading' | 'ready' | 'error';
  /** Fichiers modifiés ; conservés pendant un rechargement, même raté. */
  files: readonly DiffFile[] | undefined;
  error: string | undefined;
  refreshing: boolean;
  reload: () => void;
}

interface DiffRequest {
  source: DiffSource;
  sessionID: string | null;
  directory: string;
  scope: DiffScope;
}

/** Accalmie attendue après le dernier événement avant de recharger. */
const REFRESH_DELAY_MS = 400;
/** Sous une pluie continue d'événements, on recharge quand même à ce rythme. */
const REFRESH_MAX_WAIT_MS = 3000;

async function loadSessionDiff(sessionID: string, scope: DiffScope, signal: AbortSignal): Promise<FileDiff[]> {
  // Sans bornes, le serveur donne le tour du dernier message de l'utilisateur.
  if (scope.kind === 'last') return api.sessions.diff(sessionID, {}, signal);
  if (scope.kind === 'turn') return api.sessions.diff(sessionID, { from: scope.messageID }, signal);
  // Toute la conversation : du premier au dernier message de l'utilisateur. Le fil chargé
  // par l'application peut être partiel, d'où ces deux petites requêtes.
  const [oldest, newest] = await Promise.all([
    api.sessions.messages(sessionID, { limit: 1, order: 'asc', type: 'user' }),
    api.sessions.messages(sessionID, { limit: 1, order: 'desc', type: 'user' }),
  ]);
  const from = oldest.data[0]?.id;
  const to = newest.data[0]?.id;
  if (from === undefined) return [];
  return api.sessions.diff(sessionID, to === undefined || to === from ? { from } : { from, to }, signal);
}

function scopeKey(scope: DiffScope): string {
  return scope.kind === 'turn' ? `turn:${scope.messageID}` : scope.kind;
}

export function useDiffData({ source, sessionID, directory, scope }: DiffRequest): DiffData {
  const mode: VcsDiffMode | null = source === 'session' ? null : source;
  let key: string | null = `diff|${source}|${directory}`;
  if (mode === null) key = sessionID === null ? null : `diff|session|${sessionID}|${scopeKey(scope)}`;

  // Dernière liste rendue : un fichier inchangé d'un chargement à l'autre garde son objet.
  const lastFiles = useRef<readonly DiffFile[]>([]);
  const resource = useResource<readonly DiffFile[]>(key, async (signal) => {
    let raw: unknown;
    if (mode !== null) raw = await api.vcs.diff(directory, mode, signal);
    else if (sessionID !== null) raw = await loadSessionDiff(sessionID, scope, signal);
    const files = reuseFiles(lastFiles.current, readDiffs(raw));
    lastFiles.current = files;
    return files;
  });

  const busy = useIsBusy(sessionID);
  const active = useAppStore((state) => state.view === 'chat' && state.workbenchOpen && state.workbenchTab === 'diff');
  const stream = useAppStore((state) => state.stream);

  const reload = resource.reload;
  const latestReload = useRef(reload);
  useEffect(() => {
    latestReload.current = reload;
  });
  const [scheduler] = useState(() =>
    createRefreshScheduler({ run: () => latestReload.current(), delay: REFRESH_DELAY_MS, maxWait: REFRESH_MAX_WAIT_MS }),
  );
  useEffect(() => () => scheduler.dispose(), [scheduler]);

  const loading = resource.status === 'loading' || resource.refreshing;
  useEffect(() => scheduler.setBusy(loading), [scheduler, loading]);
  useEffect(() => scheduler.setActive(active), [scheduler, active]);

  // Le flux d'événements vient de (re)démarrer : ce qui s'est passé pendant la coupure nous
  // a échappé, autant repartir d'un état sûr.
  const wasOpen = useRef(stream === 'open');
  useEffect(() => {
    if (stream === 'open' && !wasOpen.current) scheduler.request();
    wasOpen.current = stream === 'open';
  }, [scheduler, stream]);

  useServerEvent(REFRESH_EVENTS, (event) => {
    if (key !== null && shouldRefresh(event, { source, sessionID, directory, busy })) scheduler.request();
  });

  return { status: resource.status, files: resource.data, error: resource.error, refreshing: resource.refreshing, reload };
}
