import { Archive, CopyPlus, Download, Hash, PenLine, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { SessionID } from '@/api/types';
import { ArchiveNotice } from '@/features/sessions/archive-notice';
import { ConversationImporter } from '@/features/sessions/conversation-importer';
import { EmptyList, type EmptyKind } from '@/features/sessions/empty-list';
import { exportConversation } from '@/features/sessions/export-conversation';
import { loadScopeChoice, saveScopeChoice, type ScopeChoice } from '@/features/sessions/scope-choice';
import {
  archiveSession,
  copySessionID,
  deleteSession,
  duplicateSession,
  loadMoreSessions,
  openSession,
  renameSession,
  restoreSession,
} from '@/features/sessions/session-commands';
import { SessionHeader } from '@/features/sessions/session-header';
import { deletionWarning, quotedTitle } from '@/features/sessions/session-labels';
import { SessionList } from '@/features/sessions/session-list';
import {
  groupRows,
  NO_EXPANSION,
  reopenMatches,
  revealBranches,
  rowAfterRemoval,
  setBranchOpen,
  type Expansion,
} from '@/features/sessions/session-rows';
import { matchRanges, searchTokens } from '@/features/sessions/session-search';
import {
  ancestorsOf,
  branchAncestorsOf,
  buildForest,
  filterForest,
  mergeSessions,
  missingAncestor,
  ownedChildCount,
  scopeOf,
  sessionTitle,
} from '@/features/sessions/session-tree';
import '@/features/sessions/sessions.css';
import { densityFor } from '@/features/sessions/sidebar-density';
import { useSubSessionStore, useSubSessionSync } from '@/features/sessions/sub-sessions';
import { formatInteger, plural } from '@/lib/format';
import { useNow } from '@/lib/use-now';
import { useAppStore } from '@/state/app-store';
import { useSessionStore } from '@/state/session-store';
import { Button } from '@/ui/button';
import { ConfirmDialog } from '@/ui/dialog';
import { focusFirst } from '@/ui/layers';
import { Menu, type MenuEntry } from '@/ui/menu';
import type { PopoverAnchor } from '@/ui/popover';
import { ErrorState, LoadingState } from '@/ui/states';

interface PendingDelete {
  id: SessionID;
  title: string;
  /** Nombre de sous-conversations connues, supprimées avec elle. */
  subCount: number;
  /** La conversation à supprimer est elle-même une sous-conversation. */
  nested: boolean;
  busy: boolean;
}

interface ArchivedNotice {
  id: SessionID;
  title: string;
  restoring: boolean;
}

/** Liste des conversations : recherche, regroupement par jour, sous-conversations et actions. */
export function SessionSidebar() {
  const status = useSessionStore((state) => state.status);
  const loadError = useSessionStore((state) => state.error);
  const sessions = useSessionStore((state) => state.sessions);
  const activeID = useSessionStore((state) => state.activeID);
  const hasMore = useSessionStore((state) => state.sessionsCursor !== null);
  const loadingMore = useSessionStore((state) => state.loadingMoreSessions);
  const directory = useAppStore((state) => state.directory);
  const projects = useAppStore((state) => state.projects);
  const density = useAppStore((state) => densityFor(state.sidebarWidth));
  const known = useSubSessionStore((state) => state.known);
  useSubSessionSync();

  const [query, setQuery] = useState('');
  const [scopeChoice, setScopeChoice] = useState<ScopeChoice>(loadScopeChoice);
  const [expansion, setExpansion] = useState<Expansion>(NO_EXPANSION);
  const [focusedID, setFocusedID] = useState<SessionID | null>(null);
  const [focusRequest, setFocusRequest] = useState<SessionID | null>(null);
  const [revealID, setRevealID] = useState<SessionID | null>(null);
  const [renaming, setRenaming] = useState<SessionID | null>(null);
  // Titres envoyés au serveur et pas encore confirmés : la ligne les montre aussitôt.
  const [pendingTitles, setPendingTitles] = useState<Readonly<Record<SessionID, string>>>({});
  const [menu, setMenu] = useState<{ id: SessionID; anchor: PopoverAnchor } | null>(null);
  const [pendingDelete, setPendingDelete] = useState<PendingDelete | null>(null);
  const [archived, setArchived] = useState<ArchivedNotice | null>(null);
  const [importerOpen, setImporterOpen] = useState(false);
  const now = useNow(60_000);
  const listRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  /* ── De l'état aux lignes ─────────────────────────────────────────────────────────── */

  const merged = useMemo(() => mergeSessions(sessions, known), [sessions, known]);
  const forest = useMemo(() => buildForest(merged), [merged]);
  // Sans dossier de projet, il n'y a pas de « ce projet » : la liste montre tout.
  const scope = useMemo(
    () => (scopeChoice === 'project' && directory ? scopeOf(directory, projects) : null),
    [scopeChoice, directory, projects],
  );
  const tokens = useMemo(() => searchTokens(query), [query]);
  const visible = useMemo(() => filterForest(forest, { scope, tokens }), [forest, scope, tokens]);
  const groups = useMemo(() => groupRows(visible, expansion, now), [visible, expansion, now]);
  const rows = useMemo(() => groups.flatMap((group) => group.rows), [groups]);

  const tabStopID =
    [focusedID, activeID].find((id) => id !== null && rows.some((row) => row.id === id)) ?? rows[0]?.id ?? null;

  // Les actions asynchrones lisent l'état au moment où elles s'exécutent, pas celui du rendu
  // qui les a créées.
  const latest = useRef({ rows, merged, activeID });
  useEffect(() => {
    latest.current = { rows, merged, activeID };
  });

  /* ── Sous-conversations ───────────────────────────────────────────────────────────── */

  // Chaque ligne affichée doit connaître ses sous-conversations (compteur, chevron).
  useEffect(() => {
    if (status !== 'ready') return;
    useSubSessionStore.getState().request(rows.map((row) => ({ id: row.id, stamp: row.session.time.updated })));
  }, [status, rows]);

  // La conversation ouverte peut être la sous-conversation d'un parent hors de la liste
  // chargée : on va le chercher pour pouvoir la situer.
  const missingParent = activeID ? missingAncestor(merged, activeID) : null;
  useEffect(() => {
    if (missingParent) useSubSessionStore.getState().fetchOne(missingParent);
  }, [missingParent]);

  // Ouvrir une sous-conversation ou une copie (depuis la discussion, la palette…) déplie
  // ses parents et l'amène dans la vue. L'utilisateur reste libre de replier ensuite.
  const ancestorKey = activeID ? branchAncestorsOf(merged, activeID).join(',') : '';
  useEffect(() => {
    if (ancestorKey) setExpansion((current) => revealBranches(current, ancestorKey.split(',')));
    setRevealID(activeID);
  }, [activeID, ancestorKey]);

  /* ── Focus et défilement ──────────────────────────────────────────────────────────── */

  const rowElement = useCallback(
    (id: SessionID): HTMLElement | null =>
      listRef.current?.querySelector<HTMLElement>(`[data-session-id="${CSS.escape(id)}"]`) ?? null,
    [],
  );

  const moveFocus = useCallback(
    (id: SessionID): void => {
      const element = rowElement(id);
      if (!element) return;
      element.focus({ preventScroll: true });
      // `nearest` tient compte de la marge de défilement : la ligne ne finit pas sous l'intitulé collant.
      element.scrollIntoView({ block: 'nearest' });
    },
    [rowElement],
  );

  // Les demandes de focus passent par l'état : elles s'exécutent une fois la liste redessinée
  // (ligne créée, supprimée ou renommée) et le dialogue ou le menu refermé.
  useEffect(() => {
    if (focusRequest === null) return;
    moveFocus(focusRequest);
    setFocusRequest(null);
  }, [focusRequest, moveFocus]);

  useEffect(() => {
    if (revealID === null) return;
    // Pas encore de ligne (liste en cours de chargement, parent attendu, filtre) : la demande
    // reste en suspens jusqu'à ce que la conversation soit affichée.
    const element = rowElement(revealID);
    if (!element) return;
    element.scrollIntoView({ block: 'nearest' });
    setRevealID(null);
  }, [revealID, rows, rowElement]);

  // Le panneau flottant tente de prendre le focus avant d'être placé, quand il est encore
  // invisible : le focus resterait sur la ligne et le menu serait hors de portée du clavier
  // (Dupliquer, Archiver n'ont pas d'autre accès). On le lui donne une fois affiché.
  useEffect(() => {
    if (menu === null) return undefined;
    // Une tâche plus tard, le placement (fait juste après le montage) a rendu le panneau visible.
    const timer = setTimeout(() => {
      const panel = document.querySelector<HTMLElement>('.sessions-menu');
      if (panel && !panel.contains(document.activeElement)) focusFirst(panel);
    }, 0);
    return () => clearTimeout(timer);
  }, [menu]);

  /* ── Actions ──────────────────────────────────────────────────────────────────────── */

  const changeQuery = useCallback((next: string): void => {
    setQuery(next);
    setExpansion(reopenMatches);
  }, []);

  const changeScope = useCallback((next: ScopeChoice): void => {
    saveScopeChoice(next);
    setScopeChoice(next);
  }, []);

  const expandRow = useCallback((id: SessionID, open: boolean): void => {
    setExpansion((current) => setBranchOpen(current, id, open));
  }, []);

  const toggleRow = useCallback(
    (id: SessionID): void => {
      const row = latest.current.rows.find((item) => item.id === id);
      if (row && row.expanded !== null) expandRow(id, !row.expanded);
    },
    [expandRow],
  );

  const toggleMenu = useCallback((id: SessionID, anchor: PopoverAnchor): void => {
    // Un second clic sur le bouton « … » referme le menu qu'il a ouvert.
    setMenu((current) => (current && current.id === id && current.anchor === anchor ? null : { id, anchor }));
  }, []);

  const startRename = useCallback((id: SessionID): void => setRenaming(id), []);

  const endRename = useCallback((id: SessionID, refocus: boolean): void => {
    setRenaming((current) => (current === id ? null : current));
    if (refocus) setFocusRequest(id);
  }, []);

  // Le champ se referme tout de suite : une réponse lente du serveur ne doit pas figer la
  // ligne. En cas d'échec, l'ancien titre revient et l'erreur est signalée.
  const commitRename = useCallback(
    async (id: SessionID, title: string, refocus: boolean): Promise<void> => {
      setPendingTitles((current) => ({ ...current, [id]: title }));
      endRename(id, refocus);
      await renameSession(id, title);
      setPendingTitles((current) => {
        if (current[id] !== title) return current;
        const next = { ...current };
        delete next[id];
        return next;
      });
    },
    [endRename],
  );

  const duplicate = useCallback(
    async (id: SessionID): Promise<void> => {
      const copy = await duplicateSession(id);
      if (!copy) return;
      // La copie se range sous sa source : celle-ci doit être dépliée dans le même rendu que
      // la demande de focus, sans quoi la ligne n'existe pas encore quand le focus la cherche.
      expandRow(id, true);
      setFocusRequest(copy.id);
    },
    [expandRow],
  );

  const archive = useCallback(async (id: SessionID): Promise<void> => {
    const { rows: current } = latest.current;
    const row = current.find((item) => item.id === id);
    if (!row) return;
    const neighbor = rowAfterRemoval(current, id);
    if (!(await archiveSession(id))) return;
    setArchived({ id, title: sessionTitle(row.session), restoring: false });
    setFocusRequest(neighbor);
  }, []);

  const restoreArchived = async (): Promise<void> => {
    if (!archived || archived.restoring) return;
    setArchived({ ...archived, restoring: true });
    const restored = await restoreSession(archived.id);
    setArchived((current) => {
      // Un autre archivage a pu remplacer l'avis entre-temps : celui-là reste.
      if (!current || current.id !== archived.id) return current;
      return restored ? null : { ...current, restoring: false };
    });
  };

  const dismissArchived = useCallback((): void => setArchived(null), []);

  const askDelete = useCallback((id: SessionID): void => {
    const row = latest.current.rows.find((item) => item.id === id);
    if (!row) return;
    setPendingDelete({
      id,
      title: sessionTitle(row.session),
      subCount: ownedChildCount(latest.current.merged, id),
      nested: row.level > 1,
      busy: false,
    });
  }, []);

  const confirmDelete = async (): Promise<void> => {
    if (!pendingDelete || pendingDelete.busy) return;
    const { id } = pendingDelete;
    const { rows: current, merged: all, activeID: open } = latest.current;
    const neighbor = rowAfterRemoval(current, id);
    // Le serveur supprime aussi les sous-conversations : celle qui est ouverte n'existera plus.
    const closesOpen = open !== null && ancestorsOf(all, open).includes(id);
    setPendingDelete({ ...pendingDelete, busy: true });
    const deleted = await deleteSession(id);
    setPendingDelete(null);
    if (!deleted) return;
    if (closesOpen) useSessionStore.getState().select(null);
    setFocusRequest(neighbor);
  };

  const onSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    const first = rows[0];
    if (event.key === 'ArrowDown' && first) {
      event.preventDefault();
      moveFocus(first.id);
    } else if (event.key === 'Enter' && tokens.length > 0) {
      // Entrée ouvre le premier résultat : la première ligne dont le titre correspond.
      const match = rows.find((row) => matchRanges(sessionTitle(row.session), tokens) !== null);
      if (match) {
        event.preventDefault();
        openSession(match.id);
      }
    }
  };

  /* ── Rendu ────────────────────────────────────────────────────────────────────────── */

  const menuRow = menu ? rows.find((row) => row.id === menu.id) : undefined;
  const menuItems: MenuEntry[] = menuRow
    ? [
        { id: 'rename', label: 'Renommer', icon: <PenLine />, shortcut: 'F2', onSelect: () => startRename(menuRow.id) },
        { id: 'duplicate', label: 'Dupliquer', icon: <CopyPlus />, onSelect: () => void duplicate(menuRow.id) },
        { id: 'archive', label: 'Archiver', icon: <Archive />, onSelect: () => void archive(menuRow.id) },
        { id: 'export', label: 'Exporter en Markdown', icon: <Download />, onSelect: () => void exportConversation(menuRow.id) },
        { id: 'copy-id', label: 'Copier l’identifiant', icon: <Hash />, onSelect: () => copySessionID(menuRow.id) },
        { type: 'separator', id: 'separator' },
        {
          id: 'delete',
          label: 'Supprimer',
          icon: <Trash2 />,
          shortcut: 'Delete',
          danger: true,
          onSelect: () => askDelete(menuRow.id),
        },
      ]
    : [];

  const ready = status === 'ready';
  const searching = tokens.length > 0;
  const emptyKind: EmptyKind = searching ? 'no-match' : scope !== null && forest.length > 0 ? 'none-in-project' : 'none';

  let body: ReactNode;
  if (status === 'error') {
    body = (
      <ErrorState
        compact
        title="Impossible de charger les conversations"
        message={loadError}
        onRetry={() => void useSessionStore.getState().loadSessions()}
      />
    );
  } else if (!ready) {
    body = <LoadingState compact label="Chargement des conversations…" />;
  } else if (rows.length === 0) {
    body = (
      <EmptyList
        kind={emptyKind}
        query={query}
        scoped={scope !== null}
        hasMore={hasMore}
        onClearSearch={() => {
          changeQuery('');
          searchRef.current?.focus();
        }}
        onShowAll={() => changeScope('all')}
      />
    );
  } else {
    body = (
      <SessionList
        ref={listRef}
        groups={groups}
        rows={rows}
        now={now}
        activeID={activeID}
        tabStopID={tabStopID}
        renaming={renaming}
        pendingTitles={pendingTitles}
        menuID={menuRow?.id ?? null}
        projects={scope === null ? projects : null}
        tokens={tokens}
        onFocusRow={setFocusedID}
        onMoveFocus={moveFocus}
        onExpand={expandRow}
        onRename={startRename}
        onDelete={askDelete}
        onOpen={openSession}
        onToggle={toggleRow}
        onMenu={toggleMenu}
        onRenameCommit={commitRename}
        onRenameCancel={endRename}
      />
    );
  }

  return (
    <div className="sessions">
      <SessionHeader
        count={ready && visible.length > 0 ? `${formatInteger(visible.length)}${hasMore ? '+' : ''}` : null}
        scope={directory ? scopeChoice : null}
        onScopeChange={changeScope}
        query={query}
        onQueryChange={changeQuery}
        onSearchKeyDown={onSearchKeyDown}
        searchRef={searchRef}
        density={density}
        onImport={() => setImporterOpen(true)}
      />

      <div className="sessions-scroll scroll-y">
        {body}
        {ready && hasMore ? (
          <div className="sessions-more">
            <Button variant="ghost" size="sm" block busy={loadingMore} onClick={() => void loadMoreSessions()}>
              Afficher plus
            </Button>
          </div>
        ) : null}
      </div>

      {archived ? (
        <ArchiveNotice
          key={archived.id}
          title={archived.title}
          restoring={archived.restoring}
          onRestore={() => void restoreArchived()}
          onDismiss={dismissArchived}
        />
      ) : null}

      <p className="sr-only" role="status">
        {ready && searching
          ? visible.length > 0
            ? plural(visible.length, 'conversation trouvée', 'conversations trouvées')
            : 'Aucune conversation trouvée'
          : ''}
      </p>

      {menu && menuRow ? (
        <Menu
          open
          className="sessions-menu"
          onClose={() => setMenu(null)}
          anchor={menu.anchor}
          items={menuItems}
          label={`Actions pour ${quotedTitle(sessionTitle(menuRow.session))}`}
          placement={'current' in menu.anchor ? 'bottom-end' : 'bottom-start'}
        />
      ) : null}

      <ConfirmDialog
        open={pendingDelete !== null}
        danger
        title={pendingDelete?.nested ? 'Supprimer cette sous-conversation ?' : 'Supprimer cette conversation ?'}
        message={pendingDelete ? deletionWarning(pendingDelete.title, pendingDelete.subCount) : null}
        confirmLabel="Supprimer"
        busy={pendingDelete?.busy}
        onConfirm={() => void confirmDelete()}
        onCancel={() => setPendingDelete(null)}
      />
      <ConversationImporter open={importerOpen} onClose={() => setImporterOpen(false)} />
    </div>
  );
}
