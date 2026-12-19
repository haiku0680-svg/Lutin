/**
 * De l'arborescence aux lignes affichées : regroupement par jour, mise à plat selon les
 * branches dépliées, et déplacements au clavier dans la liste obtenue. Logique pure.
 */
import type { SessionID, SessionInfo } from '@/api/types';
import type { DayBucket } from '@/features/sessions/session-labels';
import { foldText } from '@/features/sessions/session-search';
import { descendantIDs, sessionTitle, type SessionNode } from '@/features/sessions/session-tree';
import { dayBucket } from '@/lib/format';

/** Filets d'arborescence d'une ligne : un caractère par niveau au-delà du premier. */
export const GUIDE = { pipe: '│', tee: '├', elbow: '└', none: ' ' } as const;

export interface SessionRowModel {
  id: SessionID;
  session: SessionInfo;
  /** Ligne parente ; `null` pour une conversation de premier niveau. */
  parentID: SessionID | null;
  /** 1 pour une conversation de premier niveau. */
  level: number;
  /** Rang parmi ses sœurs (dans son groupe de jours pour le premier niveau), à partir de 1. */
  posInSet: number;
  setSize: number;
  childCount: number;
  /** `null` : pas de sous-conversation, rien à déplier. */
  expanded: boolean | null;
  /** Voir {@link GUIDE} : « │└ » = un filet qui continue, puis le coude de la dernière sœur. */
  guides: string;
  /** Sous-conversations que le repli masque, séparées par des virgules ; vide si aucune. */
  hidden: string;
  bucket: DayBucket;
}

export interface SessionGroup {
  bucket: DayBucket;
  /** Nombre de conversations de premier niveau du groupe. */
  count: number;
  rows: SessionRowModel[];
}

/** Ce que l'utilisateur a déplié, et ce qu'il a replié parmi les branches ouvertes par la recherche. */
export interface Expansion {
  expanded: ReadonlySet<SessionID>;
  collapsedMatches: ReadonlySet<SessionID>;
}

export const NO_EXPANSION: Expansion = { expanded: new Set(), collapsedMatches: new Set() };

/** Une branche ouverte par la recherche le reste tant que l'utilisateur ne la replie pas. */
export function isExpanded(node: SessionNode, expansion: Expansion): boolean {
  const id = node.session.id;
  return node.matchBelow ? !expansion.collapsedMatches.has(id) : expansion.expanded.has(id);
}

function withMember(set: ReadonlySet<SessionID>, id: SessionID, present: boolean): ReadonlySet<SessionID> {
  if (set.has(id) === present) return set;
  const next = new Set(set);
  if (present) next.add(id);
  else next.delete(id);
  return next;
}

/**
 * Déplie ou replie une branche à la demande de l'utilisateur. Son choix vaut avec ou sans
 * recherche ; le même objet est rendu si rien ne change.
 */
export function setBranchOpen(expansion: Expansion, id: SessionID, open: boolean): Expansion {
  const expanded = withMember(expansion.expanded, id, open);
  const collapsedMatches = withMember(expansion.collapsedMatches, id, !open);
  if (expanded === expansion.expanded && collapsedMatches === expansion.collapsedMatches) return expansion;
  return { expanded, collapsedMatches };
}

/** Déplie toutes les branches données : les parents d'une conversation qu'on veut montrer. */
export function revealBranches(expansion: Expansion, ids: readonly SessionID[]): Expansion {
  return ids.reduce((current, id) => setBranchOpen(current, id, true), expansion);
}

/** Nouvelle recherche : les branches qu'elle trouve s'ouvrent, même repliées auparavant. */
export function reopenMatches(expansion: Expansion): Expansion {
  return expansion.collapsedMatches.size === 0 ? expansion : { ...expansion, collapsedMatches: new Set() };
}

const BUCKET_ORDER: readonly DayBucket[] = ['today', 'yesterday', 'week', 'older'];

/**
 * Regroupe les racines par jour de dernière activité et met chaque branche à plat. Les
 * groupes vides sont omis ; l'ordre des racines est conservé.
 */
export function groupRows(forest: readonly SessionNode[], expansion: Expansion, now: number): SessionGroup[] {
  const byBucket = new Map<DayBucket, SessionNode[]>();
  for (const node of forest) {
    const bucket = dayBucket(node.activity, now);
    const list = byBucket.get(bucket);
    if (list) list.push(node);
    else byBucket.set(bucket, [node]);
  }

  const groups: SessionGroup[] = [];
  for (const bucket of BUCKET_ORDER) {
    const roots = byBucket.get(bucket);
    if (!roots) continue;
    const rows: SessionRowModel[] = [];

    const walk = (siblings: readonly SessionNode[], parentID: SessionID | null, level: number, trail: string): void => {
      siblings.forEach((node, index) => {
        const last = index === siblings.length - 1;
        const hasChildren = node.children.length > 0;
        const open = hasChildren && isExpanded(node, expansion);
        rows.push({
          id: node.session.id,
          session: node.session,
          parentID,
          level,
          posInSet: index + 1,
          setSize: siblings.length,
          childCount: node.children.length,
          expanded: hasChildren ? open : null,
          guides: level === 1 ? '' : trail + (last ? GUIDE.elbow : GUIDE.tee),
          hidden: hasChildren && !open ? descendantIDs(node).join(',') : '',
          bucket,
        });
        if (open) walk(node.children, node.session.id, level + 1, level === 1 ? '' : trail + (last ? GUIDE.none : GUIDE.pipe));
      });
    };

    walk(roots, null, 1, '');
    groups.push({ bucket, count: roots.length, rows });
  }
  return groups;
}

/** Deux lignes s'affichent-elles à l'identique ? (Évite de redessiner celles qui n'ont pas changé.) */
export function sameRow(a: SessionRowModel, b: SessionRowModel): boolean {
  const keys = Object.keys(a) as (keyof SessionRowModel)[];
  return keys.every((key) => a[key] === b[key]);
}

export type TreeKey = 'ArrowDown' | 'ArrowUp' | 'Home' | 'End' | 'ArrowRight' | 'ArrowLeft';

export type TreeMove = { kind: 'focus' | 'expand' | 'collapse'; id: SessionID };

/** Effet d'une touche de déplacement depuis la ligne `currentID` ; `null` : rien à faire. */
export function treeMove(rows: readonly SessionRowModel[], currentID: SessionID | null, key: TreeKey): TreeMove | null {
  const first = rows[0];
  const last = rows[rows.length - 1];
  if (!first || !last) return null;
  const index = currentID === null ? -1 : rows.findIndex((row) => row.id === currentID);
  const current = rows[index];

  if (key === 'Home') return { kind: 'focus', id: first.id };
  if (key === 'End') return { kind: 'focus', id: last.id };
  // La ligne d'où l'on part n'est plus affichée : on reprend à un bout de la liste.
  if (!current) return { kind: 'focus', id: key === 'ArrowUp' ? last.id : first.id };

  if (key === 'ArrowDown' || key === 'ArrowUp') {
    const next = rows[index + (key === 'ArrowDown' ? 1 : -1)];
    return next ? { kind: 'focus', id: next.id } : null;
  }
  if (key === 'ArrowRight') {
    if (current.expanded === false) return { kind: 'expand', id: current.id };
    const child = rows[index + 1];
    return current.expanded && child ? { kind: 'focus', id: child.id } : null;
  }
  if (current.expanded) return { kind: 'collapse', id: current.id };
  return current.parentID ? { kind: 'focus', id: current.parentID } : null;
}

/**
 * Ligne qui reçoit le focus quand `id` disparaît avec ses sous-conversations : la suivante,
 * à défaut la précédente ; `null` si la liste se vide.
 */
export function rowAfterRemoval(rows: readonly SessionRowModel[], id: SessionID): SessionID | null {
  const index = rows.findIndex((row) => row.id === id);
  const removed = rows[index];
  if (!removed) return null;
  let after = index + 1;
  while ((rows[after]?.level ?? 0) > removed.level) after += 1;
  return (rows[after] ?? rows[index - 1])?.id ?? null;
}

/** Prochaine ligne dont le titre commence par `letter`, en repartant du début après la dernière. */
export function typeaheadTarget(
  rows: readonly SessionRowModel[],
  currentID: SessionID | null,
  letter: string,
): SessionID | null {
  const wanted = foldText(letter);
  if (wanted.length === 0) return null;
  const start = rows.findIndex((row) => row.id === currentID) + 1;
  for (let offset = 0; offset < rows.length; offset += 1) {
    const row = rows[(start + offset) % rows.length];
    if (row && foldText(sessionTitle(row.session)).startsWith(wanted)) return row.id;
  }
  return null;
}
