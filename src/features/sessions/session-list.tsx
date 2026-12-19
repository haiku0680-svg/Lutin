import type { KeyboardEvent, Ref } from 'react';
import type { Project, SessionID } from '@/api/types';
import { projectLabel } from '@/features/sessions/session-labels';
import { SessionRow, type SessionRowProps } from '@/features/sessions/session-row';
import {
  treeMove,
  typeaheadTarget,
  type SessionGroup,
  type SessionRowModel,
  type TreeKey,
} from '@/features/sessions/session-rows';
import { DAY_BUCKET_LABELS, formatInteger } from '@/lib/format';
import { isEditableTarget } from '@/lib/hotkeys';

type RowHandlers = Pick<SessionRowProps, 'onOpen' | 'onToggle' | 'onMenu' | 'onRenameCommit' | 'onRenameCancel'>;

interface SessionListProps extends RowHandlers {
  ref?: Ref<HTMLDivElement>;
  groups: readonly SessionGroup[];
  /** Toutes les lignes affichées, dans l'ordre : c'est la liste que parcourt le clavier. */
  rows: readonly SessionRowModel[];
  now: number;
  activeID: SessionID | null;
  /** Ligne atteinte par Tab ; les autres se rejoignent aux flèches. */
  tabStopID: SessionID | null;
  renaming: SessionID | null;
  /** Nouveaux titres en cours d'enregistrement, affichés sans attendre le serveur. */
  pendingTitles: Readonly<Record<SessionID, string>>;
  menuID: SessionID | null;
  /** Projets connus, quand la liste en mêle plusieurs et doit les nommer ; `null` sinon. */
  projects: readonly Project[] | null;
  tokens: readonly string[];
  onFocusRow: (id: SessionID) => void;
  /** Donne le focus à une ligne et la fait défiler dans la vue. */
  onMoveFocus: (id: SessionID) => void;
  onExpand: (id: SessionID, open: boolean) => void;
  onRename: (id: SessionID) => void;
  onDelete: (id: SessionID) => void;
}

const TREE_KEYS: ReadonlySet<string> = new Set<TreeKey>(['ArrowDown', 'ArrowUp', 'Home', 'End', 'ArrowRight', 'ArrowLeft']);
const isTreeKey = (key: string): key is TreeKey => TREE_KEYS.has(key);

const rowIDOf = (target: EventTarget): SessionID | null =>
  (target instanceof Element ? target.closest<HTMLElement>('[data-session-id]')?.dataset.sessionId : undefined) ?? null;

/**
 * La liste elle-même : une arborescence groupée par jour, qui ne prend qu'un arrêt de
 * tabulation. Flèches haut/bas, Début et Fin pour se déplacer ; droite et gauche pour
 * déplier, replier ou changer de niveau ; Entrée pour ouvrir, F2 pour renommer, Suppr
 * pour supprimer ; une lettre pour sauter au prochain titre qui commence par elle.
 */
export function SessionList({
  ref,
  groups,
  rows,
  now,
  activeID,
  tabStopID,
  renaming,
  pendingTitles,
  menuID,
  projects,
  tokens,
  onFocusRow,
  onMoveFocus,
  onExpand,
  onRename,
  onDelete,
  ...handlers
}: SessionListProps) {
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    // Le champ de renommage garde ses touches ; les raccourcis à modificateur sont ceux de l'app.
    if (event.defaultPrevented || isEditableTarget(event.target)) return;
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const currentID = rowIDOf(event.target);

    if (isTreeKey(event.key)) {
      event.preventDefault();
      const move = treeMove(rows, currentID, event.key);
      if (move?.kind === 'focus') onMoveFocus(move.id);
      else if (move) onExpand(move.id, move.kind === 'expand');
      return;
    }

    // Sur un bouton de la ligne (« … », chevron), Entrée et Espace actionnent le bouton.
    if (currentID === null || !(event.target instanceof HTMLElement) || event.target.dataset.sessionId === undefined) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      handlers.onOpen(currentID);
    } else if (event.key === 'F2') {
      event.preventDefault();
      onRename(currentID);
    } else if (event.key === 'Delete') {
      event.preventDefault();
      onDelete(currentID);
    } else if (event.key.length === 1) {
      const target = typeaheadTarget(rows, currentID, event.key);
      if (target !== null) onMoveFocus(target);
    }
  };

  return (
    <div
      ref={ref}
      className="sessions-tree"
      role="tree"
      aria-label="Conversations"
      onKeyDown={onKeyDown}
      onFocus={(event) => {
        const id = rowIDOf(event.target);
        if (id !== null) onFocusRow(id);
      }}
    >
      {groups.map((group) => {
        const titleID = `sessions-group-${group.bucket}`;
        return (
          <div key={group.bucket} className="sessions-group" role="group" aria-labelledby={titleID}>
            <div className="sessions-group-title">
              <span id={titleID} className="label">
                {DAY_BUCKET_LABELS[group.bucket]}
              </span>
              <span className="sessions-group-count num" aria-hidden="true">
                {formatInteger(group.count)}
              </span>
            </div>
            {group.rows.map((row) => (
              <SessionRow
                key={row.id}
                row={row}
                now={now}
                active={row.id === activeID}
                tabStop={row.id === tabStopID}
                renaming={renaming === row.id}
                pendingTitle={pendingTitles[row.id] ?? null}
                menuOpen={menuID === row.id}
                project={projects && row.level === 1 ? projectLabel(row.session, projects) : null}
                tokens={tokens}
                {...handlers}
              />
            ))}
          </div>
        );
      })}
    </div>
  );
}
