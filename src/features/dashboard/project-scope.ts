/**
 * Portée des statistiques : le projet courant ou tous les projets.
 *
 * Le serveur filtre par identifiant de projet, pas par dossier : il faut donc retrouver à
 * quel projet OpenCode appartient le dossier ouvert dans Lutin.
 */
import type { Project, ProjectID, SessionInfo } from '@/api/types';
import { normalizePath, samePath } from '@/lib/path';

export type ScopeID = 'project' | 'all';

export const SCOPES: readonly { value: ScopeID; label: string }[] = [
  { value: 'project', label: 'Ce projet' },
  { value: 'all', label: 'Tous les projets' },
];

export const DEFAULT_SCOPE: ScopeID = 'project';

export function isScopeID(value: unknown): value is ScopeID {
  return value === 'project' || value === 'all';
}

function exactProject(directory: string, projects: readonly Project[]): ProjectID | null {
  const match = projects.find((project) => {
    if (samePath(project.canonical, directory)) return true;
    // La liste vient telle quelle du serveur : `sandboxes` peut manquer sur un vieux projet.
    const sandboxes: unknown = project.sandboxes;
    return Array.isArray(sandboxes) && sandboxes.some((sandbox) => typeof sandbox === 'string' && samePath(sandbox, directory));
  });
  return match?.id ?? null;
}

/**
 * Dépôt qui contient le dossier : un sous-dossier d'un dépôt git appartient au projet du
 * dépôt. Limité aux projets versionnés, sinon n'importe quel dossier serait rattaché au
 * projet « dossier personnel » qui se trouve au-dessus de lui.
 */
function enclosingRepository(directory: string, projects: readonly Project[]): ProjectID | null {
  const target = normalizePath(directory).toLowerCase();
  let best: Project | null = null;
  for (const project of projects) {
    if (!project.vcs || typeof project.canonical !== 'string') continue;
    const root = normalizePath(project.canonical).toLowerCase();
    const prefix = root.endsWith('/') ? root : `${root}/`;
    if (!target.startsWith(prefix)) continue;
    if (!best || project.canonical.length > best.canonical.length) best = project;
  }
  return best?.id ?? null;
}

/** Projet d'une conversation tenue dans ce dossier, s'il y en a une de chargée. */
export function projectIDFromSessions(
  directory: string | null,
  sessions: Readonly<Record<string, SessionInfo>>,
): ProjectID | null {
  if (!directory) return null;
  for (const session of Object.values(sessions)) {
    if (typeof session.projectID === 'string' && samePath(session.location?.directory, directory)) {
      return session.projectID;
    }
  }
  return null;
}

/**
 * Identifiant du projet auquel appartient `directory`. Dans l'ordre : le projet dont
 * c'est exactement le dossier, celui que désigne une conversation tenue dans ce dossier
 * (`fromSession`), puis le dépôt qui le contient. `null` : OpenCode ne connaît pas encore
 * ce dossier, donc aucune activité n'y a eu lieu.
 */
export function resolveProjectID(
  directory: string | null,
  projects: readonly Project[],
  fromSession: ProjectID | null = null,
): ProjectID | null {
  if (!directory) return null;
  return exactProject(directory, projects) ?? fromSession ?? enclosingRepository(directory, projects);
}
