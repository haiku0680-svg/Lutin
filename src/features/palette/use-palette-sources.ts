/**
 * Réunit tout ce dans quoi la palette cherche : les sources locales, disponibles tout de
 * suite, et celles que le serveur complète pendant la frappe (conversations plus anciennes,
 * fichiers du projet, fichiers modifiés).
 */
import { useMemo } from 'react';
import { changedFileEntry, fileEntry, sessionEntry, useLocalSources, type PaletteEntry } from '@/features/palette/entries';
import { serverSearchWord, type PaletteMode } from '@/features/palette/query';
import { loadChangedFiles, searchFiles, searchSessions } from '@/features/palette/remote-sources';
import { indexEntries, type PaletteSources } from '@/features/palette/results';
import { useRemoteResults } from '@/features/palette/use-remote-results';
import { useSessionStore } from '@/state/session-store';

/** Une source distante qui n'a pas répondu : les résultats affichés sont peut-être incomplets. */
export interface SourceFailure {
  id: 'sessions' | 'files' | 'changes';
  title: string;
  /** Message technique de l'erreur. */
  message: string;
  retry: () => void;
}

export interface PaletteSourcesState {
  sources: PaletteSources<PaletteEntry>;
  /** Le serveur n'a pas encore répondu à la saisie en cours. */
  pending: boolean;
  failures: SourceFailure[];
}

/**
 * Dans la recherche globale, une seule lettre ramènerait presque tous les fichiers du
 * projet : on attend la deuxième. Avec « @ », la demande est explicite dès la première.
 */
const GLOBAL_FILE_QUERY_MIN = 2;

export function usePaletteSources(mode: PaletteMode, text: string, directory: string | null): PaletteSourcesState {
  const local = useLocalSources();
  const activeID = useSessionStore((state) => state.activeID);
  const busy = useSessionStore((state) => state.busy);

  const sessionWord = mode === 'all' || mode === 'sessions' ? serverSearchWord(text) : null;
  const remoteSessions = useRemoteResults(sessionWord, 'sessions', searchSessions);

  const minimum = mode === 'files' ? 1 : GLOBAL_FILE_QUERY_MIN;
  const wantsFiles = directory !== null && (mode === 'files' || mode === 'all') && text.length >= minimum;
  // Le serveur ne reconnaît que « / » comme séparateur de dossiers.
  const fileQuery = wantsFiles ? text.replace(/\\/g, '/') : null;
  const files = useRemoteResults(fileQuery, directory ?? '', (query: string, signal: AbortSignal) =>
    directory === null ? Promise.resolve<string[]>([]) : searchFiles(directory, query, signal),
  );

  const wantsChanges = directory !== null && mode === 'files' && text.length === 0;
  // Même chemin que les recherches : un serveur muet finit en erreur avec « Réessayer » au
  // lieu de laisser « Recherche… » à l'écran indéfiniment.
  const changes = useRemoteResults(
    wantsChanges ? '' : null,
    directory ?? '',
    (_query: string, signal: AbortSignal) => (directory === null ? Promise.resolve([]) : loadChangedFiles(directory, signal)),
    0,
  );

  const remoteSessionEntries = useMemo(
    () =>
      indexEntries(
        (remoteSessions.data ?? []).map((session) =>
          sessionEntry(session, { active: session.id === activeID, busy: busy[session.id] === true }),
        ),
      ),
    [remoteSessions.data, activeID, busy],
  );
  const fileEntries = useMemo(() => indexEntries((files.data ?? []).map(fileEntry)), [files.data]);
  // Pas de réponse précédente en attendant : ce serait la liste d'un autre dossier.
  const changedFiles = changes.fresh ? changes.data : undefined;
  const changeEntries = useMemo(() => indexEntries((changedFiles ?? []).map(changedFileEntry)), [changedFiles]);

  const sources = useMemo(
    (): PaletteSources<PaletteEntry> => ({
      ...local,
      remoteSessions: remoteSessionEntries,
      files: fileEntries,
      filesFresh: files.fresh,
      changes: changeEntries,
    }),
    [local, remoteSessionEntries, fileEntries, files.fresh, changeEntries],
  );

  const failures: SourceFailure[] = [];
  if (remoteSessions.error !== undefined) {
    failures.push({
      id: 'sessions',
      title: 'Recherche de conversations incomplète',
      message: remoteSessions.error,
      retry: remoteSessions.retry,
    });
  }
  if (files.error !== undefined) {
    failures.push({ id: 'files', title: 'Recherche de fichiers impossible', message: files.error, retry: files.retry });
  }
  if (changes.error !== undefined) {
    failures.push({
      id: 'changes',
      title: 'Impossible de lire les fichiers modifiés',
      message: changes.error,
      retry: changes.retry,
    });
  }

  return {
    sources,
    pending: remoteSessions.pending || files.pending || changes.pending,
    failures,
  };
}
