/** Noms des terminaux : clé de dossier, shells proposés, titres par défaut, titres saisis. */
import { basename, normalizePath, shortenPath } from '@/lib/path';

/** Titre d'attente, le temps de savoir quel shell le serveur a lancé. */
export const FALLBACK_LABEL = 'terminal';

export const TITLE_MAX_LENGTH = 48;

/** Clé d'un chemin : deux écritures du même dossier désignent les mêmes terminaux. */
export function pathKey(path: string): string {
  return normalizePath(path).toLowerCase();
}

export interface ShellChoice {
  path: string;
  label: string;
  /** Chemin abrégé, présent seulement quand plusieurs shells portent le même nom. */
  hint?: string;
}

/** Le shell de la liste qui correspond à cette commande, quelle que soit l'écriture du chemin. */
export function findShell(shells: readonly ShellChoice[], command: string | null): ShellChoice | undefined {
  if (!command) return undefined;
  const key = pathKey(command);
  return shells.find((shell) => pathKey(shell.path) === key);
}

/**
 * Nom court d'un shell d'après sa commande : `C:\…\bash.exe` → « bash ». Le nom que le
 * serveur donne à ce shell l'emporte quand il le connaît.
 */
export function shellLabel(command: string, shells: readonly ShellChoice[] = []): string {
  const known = findShell(shells, command);
  if (known) return known.label;
  const name = basename(command.trim())
    .replace(/\.(exe|cmd|bat|com)$/i, '')
    .toLowerCase();
  return name.length > 0 ? name : FALLBACK_LABEL;
}

/**
 * Shells proposés dans le menu « nouveau terminal » : ceux que le serveur juge utilisables,
 * sans doublon. La réponse est relue champ par champ, elle vient du réseau.
 */
export function shellChoices(shells: unknown): ShellChoice[] {
  if (!Array.isArray(shells)) return [];
  const seen = new Set<string>();
  const usable: ShellChoice[] = [];
  for (const shell of shells as unknown[]) {
    if (!shell || typeof shell !== 'object') continue;
    const { path, name, acceptable } = shell as Record<string, unknown>;
    if (acceptable !== true || typeof path !== 'string' || path.trim().length === 0) continue;
    const key = pathKey(path);
    if (seen.has(key)) continue;
    seen.add(key);
    usable.push({ path, label: typeof name === 'string' && name.trim().length > 0 ? name.trim() : shellLabel(path) });
  }
  return usable.map((choice) =>
    usable.some((other) => other !== choice && other.label.toLowerCase() === choice.label.toLowerCase())
      ? { ...choice, hint: shortenPath(choice.path, 36) }
      : choice,
  );
}

/** Premier titre libre : « bash », puis « bash 2 », « bash 3 »… */
export function defaultTitle(label: string, taken: readonly string[]): string {
  const used = new Set(taken.map((title) => title.trim().toLowerCase()));
  if (!used.has(label.toLowerCase())) return label;
  let rank = 2;
  while (used.has(`${label} ${rank}`.toLowerCase())) rank += 1;
  return `${label} ${rank}`;
}

// Caractères de contrôle, sauts de ligne Unicode, marques d'écriture bidirectionnelle et
// espaces de largeur nulle : rien de tout cela n'a sa place dans un titre d'onglet.
const UNPRINTABLE = /[\p{Cc}\p{Zl}\p{Zp}\u061c\u200b\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/gu;

/**
 * Nettoie un titre saisi : caractères invisibles et espaces superflus retirés, longueur
 * bornée. `null` s'il ne reste rien (le renommage est alors abandonné).
 */
export function cleanTitle(input: string): string | null {
  const flattened = input.replace(UNPRINTABLE, ' ').replace(/\s+/g, ' ').trim();
  if (flattened.length === 0) return null;
  // Découpe par caractère et non par unité UTF-16, pour ne jamais couper un émoji en deux.
  const characters = Array.from(flattened);
  return characters.length <= TITLE_MAX_LENGTH ? flattened : characters.slice(0, TITLE_MAX_LENGTH).join('').trimEnd();
}
