/**
 * Arborescence des conversations : les conversations de premier niveau, chacune avec ses
 * sous-conversations (celles des sous-agents, reliées par `parentID`), puis le filtrage
 * par projet et par recherche. Logique pure.
 */
import type { Project, ProjectID, SessionID, SessionInfo } from '@/api/types';
import { matchRanges } from '@/features/sessions/session-search';
import { samePath } from '@/lib/path';

export const UNTITLED = 'Conversation sans titre';

/** Titre à afficher : celui de la conversation, ou la mention « sans titre ». */
export function sessionTitle(session: Pick<SessionInfo, 'title'>): string {
  const title = session.title?.trim();
  return title ? title : UNTITLED;
}

export interface SessionNode {
  session: SessionInfo;
  /** Sous-conversations, de la plus ancienne à la plus récente (l'ordre où l'agent les a lancées). */
  children: SessionNode[];
  /** Vrai si la recherche a trouvé une sous-conversation : la branche s'ouvre d'elle-même. */
  matchBelow: boolean;
  /** Dernière activité de toute la branche : une copie récente fait remonter sa source. */
  activity: number;
}

/**
 * Conversation dont celle-ci est la copie. Le serveur ne relie pas une duplication par
 * `parentID` (réservé aux sous-agents) mais par `fork.sessionID`, que le type partagé ne
 * décrit pas encore : la valeur est donc vérifiée ici.
 */
export function forkSourceOf(session: SessionInfo): SessionID | null {
  const fork: unknown = (session as SessionInfo & { fork?: unknown }).fork;
  if (typeof fork !== 'object' || fork === null || !('sessionID' in fork)) return null;
  return typeof fork.sessionID === 'string' && fork.sessionID.length > 0 ? fork.sessionID : null;
}

/**
 * Ligne sous laquelle la conversation se range : son parent (sous-agent), sinon la
 * conversation qu'elle duplique, tant que celle-ci est là et non archivée. Une copie dont
 * la source a disparu redevient une conversation de premier niveau.
 */
export function treeParentOf(session: SessionInfo, sessions: ReadonlyMap<SessionID, SessionInfo>): SessionID | null {
  if (session.parentID) return session.parentID;
  const source = forkSourceOf(session);
  if (source === null || source === session.id) return null;
  const original = sessions.get(source);
  return original && !original.time.archived ? source : null;
}

/**
 * Réunit les conversations du store et celles lues à part. À version égale le store gagne
 * (il applique les événements en direct) ; sinon la plus récemment modifiée l'emporte.
 */
export function mergeSessions(
  primary: Readonly<Record<SessionID, SessionInfo>>,
  extra: Readonly<Record<SessionID, SessionInfo>>,
): Map<SessionID, SessionInfo> {
  const merged = new Map<SessionID, SessionInfo>(Object.entries(extra));
  for (const [id, session] of Object.entries(primary)) {
    const other = merged.get(id);
    if (!other || session.time.updated >= other.time.updated) merged.set(id, session);
  }
  return merged;
}

/**
 * Construit l'arborescence : sous chaque conversation, ses sous-agents et ses copies, par
 * date de création ; les racines par dernière activité de leur branche, décroissante. Les
 * conversations archivées, et tout ce qui n'est plus rattaché à une racine visible, n'y
 * figurent pas.
 */
export function buildForest(sessions: ReadonlyMap<SessionID, SessionInfo>): SessionNode[] {
  const childrenOf = new Map<SessionID, SessionInfo[]>();
  const roots: SessionInfo[] = [];
  for (const session of sessions.values()) {
    if (session.time.archived) continue;
    const parentID = treeParentOf(session, sessions);
    if (!parentID) {
      roots.push(session);
      continue;
    }
    const siblings = childrenOf.get(parentID);
    if (siblings) siblings.push(session);
    else childrenOf.set(parentID, [session]);
  }

  // Partir des racines écarte d'office les boucles de parenté : elles n'ont pas de racine.
  const grow = (session: SessionInfo): SessionNode => {
    const children = (childrenOf.get(session.id) ?? [])
      .sort((a, b) => a.time.created - b.time.created || a.id.localeCompare(b.id))
      .map(grow);
    const activity = children.reduce((latest, child) => Math.max(latest, child.activity), session.time.updated);
    return { session, children, matchBelow: false, activity };
  };
  return roots
    .map(grow)
    .sort((a, b) => b.activity - a.activity || b.session.id.localeCompare(a.session.id));
}

/** Périmètre « Ce projet » : le projet du dossier courant s'il est connu, sinon ce dossier seul. */
export interface SessionScope {
  directory: string;
  projectID: ProjectID | null;
}

/** Périmètre d'un dossier : avec son projet si le serveur en connaît un à cette adresse. */
export function scopeOf(directory: string, projects: readonly Pick<Project, 'id' | 'canonical'>[]): SessionScope {
  return { directory, projectID: projects.find((project) => samePath(project.canonical, directory))?.id ?? null };
}

/** Une conversation appartient-elle au périmètre ? `null` : tous les projets. */
export function inScope(session: SessionInfo, scope: SessionScope | null): boolean {
  if (!scope) return true;
  if (scope.projectID !== null && session.projectID === scope.projectID) return true;
  return samePath(session.location.directory, scope.directory);
}

function pruneToMatches(node: SessionNode, tokens: readonly string[]): SessionNode | null {
  const matching = node.children
    .map((child) => pruneToMatches(child, tokens))
    .filter((child): child is SessionNode => child !== null);
  if (matching.length > 0) return { ...node, children: matching, matchBelow: true };
  // Trouvée par son propre titre : ses sous-conversations restent consultables.
  if (matchRanges(sessionTitle(node.session), tokens) !== null) return { ...node, matchBelow: false };
  return null;
}

/**
 * Garde les racines du périmètre (leurs sous-conversations les suivent) puis, s'il y a une
 * recherche, les seules branches dont un titre contient tous les mots.
 */
export function filterForest(
  forest: readonly SessionNode[],
  filter: { scope: SessionScope | null; tokens: readonly string[] },
): SessionNode[] {
  const scoped = forest.filter((node) => inScope(node.session, filter.scope));
  if (filter.tokens.length === 0) return scoped;
  return scoped
    .map((node) => pruneToMatches(node, filter.tokens))
    .filter((node): node is SessionNode => node !== null);
}

/** Parents successifs d'une conversation, du plus proche à la racine. */
export function ancestorsOf(sessions: ReadonlyMap<SessionID, SessionInfo>, id: SessionID): SessionID[] {
  const chain: SessionID[] = [];
  const seen = new Set<SessionID>([id]);
  let parentID = sessions.get(id)?.parentID;
  while (parentID && !seen.has(parentID)) {
    chain.push(parentID);
    seen.add(parentID);
    parentID = sessions.get(parentID)?.parentID;
  }
  return chain;
}

/**
 * Lignes à déplier pour montrer une conversation : ses parents et les conversations
 * qu'elle duplique, de la plus proche à la racine. (`ancestorsOf` ne suit que `parentID`,
 * le lien que le serveur suit quand il supprime.)
 */
export function branchAncestorsOf(sessions: ReadonlyMap<SessionID, SessionInfo>, id: SessionID): SessionID[] {
  const chain: SessionID[] = [];
  const seen = new Set<SessionID>([id]);
  let current = sessions.get(id);
  let parentID = current ? treeParentOf(current, sessions) : null;
  while (parentID && !seen.has(parentID)) {
    chain.push(parentID);
    seen.add(parentID);
    current = sessions.get(parentID);
    parentID = current ? treeParentOf(current, sessions) : null;
  }
  return chain;
}

/**
 * Sous-conversations que la suppression de `id` emporte : celles de ses sous-agents.
 * Ses copies sont des conversations à part entière et lui survivent.
 */
export function ownedChildCount(sessions: ReadonlyMap<SessionID, SessionInfo>, id: SessionID): number {
  let count = 0;
  for (const session of sessions.values()) if (session.parentID === id && !session.time.archived) count += 1;
  return count;
}

/** Premier parent de la chaîne qu'on ne connaît pas encore, s'il y en a un. */
export function missingAncestor(sessions: ReadonlyMap<SessionID, SessionInfo>, id: SessionID): SessionID | null {
  const last = ancestorsOf(sessions, id).at(-1);
  return last !== undefined && !sessions.has(last) ? last : null;
}

/** Identifiants de toutes les sous-conversations d'un nœud, à tous les niveaux. */
export function descendantIDs(node: SessionNode): SessionID[] {
  return node.children.flatMap((child) => [child.session.id, ...descendantIDs(child)]);
}
