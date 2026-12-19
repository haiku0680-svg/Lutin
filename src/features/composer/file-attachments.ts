/**
 * Fichiers joints au message sans mention dans le texte : glissés, collés ou choisis avec
 * le trombone. Contrairement aux `@fichier`, ils ne dépendent pas du texte : ils partent
 * tous avec le prochain message.
 *
 * Deux origines, deux transmissions :
 *   - un chemin absolu (bureau : dépôt, sélecteur natif) devient une adresse `file:///` ;
 *     le serveur lit lui-même le fichier ou le dossier ;
 *   - un contenu sans chemin (image collée, fichier déposé dans un navigateur) devient une
 *     URL `data:`, que la spec accepte telle quelle (« a data: URL … Up to 20 MB »).
 */
import type { PromptFile } from '@/api/types';
import { fileUri } from '@/features/composer/mentions';
import { basename, extname } from '@/lib/path';

export type AttachedFileKind = 'image' | 'file' | 'directory';

export interface AttachedFile {
  /** `file:///…` ou `data:…` : c'est ce qui part au serveur, et l'identité de la pièce jointe. */
  uri: string;
  /** Nom affiché (et transmis) : le nom du fichier, sans son dossier. */
  name: string;
  /** Chemin complet quand on le connaît, pour l'infobulle. */
  path: string | null;
  /** Octets ; `null` pour un dossier. */
  size: number | null;
  kind: AttachedFileKind;
  /** Adresse de la vignette d'une image (`data:` ou `blob:`), sinon `null`. */
  preview: string | null;
  /**
   * Trop gros pour que le serveur l'embarque dans le message : on ne transmet que son chemin,
   * dans le texte, et l'agent le lit lui-même avec ses outils (désassembleur, hexdump, scripts…).
   */
  byPath?: boolean;
}

const MIB = 1024 * 1024;
/** Limite du serveur pour une pièce jointe. */
export const MAX_FILE_BYTES = 20 * MIB;
/**
 * Un contenu sans chemin voyage en base64, qui pèse un tiers de plus : 15 Mo de fichier
 * font 20 Mo d'URL `data:`, la limite du serveur.
 */
export const MAX_INLINE_BYTES = 15 * MIB;
/** Au-delà, le message devient pénible à relire et lourd à envoyer. */
export const MAX_FILES = 20;

const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'avif', 'ico', 'svg']);
/** Extensions dont le backend accepte de lire les octets pour une vignette (voir `attachments.rs`). */
const PREVIEWABLE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'avif', 'ico']);

export function isImageName(name: string): boolean {
  return IMAGE_EXTENSIONS.has(extname(name));
}

/** Le backend saura-t-il donner les octets de cette image pour sa vignette ? */
export function canPreviewPath(path: string): boolean {
  return PREVIEWABLE_EXTENSIONS.has(extname(path));
}

/** Image d'après son type MIME, ou à défaut son nom (un presse-papiers ne donne pas toujours le type). */
export function isImage(mime: string, name: string): boolean {
  return mime.length > 0 ? mime.startsWith('image/') : isImageName(name);
}

/** `C:\a\b c.png` → `file:///C:/a/b%20c.png`. */
export function pathToFileUri(path: string): string {
  return fileUri('', path);
}

/** Taille lisible, à la française : « 512 o », « 3,4 Ko », « 12 Mo ». */
export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} o`;
  const units = ['Ko', 'Mo', 'Go'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const digits = value < 10 ? 1 : 0;
  return `${value.toLocaleString('fr-FR', { maximumFractionDigits: digits, minimumFractionDigits: 0 })} ${units[unit]}`;
}

/** Message de refus si `size` dépasse la limite, sinon `null`. */
export function sizeProblem(name: string, size: number, inline: boolean): string | null {
  const limit = inline ? MAX_INLINE_BYTES : MAX_FILE_BYTES;
  if (size <= limit) return null;
  return `« ${name} » pèse ${formatSize(size)} : la limite est de ${formatSize(limit)} par fichier.`;
}

/** Ce que le backend dit d'un chemin (voir `PathInfo` dans `platform/backend.ts`). */
export interface PathFacts {
  path: string;
  size: number | null;
  directory: boolean;
  missing: boolean;
}

export type Conversion = { ok: true; file: AttachedFile } | { ok: false; problem: string };

/** Un chemin déposé ou choisi → pièce jointe, ou la raison de son refus. */
export function attachmentFromPath(facts: PathFacts): Conversion {
  const name = basename(facts.path);
  if (facts.missing) return { ok: false, problem: `« ${name} » est introuvable ou illisible.` };
  const base = { uri: pathToFileUri(facts.path), name, path: facts.path, preview: null };
  if (facts.directory) return { ok: true, file: { ...base, size: null, kind: 'directory' } };
  const size = facts.size ?? 0;
  // Au-delà de la limite du serveur, on ne refuse pas : le fichier part par son chemin.
  const byPath = sizeProblem(name, size, false) !== null;
  return { ok: true, file: { ...base, size, kind: isImageName(name) ? 'image' : 'file', ...(byPath ? { byPath } : {}) } };
}

/**
 * Paragraphe ajouté au message pour les fichiers transmis par leur chemin, ou `''` s'il n'y
 * en a pas. Le chemin absolu suffit : l'agent tourne sur la même machine.
 */
export function pathNote(files: readonly AttachedFile[]): string {
  const paths = files.filter((file) => file.byPath === true && file.path !== null).map((file) => `- ${file.path}`);
  if (paths.length === 0) return '';
  return `\n\nFichiers joints (trop volumineux pour être inclus dans le message, lis-les avec tes outils) :\n${paths.join('\n')}`;
}

/** Nom d'une image collée sans nom : le presse-papiers dit souvent juste « image.png ». */
export function pastedName(name: string, mime: string, index: number): string {
  if (name.length > 0 && name !== 'image.png') return name;
  const extension = mime.startsWith('image/') ? mime.slice('image/'.length).replace('jpeg', 'jpg').replace(/\+.*$/, '') : 'bin';
  return `image-collée${index > 0 ? `-${index + 1}` : ''}.${extension || 'png'}`;
}

/** Un contenu lu en mémoire (URL `data:` déjà prête) → pièce jointe. */
export function attachmentFromData(name: string, mime: string, size: number, dataUrl: string): AttachedFile {
  const image = isImage(mime, name);
  return { uri: dataUrl, name, path: null, size, kind: image ? 'image' : 'file', preview: image ? dataUrl : null };
}

/**
 * Ajoute des pièces jointes à celles du brouillon : un même fichier n'est joint qu'une fois,
 * et au-delà de `MAX_FILES` le surplus est refusé avec un message.
 */
export function mergeFiles(
  current: readonly AttachedFile[],
  added: readonly AttachedFile[],
): { files: AttachedFile[]; problems: string[] } {
  const files = [...current];
  const seen = new Set(current.map((file) => file.uri));
  let overflow = 0;
  for (const file of added) {
    if (seen.has(file.uri)) continue;
    if (files.length >= MAX_FILES) {
      overflow += 1;
      continue;
    }
    seen.add(file.uri);
    files.push(file);
  }
  const problems =
    overflow > 0
      ? [`${MAX_FILES} pièces jointes au plus par message : ${overflow} fichier${overflow > 1 ? 's' : ''} non joint${overflow > 1 ? 's' : ''}.`]
      : [];
  return { files, problems };
}

export function withoutFile(files: readonly AttachedFile[], uri: string): AttachedFile[] {
  return files.filter((file) => file.uri !== uri);
}

/** Ce qui part au serveur : l'adresse et le nom, sans mention dans le texte. */
export function toPromptFiles(files: readonly AttachedFile[]): PromptFile[] {
  return files.filter((file) => file.byPath !== true).map((file) => ({ uri: file.uri, name: file.name }));
}

/** Résumé des refus pour une seule notification : le premier motif, et le compte des autres. */
export function problemSummary(problems: readonly string[]): string | null {
  const [first, ...rest] = problems;
  if (first === undefined) return null;
  if (rest.length === 0) return first;
  return `${first} (et ${rest.length} autre${rest.length > 1 ? 's' : ''} problème${rest.length > 1 ? 's' : ''})`;
}

/** Le glisser porte-t-il des fichiers ? (et non du texte ou un lien tiré d'une page) */
export function carriesFiles(types: readonly string[]): boolean {
  return types.includes('Files');
}

/**
 * Que faire d'un collage ? Du texte reste du texte, même quand le presse-papiers porte aussi
 * une image (une plage copiée d'un tableur ou d'un traitement de texte arrive sous les deux
 * formes) : les fichiers ne sont pris que s'il n'y a pas de texte.
 */
export function pasteTakesFiles(types: readonly string[], fileCount: number, plainText: string): boolean {
  if (fileCount === 0) return false;
  return !types.includes('text/plain') || plainText.length === 0;
}

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export function containsPoint(box: Box, x: number, y: number): boolean {
  return x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
}
