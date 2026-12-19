/**
 * Les fichiers modifiés tels que le panneau les manipule.
 *
 * La réponse du serveur est relue champ par champ (elle vient de l'extérieur), enrichie
 * de ce que seul le patch sait (un renommage) et stabilisée d'un chargement à l'autre :
 * un fichier inchangé garde le même objet, donc son bloc n'est pas redessiné.
 */
import { parsePatch, unquotePath } from '@/features/diff/patch';

export type FileStatus = 'added' | 'deleted' | 'modified' | 'renamed';

export interface DiffFile {
  /** Chemin tel que le serveur le donne : sert de clé et à ouvrir le fichier. */
  path: string;
  /** Ancien chemin d'un fichier renommé. */
  previousPath: string | null;
  status: FileStatus;
  patch: string;
  additions: number;
  deletions: number;
  /** Le serveur a tronqué le patch : il manque des lignes. */
  truncated: boolean;
  /** Fichier binaire : le patch ne contient pas de lignes à montrer. */
  binary: boolean;
}

export interface DiffTotals {
  additions: number;
  deletions: number;
}

/** Lettre et libellé de chaque état. « S » pour supprimé : l'interface parle français. */
export const STATUS_LABELS: Record<FileStatus, { letter: string; label: string }> = {
  added: { letter: 'A', label: 'ajouté' },
  modified: { letter: 'M', label: 'modifié' },
  deleted: { letter: 'S', label: 'supprimé' },
  renamed: { letter: 'R', label: 'renommé' },
};

/** Au-delà de ce nombre de lignes modifiées, un fichier est replié tant qu'on ne le demande pas. */
export const LARGE_FILE_LINES = 400;
/** Idem au-delà de cette taille de patch (un fichier entier très long, peu modifié). */
const LARGE_PATCH_LENGTH = 300_000;

export function isLargeFile(file: DiffFile): boolean {
  return file.additions + file.deletions > LARGE_FILE_LINES || file.patch.length > LARGE_PATCH_LENGTH;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;

/** En-têtes du patch (avant le premier bloc), où git annonce créations, suppressions et renommages. */
function patchHeader(patch: string): string {
  if (patch.startsWith('@@ ')) return '';
  const end = patch.indexOf('\n@@ ');
  return end === -1 ? patch.slice(0, 4000) : patch.slice(0, end);
}

function readFile(value: unknown): DiffFile | null {
  if (!isRecord(value) || typeof value.file !== 'string' || value.file.length === 0) return null;
  const patch = typeof value.patch === 'string' ? value.patch : '';
  const header = patchHeader(patch);

  let status: FileStatus;
  if (value.status === 'added' || value.status === 'deleted' || value.status === 'modified') status = value.status;
  else if (/^new file mode /m.test(header)) status = 'added';
  else if (/^deleted file mode /m.test(header)) status = 'deleted';
  else status = 'modified';

  let previousPath: string | null = null;
  const renamed = /^rename from (.+)$/m.exec(header)?.[1];
  if (status === 'modified' && renamed !== undefined) {
    status = 'renamed';
    const trimmed = renamed.trimEnd();
    previousPath = trimmed.startsWith('"') ? unquotePath(trimmed) : trimmed;
  }

  // Compteurs absents ou fantaisistes : le patch fait foi.
  const counts =
    isCount(value.additions) && isCount(value.deletions)
      ? { additions: value.additions, deletions: value.deletions }
      : parsePatch(patch);

  return {
    path: value.file,
    previousPath,
    status,
    patch,
    additions: counts.additions,
    deletions: counts.deletions,
    truncated: value.more === true,
    binary: /^(?:Binary files .* differ|GIT binary patch)$/m.test(header),
  };
}

/** Relit la réponse du serveur. Les entrées inutilisables ou en double sont écartées. */
export function readDiffs(value: unknown): DiffFile[] {
  if (!Array.isArray(value)) return [];
  const files: DiffFile[] = [];
  const seen = new Set<string>();
  let ignored = 0;
  for (const entry of value) {
    const file = readFile(entry);
    if (!file || seen.has(file.path)) {
      ignored += 1;
      continue;
    }
    seen.add(file.path);
    files.push(file);
  }
  if (ignored > 0) console.warn(`[modifications] ${ignored} entrée(s) ignorée(s) : forme inattendue ou chemin en double.`);
  return files;
}

const sameFile = (a: DiffFile, b: DiffFile): boolean =>
  a.path === b.path &&
  a.patch === b.patch &&
  a.status === b.status &&
  a.previousPath === b.previousPath &&
  a.additions === b.additions &&
  a.deletions === b.deletions &&
  a.truncated === b.truncated;

/**
 * Reprend dans `next` les objets de `previous` restés identiques. Si rien n'a changé,
 * renvoie `previous` lui-même : React n'a alors rien à redessiner.
 */
export function reuseFiles(previous: readonly DiffFile[], next: readonly DiffFile[]): readonly DiffFile[] {
  const known = new Map(previous.map((file) => [file.path, file]));
  let unchanged = previous.length === next.length;
  const merged = next.map((file, index) => {
    const before = known.get(file.path);
    const kept = before !== undefined && sameFile(before, file) ? before : file;
    if (kept !== previous[index]) unchanged = false;
    return kept;
  });
  return unchanged ? previous : merged;
}

export function sumTotals(files: readonly DiffFile[]): DiffTotals {
  let additions = 0;
  let deletions = 0;
  for (const file of files) {
    additions += file.additions;
    deletions += file.deletions;
  }
  return { additions, deletions };
}
