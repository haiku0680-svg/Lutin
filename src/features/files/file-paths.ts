/**
 * Résolution des chemins de l'onglet Fichiers. Dans tout le dossier de la fonctionnalité, un
 * fichier est désigné par son chemin relatif au projet, séparé par des `/`, sans `/` final ;
 * la racine du projet est la chaîne vide. Ce fichier traduit vers cette forme tout ce qui
 * arrive d'ailleurs (lien d'un message, événement du serveur, lien d'un document Markdown).
 */
import { dirname, joinPath, normalizePath, relativeTo } from '@/lib/path';

/** Chemin de la racine du projet. */
export const ROOT = '';

const ABSOLUTE = /^(?:[A-Za-z]:\/|\/)/;
const DRIVE_ROOT = /^[A-Za-z]:\/$/;
/** `fichier.ts:12` ou `fichier.ts:12:5` (ligne, colonne), comme dans une trace d'erreur. */
const LINE_SUFFIX = /^(.+?):(\d+)(?::\d+)?$/;
/** `fichier.ts#L12` ou `#L12-L20`, comme dans un lien vers une forge. */
const LINE_FRAGMENT = /^L(\d+)(?:-L?\d+)?$/;
const EXTERNAL_LINK = /^(?:https?:|mailto:)/i;

/** Dossiers parents d'un chemin relatif, du plus proche de la racine au plus profond. */
export function ancestorsOf(path: string): string[] {
  const result: string[] = [];
  for (let parent = dirname(path); parent !== ROOT; parent = dirname(parent)) result.unshift(parent);
  return result;
}

/** `path` est-il `parent` ou un de ses descendants ? Tout est dans la racine. */
export function isWithin(parent: string, path: string): boolean {
  return parent === ROOT || path === parent || path.startsWith(`${parent}/`);
}

/**
 * Résout les segments `.` et `..` d'un chemin déjà séparé par des `/`. Renvoie `null` si le
 * chemin remonte au-dessus de son point de départ (racine du disque ou du projet).
 */
export function collapseDots(path: string): string | null {
  const prefix = /^(?:[A-Za-z]:\/|\/\/|\/)/.exec(path)?.[0] ?? '';
  const kept: string[] = [];
  for (const segment of path.slice(prefix.length).split('/')) {
    if (segment === '' || segment === '.') continue;
    if (segment === '..') {
      if (kept.length === 0) return null;
      kept.pop();
    } else {
      kept.push(segment);
    }
  }
  return prefix + kept.join('/');
}

function decode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    // Séquence « % » invalide : ce n'était pas un encodage d'URL, le texte vaut tel quel.
    return text;
  }
}

/** `file:///C:/a/b` → `C:/a/b`, `file:///home/a` → `/home/a`, `file://serveur/p` → `//serveur/p`. */
function fromFileUri(uri: string): string {
  const rest = decode(uri.slice('file:'.length));
  if (/^\/\/\/[A-Za-z]:/.test(rest)) return rest.slice(3);
  if (rest.startsWith('///')) return rest.slice(2);
  return rest;
}

export type FocusTarget =
  | {
      ok: true;
      /** Chemin relatif au projet ; vide pour le projet lui-même. */
      path: string;
      line?: number;
      /** Le chemin reçu se terminait par un séparateur : c'est un dossier. */
      directory: boolean;
    }
  | {
      ok: false;
      /** `outside` : le chemin existe peut-être, mais hors du projet ouvert. */
      reason: 'outside' | 'empty';
      /** Chemin à montrer à l'utilisateur dans le message. */
      display: string;
    };

/**
 * Traduit un chemin demandé par une autre fonctionnalité (relatif au projet ou absolu, avec
 * ou sans numéro de ligne accolé) en chemin relatif au projet.
 */
export function resolveFocusPath(directory: string, rawPath: string, line?: number): FocusTarget {
  let text = rawPath.trim();
  if (text.length === 0) return { ok: false, reason: 'empty', display: '' };
  if (/^file:/i.test(text)) text = fromFileUri(text);

  let foundLine: number | undefined;
  const hash = text.lastIndexOf('#');
  const fragment = hash === -1 ? null : LINE_FRAGMENT.exec(text.slice(hash + 1));
  if (fragment) {
    foundLine = Number(fragment[1]);
    text = text.slice(0, hash);
  } else {
    const suffix = LINE_SUFFIX.exec(text);
    // « C:12 » serait un lecteur suivi d'un nom, pas un fichier « C » à la ligne 12.
    if (suffix?.[1] && !/^[A-Za-z]$/.test(suffix[1])) {
      foundLine = Number(suffix[2]);
      text = suffix[1];
    }
  }

  const unified = text.replace(/\\/g, '/');
  const directoryHint = unified.length > 1 && unified.endsWith('/') && !DRIVE_ROOT.test(unified);
  const display = normalizePath(unified);
  const wantedLine = line ?? foundLine;
  const target = (path: string): FocusTarget => ({
    ok: true,
    path,
    ...(wantedLine !== undefined && wantedLine >= 1 ? { line: Math.floor(wantedLine) } : {}),
    directory: directoryHint || path === ROOT,
  });

  if (ABSOLUTE.test(unified)) {
    const collapsed = collapseDots(unified);
    if (collapsed === null) return { ok: false, reason: 'outside', display };
    const relative = relativeTo(directory, collapsed);
    if (relative === '.') return target(ROOT);
    if (ABSOLUTE.test(relative)) return { ok: false, reason: 'outside', display };
    return target(relative);
  }

  const collapsed = collapseDots(unified);
  if (collapsed === null) return { ok: false, reason: 'outside', display };
  return target(collapsed);
}

export type LinkTarget = { kind: 'external' } | { kind: 'none' } | { kind: 'path'; path: string; line?: number };

/**
 * Cible d'un lien cliqué dans un document Markdown du projet : un lien relatif se résout
 * par rapport au dossier du document (et non à la racine, comme dans un message).
 */
export function resolveDocumentLink(directory: string, fromFile: string, href: string): LinkTarget {
  const trimmed = href.trim();
  if (EXTERNAL_LINK.test(trimmed)) return { kind: 'external' };
  if (trimmed.length === 0 || trimmed.startsWith('#')) return { kind: 'none' };

  let text = trimmed.replace(/\\/g, '/');
  let line: number | undefined;
  const hash = text.indexOf('#');
  if (hash !== -1) {
    const fragment = LINE_FRAGMENT.exec(text.slice(hash + 1));
    if (fragment) line = Number(fragment[1]);
    text = text.slice(0, hash);
  }
  const question = text.indexOf('?');
  if (question !== -1) text = text.slice(0, question);
  if (text.length === 0) return { kind: 'none' };

  const absolute = (path: string): LinkTarget => {
    const target = resolveFocusPath(directory, path, line);
    return target.ok ? { kind: 'path', path: target.path, ...(target.line ? { line: target.line } : {}) } : { kind: 'none' };
  };
  // Une adresse `file:` est décodée par `resolveFocusPath` : la décoder ici le ferait deux fois.
  if (/^file:/i.test(text)) return absolute(text);
  text = decode(text);
  if (/^[A-Za-z]:\//.test(text)) return absolute(text);
  // Tout autre schéma (ftp:, javascript:…) n'a rien à faire dans l'aperçu.
  if (/^[a-z][a-z0-9+.-]*:/i.test(text)) return { kind: 'none' };

  // Un « / » initial part de la racine du projet, comme sur une forge.
  const base = text.startsWith('/') ? ROOT : dirname(fromFile);
  const collapsed = collapseDots(joinPath(base, text.replace(/^\/+/, '')));
  if (collapsed === null) return { kind: 'none' };
  return { kind: 'path', path: collapsed, ...(line !== undefined && line >= 1 ? { line } : {}) };
}

/**
 * Chemin relatif au projet du fichier signalé par un événement `filesystem.changed`, ou
 * `null` s'il est hors du projet. Le serveur peut donner un chemin absolu ou relatif au
 * dossier de l'événement.
 */
export function changedPath(directory: string, file: string, eventDirectory?: string): string | null {
  const unified = file.replace(/\\/g, '/');
  if (unified.length === 0) return null;
  const absolute = ABSOLUTE.test(unified) ? unified : joinPath(eventDirectory ?? directory, unified);
  const collapsed = collapseDots(absolute);
  if (collapsed === null) return null;
  const relative = relativeTo(directory, collapsed);
  if (relative === '.') return ROOT;
  return ABSOLUTE.test(relative) ? null : relative;
}

/**
 * Chemin absolu d'un fichier du projet, avec les séparateurs du dossier d'origine : le
 * gestionnaire de fichiers de Windows et un terminal attendent des `\`.
 */
export function nativePath(directory: string, relative: string): string {
  const windows = directory.includes('\\');
  const separator = windows ? '\\' : '/';
  const base = directory.length > 1 && !/^[A-Za-z]:[\\/]$/.test(directory) ? directory.replace(/[\\/]+$/, '') : directory;
  if (relative === ROOT) return base;
  const tail = windows ? relative.replace(/\//g, '\\') : relative;
  return base.endsWith(separator) ? `${base}${tail}` : `${base}${separator}${tail}`;
}

export interface PathSegment {
  name: string;
  /** Chemin cumulé jusqu'à ce segment compris. */
  path: string;
}

/** Segments d'un chemin relatif pour le fil d'Ariane : `a/b/c.ts` → a, a/b, a/b/c.ts. */
export function pathSegments(path: string): PathSegment[] {
  const segments: PathSegment[] = [];
  let current = '';
  for (const name of path.split('/')) {
    if (name.length === 0) continue;
    current = current ? `${current}/${name}` : name;
    segments.push({ name, path: current });
  }
  return segments;
}
