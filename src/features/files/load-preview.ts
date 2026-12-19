/**
 * Lecture de ce que l'aperçu doit montrer d'un fichier. Sans React : la vue n'a plus qu'à
 * afficher le résultat. Le type annoncé par le serveur n'étant pas fiable, la décision se
 * prend sur le nom du fichier puis sur les premiers caractères lus.
 */
import { ApiError, errorMessage, isAbort } from '@/api/client';
import { api, type TextFile } from '@/api/endpoints';
import { detectFileKind, imageMime, isVectorImage, looksBinary } from '@/features/files/file-kind';

/** Au-delà, une image n'est pas chargée dans l'interface : seule sa fiche est montrée. */
export const MAX_IMAGE_BYTES = 16 * 1024 * 1024;

export type PreviewData =
  /** `size` : taille du fichier entier en octets, `null` si le serveur ne l'a pas donnée. */
  | { kind: 'text'; text: string; truncated: boolean; size: number | null }
  | { kind: 'image'; blob: Blob; size: number }
  /** Pas d'aperçu possible : contenu binaire, ou image trop lourde. */
  | { kind: 'opaque'; reason: 'binary' | 'too-large'; size: number | null }
  | { kind: 'missing' };

function contentLength(response: Response): number | null {
  const header = response.headers.get('Content-Length');
  if (header === null) return null;
  const length = Number(header);
  return Number.isFinite(length) && length >= 0 ? length : null;
}

/** Abandonne le corps d'une réponse dont seuls les en-têtes intéressaient : il peut être énorme. */
function release(response: Response): void {
  response.body?.cancel().catch((error: unknown) => {
    console.warn('[fichiers] abandon d’une lecture impossible :', errorMessage(error));
  });
}

async function fileSize(directory: string, path: string, signal: AbortSignal): Promise<number | null> {
  const response = await api.fs.raw(directory, path, signal);
  const size = contentLength(response);
  release(response);
  return size;
}

/** La taille est un détail de la fiche : son absence ne doit pas faire échouer l'aperçu. */
async function fileSizeIfAvailable(directory: string, path: string, signal: AbortSignal): Promise<number | null> {
  try {
    return await fileSize(directory, path, signal);
  } catch (error) {
    if (isAbort(error)) throw error;
    console.warn('[fichiers] taille du fichier indisponible :', errorMessage(error));
    return null;
  }
}

/**
 * La lecture de texte demande une plage d'octets à partir de 0 : sur un fichier vide, le
 * serveur répond « 416 Range Not Satisfiable » au lieu d'un contenu vide.
 */
async function readText(directory: string, path: string, signal: AbortSignal): Promise<TextFile> {
  try {
    return await api.fs.readText(directory, path, { signal });
  } catch (error) {
    if (error instanceof ApiError && error.status === 416) return { text: '', truncated: false, size: 0, mime: null };
    throw error;
  }
}

export async function loadPreview(directory: string, path: string, signal: AbortSignal): Promise<PreviewData> {
  try {
    const kind = detectFileKind(path);
    if (kind === 'binary') return { kind: 'opaque', reason: 'binary', size: await fileSize(directory, path, signal) };

    // Une image vectorielle est du texte : elle suit la voie ordinaire, la vue en tire l'image.
    if (kind === 'image' && !isVectorImage(path)) {
      const response = await api.fs.raw(directory, path, signal);
      const announced = contentLength(response);
      if (announced !== null && announced > MAX_IMAGE_BYTES) {
        release(response);
        return { kind: 'opaque', reason: 'too-large', size: announced };
      }
      const buffer = await response.arrayBuffer();
      if (buffer.byteLength > MAX_IMAGE_BYTES) return { kind: 'opaque', reason: 'too-large', size: buffer.byteLength };
      // Le navigateur refuse d'afficher une image servie sous un autre type que le sien.
      return { kind: 'image', blob: new Blob([buffer], { type: imageMime(path) }), size: buffer.byteLength };
    }

    const file = await readText(directory, path, signal);
    const size = file.size ?? (await fileSizeIfAvailable(directory, path, signal));
    if (looksBinary(file.text)) return { kind: 'opaque', reason: 'binary', size };
    return { kind: 'text', text: file.text, truncated: file.truncated, size };
  } catch (error) {
    if (error instanceof ApiError && error.isNotFound) return { kind: 'missing' };
    throw error;
  }
}
