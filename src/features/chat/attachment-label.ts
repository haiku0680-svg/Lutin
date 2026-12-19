/**
 * Ce qu'on montre d'une pièce jointe : un nom, un type, et le fichier local à ouvrir s'il y
 * en a un. Le contenu (`data`, ou une adresse `data:`) n'est jamais lu ni affiché : il peut
 * peser plusieurs mégaoctets et n'a rien à faire dans le fil.
 */
import type { FileAttachment } from '@/api/types';
import { basename, normalizePath } from '@/lib/path';

export interface AttachmentLabel {
  name: string;
  /** Type MIME annoncé, ou `null` s'il est inconnu. */
  kind: string | null;
  /** Chemin local du fichier joint, quand il vient du disque : il peut alors être ouvert. */
  path: string | null;
}

const FILE_SCHEME = 'file://';

/** Chemin local d'une adresse `file://`, ou `null` pour toute autre adresse. */
export function fileURIToPath(uri: string): string | null {
  if (!uri.toLowerCase().startsWith(FILE_SCHEME)) return null;
  let path: string;
  try {
    path = decodeURIComponent(uri.slice(FILE_SCHEME.length));
  } catch {
    // Séquence « % » invalide : l'adresse n'est pas fiable, on ne propose pas de l'ouvrir.
    return null;
  }
  // `file:///C:/dossier` : la barre qui précède la lettre de lecteur ne fait pas partie du chemin.
  if (/^\/[A-Za-z]:[\\/]/.test(path)) path = path.slice(1);
  return path === '' || path === '/' ? null : normalizePath(path);
}

export function attachmentLabel(file: FileAttachment): AttachmentLabel {
  const path = file.source?.type === 'uri' && typeof file.source.uri === 'string' ? fileURIToPath(file.source.uri) : null;
  const given = typeof file.name === 'string' ? file.name.trim() : '';
  const mime = typeof file.mime === 'string' ? file.mime.trim() : '';
  return {
    name: given !== '' ? given : path !== null ? basename(path) : 'pièce jointe',
    kind: mime !== '' ? mime : null,
    path,
  };
}
