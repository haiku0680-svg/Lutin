/**
 * Marques git de l'arbre : à partir de la liste des fichiers modifiés non validés, de quoi
 * répondre vite à « ce fichier a-t-il changé ? » et « ce dossier contient-il des changements ? ».
 */
import type { VcsFileStatus } from '@/api/types';
import { ancestorsOf } from '@/features/files/file-paths';

export type GitStatus = 'added' | 'modified' | 'deleted';

export interface GitFile {
  status: GitStatus;
  additions: number;
  deletions: number;
}

export interface GitIndex {
  files: ReadonlyMap<string, GitFile>;
  /**
   * Dossiers contenant au moins un changement, avec le statut à afficher : celui de leurs
   * fichiers s'ils changent tous de la même façon, « modifié » s'ils se mélangent.
   */
  directories: ReadonlyMap<string, GitStatus>;
  /** Dossiers entièrement nouveaux, que git signale d'un bloc sans détailler leurs fichiers. */
  addedDirectories: readonly string[];
  /** Fichiers supprimés, triés : ils n'existent plus sur le disque mais l'arbre les montre. */
  deleted: readonly string[];
}

export const EMPTY_GIT_INDEX: GitIndex = { files: new Map(), directories: new Map(), addedDirectories: [], deleted: [] };

/** Lettre de la marque, selon la convention de git. */
export const GIT_LETTERS: Record<GitStatus, string> = { added: 'A', modified: 'M', deleted: 'D' };

export const GIT_LABELS: Record<GitStatus, string> = { added: 'ajouté', modified: 'modifié', deleted: 'supprimé' };

function isStatus(value: unknown): value is GitStatus {
  return value === 'added' || value === 'modified' || value === 'deleted';
}

const count = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0);

export function buildGitIndex(list: readonly VcsFileStatus[]): GitIndex {
  const files = new Map<string, GitFile>();
  const directories = new Map<string, GitStatus>();
  const addedDirectories: string[] = [];
  const deleted: string[] = [];

  const mark = (directory: string, status: GitStatus): void => {
    const current = directories.get(directory);
    directories.set(directory, current === undefined || current === status ? status : 'modified');
  };

  // La liste vient du réseau : une entrée mal formée est ignorée plutôt que de tout casser.
  for (const item of list as readonly unknown[]) {
    if (!item || typeof item !== 'object') continue;
    const record = item as Record<string, unknown>;
    if (typeof record.file !== 'string' || !isStatus(record.status)) continue;
    const unified = record.file.replace(/\\/g, '/');
    const path = unified.replace(/\/+$/, '');
    if (path.length === 0) continue;

    if (unified.endsWith('/')) {
      mark(path, record.status);
      if (record.status === 'added') addedDirectories.push(path);
    } else {
      files.set(path, { status: record.status, additions: count(record.additions), deletions: count(record.deletions) });
      if (record.status === 'deleted') deleted.push(path);
    }
    for (const ancestor of ancestorsOf(path)) mark(ancestor, record.status);
  }

  if (files.size === 0 && directories.size === 0) return EMPTY_GIT_INDEX;
  return { files, directories, addedDirectories, deleted: deleted.sort() };
}

/** Statut d'un fichier : le sien, ou « ajouté » s'il se trouve dans un dossier entièrement nouveau. */
export function fileStatus(index: GitIndex, path: string): GitStatus | undefined {
  const own = index.files.get(path);
  if (own) return own.status;
  return index.addedDirectories.some((directory) => path.startsWith(`${directory}/`)) ? 'added' : undefined;
}

/** Statut à afficher sur une ligne de l'arbre, fichier ou dossier. */
export function entryStatus(index: GitIndex, path: string, type: 'file' | 'directory'): GitStatus | undefined {
  if (type === 'file') return fileStatus(index, path);
  return index.directories.get(path) ?? fileStatus(index, path);
}
