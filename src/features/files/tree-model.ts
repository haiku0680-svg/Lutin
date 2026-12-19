/**
 * Modèle de l'arbre de fichiers : cache des dossiers déjà lus, dossiers dépliés, et mise à
 * plat en lignes affichables. Logique pure (aucune E/S), pour rester testable sans navigateur.
 */
import type { FsEntry } from '@/api/types';
import { ancestorsOf, isWithin, ROOT } from '@/features/files/file-paths';
import { basename, dirname } from '@/lib/path';

/** Au-delà, un dossier ne montre que ses premiers enfants : l'arbre doit rester fluide. */
export const MAX_CHILDREN = 1000;

/** Le dépôt git interne n'apporte rien à la lecture, et la recherche du serveur l'ignore déjà. */
const HIDDEN_NAMES: ReadonlySet<string> = new Set(['.git']);

const collator = new Intl.Collator('fr', { numeric: true, sensitivity: 'base' });

/** Vrai si le chemin traverse un dossier que l'arbre ne montre jamais. */
export function isHiddenPath(path: string): boolean {
  return path.split('/').some((segment) => HIDDEN_NAMES.has(segment));
}

/** Dossiers d'abord, puis ordre alphabétique naturel, insensible à la casse et aux accents. */
export function compareEntries(a: FsEntry, b: FsEntry): number {
  if (a.type !== b.type) return a.type === 'directory' ? -1 : 1;
  const nameA = basename(a.path);
  const nameB = basename(b.path);
  // Départage stable quand seuls la casse ou un accent distinguent deux noms.
  return collator.compare(nameA, nameB) || (nameA < nameB ? -1 : nameA > nameB ? 1 : 0);
}

function isEntry(value: unknown): value is FsEntry {
  if (!value || typeof value !== 'object') return false;
  const record = value as Record<string, unknown>;
  return typeof record.path === 'string' && record.path.length > 0 && (record.type === 'file' || record.type === 'directory');
}

/**
 * Entrées reçues du serveur, débarrassées de ce qui ne s'affiche pas : formes inattendues,
 * doublons, dossiers cachés. L'ordre d'arrivée est conservé (la recherche classe par pertinence).
 */
export function cleanEntries(entries: readonly FsEntry[]): FsEntry[] {
  const seen = new Set<string>();
  const kept: FsEntry[] = [];
  // La liste vient du réseau : on ne garde que ce qui a bien la forme annoncée par les types.
  for (const entry of entries as readonly unknown[]) {
    if (!isEntry(entry) || seen.has(entry.path) || isHiddenPath(entry.path)) continue;
    seen.add(entry.path);
    kept.push({ path: entry.path, type: entry.type });
  }
  return kept;
}

/** Liste d'un dossier prête à afficher : entrées valides, sans doublon ni dossier caché, triées. */
export function sortEntries(entries: readonly FsEntry[]): FsEntry[] {
  return cleanEntries(entries).sort(compareEntries);
}

/* ── État ─────────────────────────────────────────────────────────────────────────────── */

export interface DirNode {
  status: 'loading' | 'ready' | 'error';
  /** Enfants triés. Conservés tels quels pendant une relecture. */
  entries: readonly FsEntry[];
  error?: string;
  /** Le serveur ne trouve plus ce dossier. */
  missing?: boolean;
}

export interface TreeState {
  /** Dossiers déjà lus (ou en cours de lecture), par chemin ; la racine est la chaîne vide. */
  dirs: Readonly<Record<string, DirNode>>;
  expanded: ReadonlySet<string>;
}

export const EMPTY_TREE: TreeState = { dirs: {}, expanded: new Set() };

export type TreeAction =
  | { type: 'load-started'; path: string }
  | { type: 'load-succeeded'; path: string; entries: readonly FsEntry[] }
  | { type: 'load-failed'; path: string; message: string; missing: boolean }
  | { type: 'toggled'; path: string }
  /** Déplie les dossiers parents de `path` pour le rendre visible. */
  | { type: 'revealed'; path: string }
  /** Déplie le dossier `path` et ses parents. */
  | { type: 'expanded'; path: string }
  | { type: 'collapsed'; path: string }
  | { type: 'collapsed-all' }
  /** Oublie les dossiers lus qui ne sont plus à l'écran : ils seront relus à leur réouverture. */
  | { type: 'pruned' }
  /** Le fichier ou le dossier `path` a disparu du disque. */
  | { type: 'removed'; path: string };

function sameEntries(a: readonly FsEntry[], b: readonly FsEntry[]): boolean {
  return a.length === b.length && a.every((entry, index) => entry.path === b[index]?.path && entry.type === b[index]?.type);
}

function withExpanded(state: TreeState, paths: readonly string[]): TreeState {
  const missing = paths.filter((path) => path !== ROOT && !state.expanded.has(path));
  if (missing.length === 0) return state;
  return { ...state, expanded: new Set([...state.expanded, ...missing]) };
}

function withoutCached(state: TreeState, gone: (path: string) => boolean): TreeState {
  const kept = Object.entries(state.dirs).filter(([path]) => !gone(path));
  if (kept.length === Object.keys(state.dirs).length) return state;
  return { ...state, dirs: Object.fromEntries(kept) };
}

/**
 * Dossiers dont la liste est à l'écran : la racine, puis chaque dossier déplié que l'on
 * atteint en ne traversant que des dossiers déjà lus. Les parents précèdent leurs enfants.
 * Un dossier déplié dont le parent n'est pas encore lu attendra son tour.
 */
export function visibleDirectories(state: TreeState): string[] {
  const result = [ROOT];
  const visit = (path: string): void => {
    const node = state.dirs[path];
    if (!node || node.status !== 'ready') return;
    for (const entry of node.entries) {
      if (entry.type !== 'directory' || !state.expanded.has(entry.path)) continue;
      result.push(entry.path);
      visit(entry.path);
    }
  };
  visit(ROOT);
  return result;
}

/**
 * Dossiers à l'écran qu'il faut lire maintenant : ceux jamais demandés, et ceux restés « en
 * lecture » parce qu'un démontage a interrompu leur requête (`orphaned`). Un dossier « en
 * lecture » sans requête en cours n'est pas relancé pour autant : sa réponse est peut-être
 * déjà arrivée sans que l'état qu'on regarde la contienne encore.
 */
export function directoriesToLoad(
  state: TreeState,
  orphaned: ReadonlySet<string>,
  running: ReadonlyMap<string, unknown>,
): string[] {
  return visibleDirectories(state).filter((path) => {
    const node = state.dirs[path];
    return !node || (node.status === 'loading' && orphaned.has(path) && !running.has(path));
  });
}

export function treeReducer(state: TreeState, action: TreeAction): TreeState {
  switch (action.type) {
    case 'load-started': {
      // Une relecture ne repasse pas par l'état « chargement » : la liste affichée reste en place.
      if (state.dirs[action.path]?.status === 'ready' || state.dirs[action.path]?.status === 'loading') return state;
      return { ...state, dirs: { ...state.dirs, [action.path]: { status: 'loading', entries: [] } } };
    }
    case 'load-succeeded': {
      const entries = sortEntries(action.entries);
      const listed = new Set(entries.filter((entry) => entry.type === 'directory').map((entry) => entry.path));
      // Un sous-dossier lu qui ne figure plus dans la liste a été supprimé ou renommé.
      const pruned = withoutCached(
        state,
        (path) => path !== action.path && isWithin(action.path, path) && !isWithinAny(listed, path, action.path),
      );
      const previous = pruned.dirs[action.path];
      if (previous?.status === 'ready' && sameEntries(previous.entries, entries)) return pruned;
      return { ...pruned, dirs: { ...pruned.dirs, [action.path]: { status: 'ready', entries } } };
    }
    case 'load-failed': {
      const previous = state.dirs[action.path];
      // Une relecture ratée n'efface pas ce qui est affiché, sauf si le dossier a disparu.
      if (previous?.status === 'ready' && !action.missing) return state;
      const failed: DirNode = { status: 'error', entries: [], error: action.message, missing: action.missing };
      return { ...state, dirs: { ...state.dirs, [action.path]: failed } };
    }
    case 'toggled': {
      const expanded = new Set(state.expanded);
      if (!expanded.delete(action.path)) expanded.add(action.path);
      return { ...state, expanded };
    }
    case 'revealed':
      return withExpanded(state, ancestorsOf(action.path));
    case 'expanded':
      return withExpanded(state, [...ancestorsOf(action.path), action.path]);
    case 'collapsed': {
      if (!state.expanded.has(action.path)) return state;
      const expanded = new Set(state.expanded);
      expanded.delete(action.path);
      return { ...state, expanded };
    }
    case 'collapsed-all':
      return state.expanded.size === 0 ? state : { ...state, expanded: new Set() };
    case 'pruned': {
      const visible = new Set(visibleDirectories(state));
      return withoutCached(state, (path) => !visible.has(path));
    }
    case 'removed': {
      if (action.path === ROOT) return state;
      const pruned = withoutCached(state, (path) => isWithin(action.path, path));
      const expanded = [...state.expanded].filter((path) => !isWithin(action.path, path));
      return expanded.length === state.expanded.size ? pruned : { ...pruned, expanded: new Set(expanded) };
    }
  }
}

/** `path` (sous `base`) appartient-il à l'un des sous-dossiers directs encore listés ? */
function isWithinAny(listed: ReadonlySet<string>, path: string, base: string): boolean {
  const rest = base === ROOT ? path : path.slice(base.length + 1);
  const first = rest.split('/')[0] ?? '';
  return listed.has(base === ROOT ? first : `${base}/${first}`);
}

/* ── Fichiers supprimés ───────────────────────────────────────────────────────────────── */

/**
 * Fichiers supprimés (d'après git) à faire réapparaître dans l'arbre comme « fantômes »,
 * rangés par dossier parent. Les dossiers qui n'existent plus sont reconstitués aussi.
 */
export interface GhostIndex {
  files: ReadonlyMap<string, readonly string[]>;
  directories: ReadonlyMap<string, readonly string[]>;
}

export const NO_GHOSTS: GhostIndex = { files: new Map(), directories: new Map() };

export function buildGhostIndex(deleted: readonly string[]): GhostIndex {
  if (deleted.length === 0) return NO_GHOSTS;
  const files = new Map<string, string[]>();
  const directories = new Map<string, string[]>();
  const push = (map: Map<string, string[]>, parent: string, path: string): void => {
    const list = map.get(parent);
    if (!list) map.set(parent, [path]);
    else if (!list.includes(path)) list.push(path);
  };
  for (const path of deleted) {
    if (path.length === 0 || isHiddenPath(path)) continue;
    push(files, dirname(path), path);
    for (const ancestor of ancestorsOf(path)) push(directories, dirname(ancestor), ancestor);
  }
  return { files, directories };
}

interface Child extends FsEntry {
  ghost: boolean;
}

function childrenOf(path: string, entries: readonly FsEntry[], ghosts: GhostIndex): Child[] {
  const children: Child[] = entries.map((entry) => ({ path: entry.path, type: entry.type, ghost: false }));
  const ghostFiles = ghosts.files.get(path);
  const ghostDirectories = ghosts.directories.get(path);
  if (!ghostFiles && !ghostDirectories) return children;
  const present = new Set(entries.map((entry) => entry.path));
  let added = false;
  for (const ghost of ghostDirectories ?? []) {
    if (present.has(ghost)) continue;
    children.push({ path: ghost, type: 'directory', ghost: true });
    added = true;
  }
  for (const ghost of ghostFiles ?? []) {
    if (present.has(ghost)) continue;
    children.push({ path: ghost, type: 'file', ghost: true });
    added = true;
  }
  return added ? children.sort(compareEntries) : children;
}

/* ── Mise à plat ──────────────────────────────────────────────────────────────────────── */

export interface EntryRow {
  kind: 'entry';
  /** Identifiant de la ligne : le chemin de l'entrée. */
  id: string;
  path: string;
  name: string;
  type: 'file' | 'directory';
  /** 0 pour les enfants directs de la racine. */
  depth: number;
  parent: string;
  /** Rang dans la fratrie (à partir de 1) et taille de la fratrie. */
  position: number;
  setSize: number;
  /** Dossier déplié. Toujours faux pour un fichier. */
  expanded: boolean;
  /** Dossier déplié dont la liste n'est pas encore arrivée. */
  busy: boolean;
  /** Fichier ou dossier supprimé, reconstitué d'après git. */
  ghost: boolean;
}

export type NoteKind = 'loading' | 'empty' | 'error' | 'more';

/** Ligne d'information sous un dossier déplié : lecture en cours, dossier vide, échec, liste abrégée. */
export interface NoteRow {
  kind: 'note';
  id: string;
  note: NoteKind;
  depth: number;
  /** Dossier auquel la note se rapporte. */
  parent: string;
  /** Message de l'erreur (`error`). */
  message?: string;
  /** Nombre d'entrées non affichées (`more`). */
  hidden?: number;
}

export type TreeRow = EntryRow | NoteRow;

/** Un chemin relatif ne commence jamais par « / » : l'identifiant d'une note ne peut pas en croiser un. */
export function noteID(note: NoteKind, parent: string): string {
  return `/${note}/${parent}`;
}

/**
 * Lignes visibles de l'arbre, dans l'ordre d'affichage. L'état de la racine elle-même
 * (lecture, erreur, vide) n'est pas une ligne : c'est à la vue de le montrer en grand.
 */
export function flattenTree(state: TreeState, ghosts: GhostIndex = NO_GHOSTS): TreeRow[] {
  const rows: TreeRow[] = [];

  const walk = (path: string, depth: number, ghost: boolean): void => {
    const note = (kind: NoteKind, extra: Partial<NoteRow> = {}): void => {
      if (depth > 0) rows.push({ kind: 'note', id: noteID(kind, path), note: kind, depth, parent: path, ...extra });
    };
    // Un dossier fantôme n'existe plus sur le disque : ses enfants ne viennent que de git.
    const node = ghost ? undefined : state.dirs[path];
    if (!ghost) {
      if (!node || node.status === 'loading') return note('loading');
      if (node.status === 'error') return note('error', { message: node.error });
    }
    const children = childrenOf(path, node?.entries ?? [], ghosts);
    if (children.length === 0) return note('empty');

    const shown = children.length > MAX_CHILDREN ? children.slice(0, MAX_CHILDREN) : children;
    shown.forEach((child, index) => {
      const expanded = child.type === 'directory' && state.expanded.has(child.path);
      const childNode = state.dirs[child.path];
      rows.push({
        kind: 'entry',
        id: child.path,
        path: child.path,
        name: basename(child.path),
        type: child.type,
        depth,
        parent: path,
        position: index + 1,
        setSize: children.length,
        expanded,
        busy: expanded && !child.ghost && (!childNode || childNode.status === 'loading'),
        ghost: child.ghost,
      });
      if (expanded) walk(child.path, depth + 1, child.ghost);
    });
    if (shown.length < children.length) {
      // Cette note-ci s'affiche aussi à la racine : elle fait partie de la liste.
      rows.push({
        kind: 'note',
        id: noteID('more', path),
        note: 'more',
        depth,
        parent: path,
        hidden: children.length - shown.length,
      });
    }
  };

  walk(ROOT, 0, false);
  return rows;
}

/* ── Navigation au clavier ────────────────────────────────────────────────────────────── */

/** Une ligne que le clavier peut atteindre : une entrée, ou un échec (pour réessayer). */
export function isNavigable(row: TreeRow): boolean {
  return row.kind === 'entry' || row.note === 'error';
}

/** Ligne atteignable suivante (`+1`) ou précédente (`-1`) ; `from` s'il n'y en a pas. */
export function stepRow(rows: readonly TreeRow[], from: number, delta: 1 | -1): number {
  for (let index = from + delta; index >= 0 && index < rows.length; index += delta) {
    const row = rows[index];
    if (row && isNavigable(row)) return index;
  }
  return from;
}

/** Première (`first`) ou dernière (`last`) ligne atteignable ; -1 si l'arbre est vide. */
export function edgeRow(rows: readonly TreeRow[], edge: 'first' | 'last'): number {
  if (edge === 'first') return rows.findIndex(isNavigable);
  return rows.findLastIndex(isNavigable);
}

/** Ligne du dossier parent ; -1 pour un enfant direct de la racine. */
export function parentRow(rows: readonly TreeRow[], index: number): number {
  const row = rows[index];
  if (!row || row.parent === ROOT) return -1;
  // Le parent est toujours au-dessus : on remonte jusqu'à lui.
  for (let candidate = index - 1; candidate >= 0; candidate -= 1) {
    const other = rows[candidate];
    if (other?.kind === 'entry' && other.path === row.parent) return candidate;
  }
  return -1;
}

/**
 * Saisie rapide : première entrée dont le nom commence par `prefix`, en cherchant après la
 * ligne courante puis en repartant du haut. Une seule lettre passe à l'entrée suivante
 * (répéter « s » fait défiler les noms en s) ; un préfixe plus long peut rester sur place.
 */
export function typeAheadRow(rows: readonly TreeRow[], from: number, prefix: string): number {
  const needle = prefix.toLocaleLowerCase('fr');
  if (needle.length === 0 || rows.length === 0) return -1;
  const start = needle.length === 1 ? from + 1 : Math.max(from, 0);
  for (let offset = 0; offset < rows.length; offset += 1) {
    const index = (start + offset + rows.length) % rows.length;
    const row = rows[index];
    if (row?.kind === 'entry' && row.name.toLocaleLowerCase('fr').startsWith(needle)) return index;
  }
  return -1;
}
