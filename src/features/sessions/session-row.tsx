import { ChevronDown, ChevronRight, Ellipsis } from 'lucide-react';
import { memo, useMemo, useRef, type CSSProperties } from 'react';
import type { SessionID } from '@/api/types';
import { Scanner } from '@/features/lutin/scanner';
import { RenameField } from '@/features/sessions/rename-field';
import { activityTimeLabel, busyIndicator, rowState, WAITING_LABELS } from '@/features/sessions/session-labels';
import { GUIDE, sameRow, type SessionRowModel } from '@/features/sessions/session-rows';
import { matchRanges, splitByRanges } from '@/features/sessions/session-search';
import { sessionTitle } from '@/features/sessions/session-tree';
import { useHiddenUnread, useHiddenWaiting, useIsUnread, useWaitingKind } from '@/features/sessions/use-row-status';
import { formatDateTime, formatInteger, plural } from '@/lib/format';
import { isEditableTarget } from '@/lib/hotkeys';
import { useActivity, useIsBusy } from '@/state/session-store';
import { IconButton } from '@/ui/button';
import type { PopoverAnchor } from '@/ui/popover';

export interface SessionRowProps {
  row: SessionRowModel;
  /** Heure courante : les dates relatives en dépendent. */
  now: number;
  /** La conversation est celle qui est ouverte. */
  active: boolean;
  /** La ligne est l'arrêt de tabulation de la liste. */
  tabStop: boolean;
  renaming: boolean;
  /** Nouveau titre en cours d'enregistrement, montré en attendant le serveur ; `null` sinon. */
  pendingTitle: string | null;
  menuOpen: boolean;
  /** Nom du projet, quand la liste mêle plusieurs projets ; `null` sinon. */
  project: string | null;
  /** Mots de la recherche en cours, à surligner dans le titre. */
  tokens: readonly string[];
  onOpen: (id: SessionID) => void;
  onToggle: (id: SessionID) => void;
  onMenu: (id: SessionID, anchor: PopoverAnchor) => void;
  onRenameCommit: (id: SessionID, title: string, refocus: boolean) => void;
  onRenameCancel: (id: SessionID, refocus: boolean) => void;
}

const GUIDE_KINDS: Readonly<Record<string, string>> = {
  [GUIDE.pipe]: 'pipe',
  [GUIDE.tee]: 'tee',
  [GUIDE.elbow]: 'elbow',
};

const isControl = (target: EventTarget): boolean => target instanceof Element && target.closest('button, input') !== null;

function SessionRowView({
  row,
  now,
  active,
  tabStop,
  renaming,
  pendingTitle,
  menuOpen,
  project,
  tokens,
  onOpen,
  onToggle,
  onMenu,
  onRenameCommit,
  onRenameCancel,
}: SessionRowProps) {
  const { id, session } = row;
  const moreRef = useRef<HTMLButtonElement>(null);
  const waiting = useWaitingKind(id);
  const hiddenWaiting = useHiddenWaiting(row.hidden);
  const hiddenUnread = useHiddenUnread(row.hidden);
  const busy = useIsBusy(id);
  const activity = useActivity(id);
  const unread = useIsUnread(id);

  const title = pendingTitle ?? sessionTitle(session);
  const pieces = useMemo(() => splitByRanges(title, matchRanges(title, tokens) ?? []), [title, tokens]);
  const state = rowState({ waiting: waiting !== null, busy, unread });
  const indicator = state === 'busy' ? busyIndicator(activity) : null;
  const updated = session.time.updated;
  const metaID = `sessions-meta-${id}`;

  return (
    <div
      role="treeitem"
      className="sessions-row"
      data-session-id={id}
      data-active={active || undefined}
      data-state={state}
      data-menu-open={menuOpen || undefined}
      aria-label={title}
      aria-describedby={metaID}
      aria-level={row.level}
      aria-posinset={row.posInSet}
      aria-setsize={row.setSize}
      aria-expanded={row.expanded ?? undefined}
      aria-selected={active}
      tabIndex={tabStop ? 0 : -1}
      style={{ '--sessions-depth': row.level - 1 } as CSSProperties}
      onClick={(event) => {
        if (!isControl(event.target)) onOpen(id);
      }}
      onContextMenu={(event) => {
        // Dans le champ de renommage, le menu du système (coller…) garde la main.
        if (isEditableTarget(event.target)) return;
        event.preventDefault();
        // Au clic droit le menu s'ouvre sous le pointeur ; au clavier, sous le bouton « … ».
        onMenu(id, event.button === 2 || event.ctrlKey ? { x: event.clientX, y: event.clientY } : moreRef);
      }}
    >
      {[...row.guides].map((guide, column) =>
        guide === GUIDE.none ? null : (
          <span
            key={column}
            className="sessions-guide"
            data-kind={GUIDE_KINDS[guide]}
            style={{ '--sessions-column': column } as CSSProperties}
            aria-hidden="true"
          />
        ),
      )}

      <div className="sessions-row-body">
        {renaming ? (
          <RenameField
            initial={pendingTitle ?? session.title ?? ''}
            onCommit={(next, refocus) => onRenameCommit(id, next, refocus)}
            onCancel={(refocus) => onRenameCancel(id, refocus)}
          />
        ) : (
          <span
            className="sessions-row-title truncate"
            // Le titre complet reste lisible au survol quand la largeur le tronque.
            title={title}
            data-untitled={pendingTitle !== null || session.title?.trim() ? undefined : ''}
          >
            {pieces.map((piece, index) =>
              piece.match ? (
                <mark key={index} className="sessions-match">
                  {piece.text}
                </mark>
              ) : (
                piece.text
              ),
            )}
          </span>
        )}
        <span id={metaID} className="sessions-row-meta">
          {waiting ? (
            <>
              <span className="sessions-dot" data-tone="warn" aria-hidden="true" />
              <span className="sessions-row-status truncate" data-tone="warn">
                {WAITING_LABELS[waiting]}
              </span>
            </>
          ) : indicator ? (
            <>
              <Scanner size="sm" mode={indicator.mode} tone={indicator.tone} />
              <span className="sessions-row-status truncate">{indicator.label}</span>
            </>
          ) : (
            <>
              {unread ? <span className="sessions-dot" aria-hidden="true" /> : null}
              <span className="sessions-row-time" title={`Dernière activité : ${formatDateTime(updated)}`}>
                {activityTimeLabel(updated, row.bucket, now)}
              </span>
            </>
          )}
          {project ? <span className="sessions-row-project truncate">{project}</span> : null}
          {session.outcome === 'failed' && state !== 'waiting' && state !== 'busy' ? (
            <span className="sessions-row-failed">échec</span>
          ) : null}
          {unread ? <span className="sr-only">, non lue</span> : null}
          {row.childCount > 0 ? (
            <span className="sr-only">, {plural(row.childCount, 'sous-conversation')}</span>
          ) : null}
        </span>
      </div>

      {row.expanded !== null ? (
        <button
          type="button"
          className="sessions-row-toggle"
          tabIndex={-1}
          aria-label={row.expanded ? 'Replier les sous-conversations' : 'Déplier les sous-conversations'}
          title={
            hiddenWaiting
              ? `${plural(row.childCount, 'sous-conversation')}, une réponse est attendue`
              : hiddenUnread
                ? `${plural(row.childCount, 'sous-conversation')}, dont une non lue`
                : plural(row.childCount, 'sous-conversation')
          }
          data-attention={hiddenWaiting || undefined}
          onClick={() => onToggle(id)}
        >
          {/* Une question posée dans une sous-conversation repliée doit se voir sur la ligne qui la cache. */}
          {hiddenWaiting ? (
            <span className="sessions-dot" data-tone="warn" aria-hidden="true" />
          ) : hiddenUnread ? (
            <span className="sessions-dot" aria-hidden="true" />
          ) : null}
          <span className="num">{formatInteger(row.childCount)}</span>
          {row.expanded ? <ChevronDown aria-hidden="true" /> : <ChevronRight aria-hidden="true" />}
        </button>
      ) : null}
      {renaming ? null : (
        <IconButton
          ref={moreRef}
          className="sessions-row-more"
          label="Actions de la conversation"
          size="sm"
          tabIndex={-1}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          onClick={() => onMenu(id, moreRef)}
        >
          <Ellipsis />
        </IconButton>
      )}
    </div>
  );
}

function sameProps(previous: SessionRowProps, next: SessionRowProps): boolean {
  const keys = Object.keys(next) as (keyof SessionRowProps)[];
  return keys.every((key) => (key === 'row' ? sameRow(previous.row, next.row) : previous[key] === next[key]));
}

/** Une ligne de la liste : titre, moment ou état de l'agent, et ses commandes au survol. */
export const SessionRow = memo(SessionRowView, sameProps);
