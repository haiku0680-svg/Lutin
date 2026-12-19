import {
  ChevronsDownUp,
  PanelLeftClose,
  PanelLeftOpen,
  PanelTopClose,
  PanelTopOpen,
  RefreshCw,
  TriangleAlert,
  X,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useReducer,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type RefObject,
} from 'react';
import type { FsEntry } from '@/api/types';
import type { LineTarget } from '@/features/files/code-view';
import { entryMenu, tabMenu } from '@/features/files/entry-menu';
import { isWithin, resolveFocusPath, ROOT } from '@/features/files/file-paths';
import { FileTree } from '@/features/files/file-tree';
import { NO_TABS, tabLabels, tabsReducer } from '@/features/files/open-tabs';
import { PreviewPane } from '@/features/files/preview-pane';
import { PreviewTabs } from '@/features/files/preview-tabs';
import { resultID, SearchResults } from '@/features/files/search-results';
import { SplitHandle } from '@/features/files/split-handle';
import { splitMode, TREE_WIDTH, treeHeight, treeHeightBounds, treeWidth, treeWidthBounds } from '@/features/files/split-layout';
import { buildGhostIndex, flattenTree, type EntryRow } from '@/features/files/tree-model';
import { useElementSize } from '@/features/files/use-element-size';
import { useFileSearch } from '@/features/files/use-file-search';
import { useFileTree } from '@/features/files/use-file-tree';
import { useGitIndex } from '@/features/files/use-git-index';
import { useLiveRefresh, type FileChange } from '@/features/files/use-live-refresh';
import { useStoredState } from '@/features/files/use-stored-state';
import { basename, dirname, normalizePath } from '@/lib/path';
import { isBoolean, isFiniteNumber } from '@/lib/storage';
import { useAppStore } from '@/state/app-store';
import { IconButton } from '@/ui/button';
import { SearchInput } from '@/ui/field';
import { Menu, type MenuEntry } from '@/ui/menu';
import { ResizeHandle } from '@/ui/resize-handle';
import { EmptyState, ErrorState, LoadingState } from '@/ui/states';
import '@/features/files/files.css';

export interface FilesPanelProps {
  /** Dossier du projet (chemin absolu). Il peut changer à tout moment. */
  directory: string;
}

/**
 * L'onglet Fichiers de l'atelier : l'arbre du projet avec ses marques git, la recherche,
 * et l'aperçu des fichiers ouverts.
 */
export function FilesPanel({ directory }: FilesPanelProps) {
  // Dernière demande d'ouverture honorée. Elle survit au changement de projet, sans quoi
  // l'espace de travail du nouveau projet rejouerait une demande adressée au précédent.
  const handledFocus = useRef(0);
  // Changer de projet repart d'un état propre : arbre, recherche, onglets, tout est remonté.
  return <FilesWorkspace key={normalizePath(directory)} directory={directory} handledFocus={handledFocus} />;
}

interface Point {
  x: number;
  y: number;
}

type MenuState = { kind: 'entry'; row: EntryRow; point: Point } | { kind: 'tab'; path: string; point: Point };

interface Notice {
  title: string;
  /** Chemin ou lien concerné. */
  detail: string;
}

/** En dessous de cette largeur d'aperçu, les libellés des commandes cèdent la place aux icônes. */
const COMPACT_PREVIEW_WIDTH = 440;

const isNumberOrNull = (value: unknown): value is number | null => value === null || isFiniteNumber(value);

interface WorkspaceProps {
  directory: string;
  handledFocus: RefObject<number>;
}

function FilesWorkspace({ directory, handledFocus }: WorkspaceProps) {
  const { ref: rootRef, size, visible } = useElementSize<HTMLDivElement>();
  const treePaneRef = useRef<HTMLElement>(null);
  const listID = useId();

  const tree = useFileTree(directory);
  const { toggle, expand, collapse, collapseAll, reveal, reloadDirectory, remove, refresh } = tree;
  const git = useGitIndex(directory);
  const reloadGit = git.reload;

  const [tabs, dispatchTabs] = useReducer(tabsReducer, NO_TABS);
  const latestTabs = useRef(tabs);
  useEffect(() => {
    latestTabs.current = tabs;
  });

  const [query, setQuery] = useState('');
  const search = useFileSearch(directory, query);
  const searching = query.trim().length > 0;
  const [picked, setPicked] = useState({ answered: '', index: 0 });
  // Le surlignage repart du premier résultat à chaque nouvelle réponse.
  const activeResult = picked.answered === search.answered ? Math.min(picked.index, Math.max(0, search.results.length - 1)) : 0;

  const [cursor, setCursor] = useState<string | null>(null);
  const [scrollTo, setScrollTo] = useState<{ id: string; nonce: number } | null>(null);
  const [targets, setTargets] = useState<Readonly<Record<string, LineTarget>>>({});
  /** Nombre de modifications signalées par fichier ouvert, et relectures d'ensemble : l'aperçu se relit quand ils changent. */
  const [versions, setVersions] = useState<Readonly<Record<string, number>>>({});
  const [epoch, setEpoch] = useState(0);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const counter = useRef(0);
  const wantTreeFocus = useRef(false);

  const [heightPreference, setHeightPreference] = useStoredState<number | null>('files.tree.height', null, isNumberOrNull);
  const [widthPreference, setWidthPreference] = useStoredState<number | null>('files.tree.width', null, isNumberOrNull);
  const [collapsed, setCollapsed] = useStoredState('files.tree.collapsed', false, isBoolean);

  /** Amène une entrée à l'écran dans l'arbre et en fait la ligne courante, sans prendre le focus. */
  const showInTree = useCallback(
    (path: string, asDirectory: boolean): void => {
      if (asDirectory) expand(path);
      else reveal(path);
      setCursor(path);
      counter.current += 1;
      setScrollTo({ id: path, nonce: counter.current });
    },
    [expand, reveal],
  );

  const openFile = useCallback(
    (path: string, line?: number): void => {
      dispatchTabs({ type: 'opened', path });
      showInTree(path, false);
      setNotice(null);
      if (line === undefined) return;
      counter.current += 1;
      const target = { line, nonce: counter.current };
      setTargets((previous) => ({ ...previous, [path]: target }));
    },
    [showInTree],
  );

  const clearTarget = useCallback((path: string, nonce: number): void => {
    setTargets((previous) => {
      if (previous[path]?.nonce !== nonce) return previous;
      const rest: Record<string, LineTarget> = { ...previous };
      delete rest[path];
      return rest;
    });
  }, []);

  const closeTab = useCallback((path: string): void => {
    const { order } = latestTabs.current;
    // Le dernier onglet emporte l'aperçu avec lui : le focus retourne à l'arbre plutôt que de se perdre.
    if (order.length === 1 && order[0] === path) wantTreeFocus.current = true;
    dispatchTabs({ type: 'closed', path });
  }, []);

  const revealDirectory = useCallback(
    (path: string): void => {
      setQuery('');
      setCollapsed(false);
      showInTree(path, true);
    },
    [setCollapsed, showInTree],
  );

  const revealFile = useCallback(
    (path: string): void => {
      setQuery('');
      setCollapsed(false);
      wantTreeFocus.current = true;
      showInTree(path, false);
    },
    [setCollapsed, showInTree],
  );

  const reportOutsideLink = useCallback((href: string): void => {
    setNotice({ title: 'Ce lien mène en dehors du projet', detail: href });
  }, []);

  /* ── Ouverture demandée par une autre fonctionnalité ─────────────────────────────────── */

  const fileFocus = useAppStore((state) => state.fileFocus);
  useEffect(() => {
    if (!fileFocus || fileFocus.nonce === handledFocus.current) return;
    handledFocus.current = fileFocus.nonce;
    const destination = resolveFocusPath(directory, fileFocus.path, fileFocus.line);
    if (!destination.ok) {
      if (destination.reason === 'outside') setNotice({ title: 'Ce fichier est en dehors du projet', detail: destination.display });
      return;
    }
    setNotice(null);
    setQuery('');
    if (destination.path === ROOT) return;
    if (destination.directory) revealDirectory(destination.path);
    else openFile(destination.path, destination.line);
  }, [fileFocus, directory, handledFocus, openFile, revealDirectory]);

  // Un chemin ouvert comme un fichier peut se révéler être un dossier une fois son parent lu :
  // sa place est alors dans l'arbre, pas dans l'aperçu.
  const { dirs } = tree.state;
  useEffect(() => {
    for (const path of tabs.order) {
      const parent = dirs[dirname(path)];
      if (parent?.status !== 'ready') continue;
      if (!parent.entries.some((entry) => entry.path === path && entry.type === 'directory')) continue;
      dispatchTabs({ type: 'closed', path });
      showInTree(path, true);
    }
  }, [tabs.order, dirs, showInTree]);

  /* ── Actualisation ───────────────────────────────────────────────────────────────────── */

  const onChanges = useCallback(
    (changes: readonly FileChange[]): void => {
      const parents = new Set<string>();
      for (const change of changes) {
        if (change.removed) remove(change.path);
        if (change.listed) parents.add(dirname(change.path));
        // Changement signalé sur un dossier déjà lu : c'est sa propre liste qui est à relire.
        else reloadDirectory(change.path);
      }
      for (const parent of parents) reloadDirectory(parent);

      const touched = latestTabs.current.order.filter((tab) =>
        changes.some((change) => change.path === tab || (change.removed && isWithin(change.path, tab))),
      );
      if (touched.length > 0) {
        setVersions((previous) => {
          const next: Record<string, number> = { ...previous };
          for (const tab of touched) next[tab] = (next[tab] ?? 0) + 1;
          return next;
        });
      }
      reloadGit();
    },
    [remove, reloadDirectory, reloadGit],
  );

  const refreshAll = useCallback(
    (restart: boolean): void => {
      refresh(restart);
      reloadGit();
      setEpoch((value) => value + 1);
    },
    [refresh, reloadGit],
  );

  const onRefresh = useCallback(() => refreshAll(false), [refreshAll]);
  useLiveRefresh({ directory, visible, onChanges, onRefresh });

  /* ── Recherche ───────────────────────────────────────────────────────────────────────── */

  const focusTree = useCallback((): void => {
    treePaneRef.current?.querySelector<HTMLElement>('[role="tree"] [tabindex="0"]')?.focus();
  }, []);

  const hasPreview = tabs.order.length > 0;
  // L'arbre n'est focalisable qu'une fois réaffiché : le focus demandé attend le rendu suivant.
  useEffect(() => {
    if (searching || !wantTreeFocus.current) return;
    wantTreeFocus.current = false;
    focusTree();
  }, [searching, hasPreview, scrollTo, focusTree]);

  const pickResult = useCallback(
    (entry: FsEntry): void => {
      if (entry.type === 'file') {
        openFile(entry.path);
        return;
      }
      wantTreeFocus.current = true;
      setQuery('');
      showInTree(entry.path, true);
    },
    [openFile, showInTree],
  );

  const onSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (!searching) {
      if (event.key !== 'ArrowDown') return;
      event.preventDefault();
      focusTree();
      return;
    }
    const count = search.results.length;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (count === 0) return;
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setPicked({ answered: search.answered, index: (activeResult + step + count) % count });
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const entry = search.results[activeResult];
      // Tant que la réponse à ce qui vient d'être tapé n'est pas là, Entrée ouvrirait un résultat périmé.
      if (entry && search.status === 'ready' && !search.pending) pickResult(entry);
    } else if (event.key === 'Escape') {
      // Le champ ne doit pas seulement se vider : Échap ramène à l'arbre, focus compris.
      event.preventDefault();
      event.stopPropagation();
      wantTreeFocus.current = true;
      setQuery('');
    }
  };

  /* ── Mise en page ────────────────────────────────────────────────────────────────────── */

  const ghosts = useMemo(() => buildGhostIndex(git.index.deleted), [git.index]);
  const rows = useMemo(() => flattenTree(tree.state, ghosts), [tree.state, ghosts]);
  const labels = useMemo(() => tabLabels(tabs.order), [tabs.order]);

  const root = dirs[ROOT];
  const mode = splitMode(size?.width ?? 0);
  const treeHidden = hasPreview && collapsed;
  const stackedHeight = size ? treeHeight(heightPreference, size.height) : 0;
  const sideWidth = size ? treeWidth(widthPreference, size.width) : 0;
  const treeStyle: CSSProperties | undefined =
    hasPreview && size ? { flex: `0 0 ${mode === 'stacked' ? stackedHeight : sideWidth}px` } : undefined;
  const previewWidth = (size?.width ?? 0) - (mode === 'side' && !treeHidden ? sideWidth : 0);

  const TreeToggle = mode === 'stacked' ? (treeHidden ? PanelTopOpen : PanelTopClose) : treeHidden ? PanelLeftOpen : PanelLeftClose;

  const menuItems: MenuEntry[] = !menu
    ? []
    : menu.kind === 'entry'
      ? entryMenu({
          directory,
          path: menu.row.path,
          type: menu.row.type,
          expanded: menu.row.expanded,
          ghost: menu.row.ghost,
          onOpen: openFile,
          onToggle: toggle,
        })
      : tabMenu({
          directory,
          path: menu.path,
          count: tabs.order.length,
          onClose: closeTab,
          onCloseOthers: (path) => dispatchTabs({ type: 'closed-others', path }),
          onCloseAll: () => {
            wantTreeFocus.current = true;
            dispatchTabs({ type: 'closed-all' });
          },
          onReveal: revealFile,
        });

  const activeDescendant = searching && search.status === 'ready' && search.results.length > 0 ? resultID(listID, activeResult) : undefined;

  return (
    <div ref={rootRef} className="files" data-mode={mode}>
      {notice ? (
        <div className="files-notice" role="status">
          <TriangleAlert className="files-notice-icon" aria-hidden="true" />
          <p className="files-notice-text">
            <span className="files-notice-title">{notice.title}</span>
            <span className="files-notice-detail truncate" title={notice.detail}>
              {notice.detail}
            </span>
          </p>
          <IconButton label="Fermer le message" size="sm" onClick={() => setNotice(null)}>
            <X />
          </IconButton>
        </div>
      ) : null}

      <div className="files-body">
        <section ref={treePaneRef} className="files-tree-pane" aria-label="Arbre des fichiers" style={treeStyle} hidden={treeHidden}>
          <div className="files-toolbar">
            <SearchInput
              className="grow"
              size="sm"
              value={query}
              onChange={setQuery}
              label="Rechercher un fichier"
              placeholder="Rechercher un fichier…"
              aria-controls={searching ? listID : undefined}
              aria-activedescendant={activeDescendant}
              onKeyDown={onSearchKeyDown}
            />
            {git.error !== undefined ? (
              <IconButton className="files-git-warning" label="Marques git indisponibles : réessayer" size="sm" onClick={reloadGit}>
                <TriangleAlert />
              </IconButton>
            ) : null}
            <IconButton className="files-refresh" label="Actualiser" size="sm" data-busy={tree.busy || undefined} onClick={() => refreshAll(true)}>
              <RefreshCw />
            </IconButton>
            <IconButton label="Tout replier" size="sm" disabled={tree.state.expanded.size === 0} onClick={collapseAll}>
              <ChevronsDownUp />
            </IconButton>
          </div>

          {searching ? <SearchResults listID={listID} search={search} git={git.index} activeIndex={activeResult} onPick={pickResult} /> : null}

          <div className="files-tree-wrap" hidden={searching}>
            {!root || root.status === 'loading' ? (
              <LoadingState label="Lecture du dossier…" />
            ) : root.status === 'error' ? (
              <ErrorState
                title={root.missing ? 'Dossier introuvable' : 'Impossible de lire le dossier'}
                message={root.error}
                onRetry={() => refreshAll(true)}
              />
            ) : rows.length === 0 ? (
              <EmptyState mood="idle" title="Dossier vide" description="Ce projet ne contient encore aucun fichier." />
            ) : (
              <FileTree
                rows={rows}
                git={git.index}
                activePath={tabs.active}
                cursor={cursor}
                onCursorChange={setCursor}
                onOpenFile={openFile}
                onToggle={toggle}
                onExpand={expand}
                onCollapse={collapse}
                onRetry={reloadDirectory}
                onMenu={(row, point) => setMenu({ kind: 'entry', row, point })}
                scrollTo={scrollTo}
                label={`Fichiers de ${basename(directory)}`}
              />
            )}
          </div>
        </section>

        {hasPreview && !treeHidden && size ? (
          mode === 'stacked' ? (
            <SplitHandle
              value={stackedHeight}
              {...treeHeightBounds(size.height)}
              onChange={setHeightPreference}
              onReset={() => setHeightPreference(null)}
              label="Hauteur de l’arbre des fichiers"
            />
          ) : (
            <ResizeHandle
              value={sideWidth}
              {...treeWidthBounds(size.width)}
              onChange={setWidthPreference}
              panel="before"
              defaultValue={TREE_WIDTH.initial}
              label="Largeur de l’arbre des fichiers"
            />
          )
        ) : null}

        {hasPreview ? (
          <section className="files-preview" aria-label="Aperçu">
            <div className="files-tabbar">
              <IconButton label={treeHidden ? 'Afficher l’arbre' : 'Replier l’arbre'} size="sm" onClick={() => setCollapsed(!collapsed)}>
                <TreeToggle />
              </IconButton>
              <PreviewTabs
                labels={labels}
                active={tabs.active}
                git={git.index}
                onSelect={openFile}
                onClose={closeTab}
                onMenu={(path, point) => setMenu({ kind: 'tab', path, point })}
              />
            </div>
            {tabs.order.map((path) => (
              <PreviewPane
                key={path}
                directory={directory}
                path={path}
                active={path === tabs.active}
                git={git.index.files.get(path)}
                target={targets[path] ?? null}
                onTargetApplied={clearTarget}
                stamp={`${epoch}:${versions[path] ?? 0}`}
                compact={previewWidth < COMPACT_PREVIEW_WIDTH}
                onClose={closeTab}
                onRevealDirectory={revealDirectory}
                onOpenPath={openFile}
                onOutsideLink={reportOutsideLink}
              />
            ))}
          </section>
        ) : null}
      </div>

      <Menu
        open={menu !== null}
        onClose={() => setMenu(null)}
        anchor={menu?.point ?? { x: 0, y: 0 }}
        items={menuItems}
        label={menu?.kind === 'tab' ? 'Actions sur l’onglet' : 'Actions sur le fichier'}
      />
    </div>
  );
}
