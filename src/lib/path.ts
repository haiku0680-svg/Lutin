/** Manipulation de chemins, tolérante aux séparateurs Windows et POSIX. */

/** `C:\a\b\` → `C:/a/b`. Sert de forme de comparaison et d'affichage. */
export function normalizePath(path: string): string {
  const unified = path.replace(/\\/g, '/');
  // On garde le `/` d'une racine (`/` ou `C:/`).
  return unified.length > 1 && !/^[A-Za-z]:\/$/.test(unified) ? unified.replace(/\/+$/, '') : unified;
}

/** Dernier segment d'un chemin : `C:\Users\me\projet` → `projet`. */
export function basename(path: string): string {
  const normalized = normalizePath(path);
  const index = normalized.lastIndexOf('/');
  return index === -1 ? normalized : normalized.slice(index + 1) || normalized;
}

/** Dossier parent : `src/app/main.ts` → `src/app` ; chaîne vide à la racine. */
export function dirname(path: string): string {
  const normalized = normalizePath(path);
  const index = normalized.lastIndexOf('/');
  return index <= 0 ? '' : normalized.slice(0, index);
}

/** Extension en minuscules, sans le point : `App.TSX` → `tsx`. */
export function extname(path: string): string {
  const name = basename(path);
  const index = name.lastIndexOf('.');
  return index <= 0 ? '' : name.slice(index + 1).toLowerCase();
}

export function joinPath(...parts: string[]): string {
  const segments = parts.map((part) => normalizePath(part)).filter((part) => part.length > 0);
  const joined = segments.join('/').replace(/\/{2,}/g, '/');
  // Le « // » d'un chemin réseau (`//serveur/partage`) fait partie de sa racine : réduit à « / »,
  // il désignerait un autre dossier. On ne le rend que s'il ouvre le premier segment, pas
  // s'il naît d'une jointure (`/` + `usr`).
  return /^\/\/[^/]/.test(segments[0] ?? '') ? `/${joined}` : joined;
}

/** Deux chemins désignent-ils le même dossier ? (Windows ignore la casse.) */
export function samePath(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  return normalizePath(a).toLowerCase() === normalizePath(b).toLowerCase();
}

/**
 * Rend `path` relatif à `root` s'il est dedans, sinon le renvoie normalisé.
 * Les outils de l'agent donnent souvent des chemins absolus : on les raccourcit à l'affichage.
 */
export function relativeTo(root: string | null | undefined, path: string): string {
  const normalized = normalizePath(path);
  if (!root) return normalized;
  const base = normalizePath(root);
  if (normalized.toLowerCase() === base.toLowerCase()) return '.';
  // Une racine (`/`, `C:/`) garde son slash final : on n'en ajoute un que s'il manque.
  const prefix = base.endsWith('/') ? base : `${base}/`;
  if (normalized.toLowerCase().startsWith(prefix.toLowerCase())) return normalized.slice(prefix.length);
  return normalized;
}

/** Raccourcit un long chemin en gardant le début et la fin : `C:/Users/…/src/app`. */
export function shortenPath(path: string, maxLength = 48): string {
  const normalized = normalizePath(path);
  if (normalized.length <= maxLength) return normalized;
  const segments = normalized.split('/');
  if (segments.length <= 3) return `…${normalized.slice(-(maxLength - 1))}`;
  const head = segments.slice(0, 2).join('/');
  let tail = '';
  for (let index = segments.length - 1; index >= 2; index -= 1) {
    const candidate = `${segments[index]}${tail ? `/${tail}` : ''}`;
    if (head.length + candidate.length + 3 > maxLength) break;
    tail = candidate;
  }
  return `${head}/…/${tail || segments[segments.length - 1]}`;
}
