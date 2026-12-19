/**
 * Quels événements du serveur rendent les modifications affichées périmées ?
 *
 * Le tri se fait ici, en fonction pure, pour ne recharger que lorsque c'est utile : un
 * rechargement inutile coûte un `git diff` au serveur.
 */
import type { EventOf } from '@/api/types';
import { normalizePath, samePath } from '@/lib/path';

/** D'où viennent les modifications affichées : la conversation, ou le dépôt git (trois vues). */
export type DiffSource = 'session' | 'working' | 'branch' | 'committed';

/** Événements écoutés par le panneau. Constante stable, comme l'exige `useServerEvent`. */
export const REFRESH_EVENTS = [
  // Un nouveau tour commence : « le dernier tour » ne désigne plus le même.
  'session.execution.started',
  'session.step.ended',
  'session.step.failed',
  'session.execution.succeeded',
  'session.execution.failed',
  'session.execution.interrupted',
  'session.shell.ended',
  'session.revert.staged',
  'session.revert.cleared',
  'session.revert.committed',
  'filesystem.changed',
  'vcs.branch.updated',
] as const;

export type RefreshEvent = EventOf<(typeof REFRESH_EVENTS)[number]>;

export interface RefreshContext {
  source: DiffSource;
  /** Conversation affichée, s'il y en a une. */
  sessionID: string | null;
  directory: string;
  /** L'agent de cette conversation est en train de travailler. */
  busy: boolean;
}

// Dans `.git`, seuls ces fichiers disent qu'un commit ou une branche a changé. Le reste
// (index, verrous, objets) bouge à chaque commande git, y compris celles que le serveur
// lance pour nous répondre : y réagir ferait tourner le panneau en boucle.
const GIT_REFERENCES = /^(HEAD|packed-refs|refs\/.+)$/;

/** Un changement de ce fichier peut-il modifier un diff git ? */
export function affectsRepository(file: string): boolean {
  const path = normalizePath(file);
  const marker = path.lastIndexOf('/.git/');
  const start = marker !== -1 ? marker + '/.git/'.length : path.startsWith('.git/') ? '.git/'.length : -1;
  if (start === -1) return path !== '.git' && !path.endsWith('/.git');
  return GIT_REFERENCES.test(path.slice(start));
}

/** L'événement justifie-t-il de recharger les modifications affichées ? */
export function shouldRefresh(event: RefreshEvent, context: RefreshContext): boolean {
  // Les événements d'un autre projet ouvert sur le même serveur ne nous concernent pas.
  if (event.location && !samePath(event.location.directory, context.directory)) return false;
  const repository = context.source !== 'session';
  switch (event.type) {
    case 'vcs.branch.updated':
      return repository;
    case 'session.execution.started':
      // Rien n'a encore été écrit : seul change ce que « le dernier tour » désigne.
      return !repository && event.data.sessionID === context.sessionID;
    case 'filesystem.changed':
      // Un tour terminé se compare entre deux instantanés figés : le disque n'y change
      // plus rien. Seul un tour en cours se mesure à la copie de travail.
      return repository ? affectsRepository(event.data.file) : context.busy && affectsRepository(event.data.file);
    default:
      // Côté dépôt, n'importe quel agent du dossier peut avoir écrit ; côté conversation,
      // seule la sienne compte.
      return repository || event.data.sessionID === context.sessionID;
  }
}
