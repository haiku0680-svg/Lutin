/**
 * Ce que la palette demande au serveur pendant la recherche. Chaque réponse est vérifiée
 * avant d'atteindre l'écran : un élément mal formé est écarté, pas affiché à moitié.
 */
import { api } from '@/api/endpoints';
import type { SessionInfo, VcsFileStatus } from '@/api/types';

const SESSIONS_LIMIT = 30;
const FILES_LIMIT = 50;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isSessionInfo(value: unknown): value is SessionInfo {
  if (!isRecord(value) || typeof value.id !== 'string' || value.id.length === 0) return false;
  if (value.title !== undefined && typeof value.title !== 'string') return false;
  return (
    isRecord(value.time) &&
    typeof value.time.updated === 'number' &&
    isRecord(value.location) &&
    typeof value.location.directory === 'string'
  );
}

function isChangedFile(value: unknown): value is VcsFileStatus {
  return (
    isRecord(value) &&
    typeof value.file === 'string' &&
    value.file.length > 0 &&
    typeof value.additions === 'number' &&
    typeof value.deletions === 'number' &&
    typeof value.status === 'string'
  );
}

/**
 * Conversations dont le titre contient `word`, les plus récentes d'abord. Le serveur ne
 * sait pas annuler cette requête : une réponse devenue inutile est ignorée par l'appelant.
 */
export async function searchSessions(word: string): Promise<SessionInfo[]> {
  const page = await api.sessions.list({ search: word, limit: SESSIONS_LIMIT });
  const data: unknown = page.data;
  if (!Array.isArray(data)) return [];
  // Mêmes exclusions que la liste des conversations : ni sous-conversations ni archives.
  return data.filter(isSessionInfo).filter((session) => !session.parentID && !session.time.archived);
}

/** Chemins des fichiers de `directory` qui correspondent à `query`, par pertinence. */
export async function searchFiles(directory: string, query: string, signal: AbortSignal): Promise<string[]> {
  const entries: unknown = await api.fs.find(directory, query, { type: 'file', limit: FILES_LIMIT }, signal);
  if (!Array.isArray(entries)) return [];
  const paths = new Set<string>();
  for (const entry of entries) {
    if (isRecord(entry) && entry.type === 'file' && typeof entry.path === 'string' && entry.path.length > 0) paths.add(entry.path);
  }
  return [...paths];
}

/** Fichiers modifiés non validés de `directory` qui existent encore (donc ouvrables). */
export async function loadChangedFiles(directory: string, signal: AbortSignal): Promise<VcsFileStatus[]> {
  const files: unknown = await api.vcs.status(directory, signal);
  if (!Array.isArray(files)) return [];
  const seen = new Set<string>();
  return files.filter(isChangedFile).filter((file) => {
    if (file.status === 'deleted' || seen.has(file.file)) return false;
    seen.add(file.file);
    return true;
  });
}
