import { ChevronRight, TriangleAlert } from 'lucide-react';
import { memo, useEffect, useMemo, useRef, type KeyboardEvent, type MouseEvent } from 'react';
import { FileIcon } from '@/features/files/file-icon';
import { entryStatus, GIT_LABELS, GIT_LETTERS, type GitIndex, type GitStatus } from '@/features/files/git-index';
import {
  edgeRow,
  isNavigable,
  parentRow,
  stepRow,
  typeAheadRow,
  type EntryRow,
  type NoteRow,
  type TreeRow,
} from '@/features/files/tree-model';
import { plural } from '@/lib/format';
import { dirname } from '@/lib/path';

/** Retrait d'un niveau de profondeur, en pixels. La feuille de style trace un guide tous les 12 px. */
const INDENT = 12;
/** Hauteur d'une ligne, en pixels. La feuille de style reprend cette valeur. */
const ROW_HEIGHT = 24;
/** Silence après lequel la saisie rapide repart d'un nouveau mot, en millisecondes. */
const TYPE_AHEAD_PAUSE = 700;

interface FileTreeProps {
  rows: readonly TreeRow[];
  git: GitIndex;
  /** Chemin du fichier montré dans l'aperçu. */
  activePath: string | null;
  /** Identifiant de la ligne courante : celle que la touche Tab atteint. */
  cursor: string | null;
  onCursorChange: (id: string) => void;
  onOpenFile: (path: string) => void;
  onToggle: (path: string) => void;
  onExpand: (path: string) => void;
  onCollapse: (path: string) => void;
  /** Relire le dossier `directory`, dont la lecture a échoué. */
  onRetry: (directory: string) => void;
  onMenu: (row: EntryRow, point: { x: number; y: number }) => void;
  /** Ligne à amener à l'écran sans lui donner le focus ; `nonce` distingue deux demandes. */
  scrollTo: { id: string; nonce: number } | null;
  /** Nom accessible de l'arbre. */
  label: string;
}

interface EntryViewProps {
  index: number;
  path: string;
  name: string;
  type: 'file' | 'directory';
  depth: number;
  position: number;
  setSize: number;
  expanded: boolean;
  busy: boolean;
  ghost: boolean;
  status: GitStatus | undefined;
  selected: boolean;
  tabbable: boolean;
}

const EntryView = memo(function EntryView(props: EntryViewProps) {
  const { index, path, name, type, depth, expanded, status } = props;
  const directory = type === 'directory';
  return (
    <div
      role="treeitem"
      className="files-row"
      data-index={index}
      data-type={type}
      data-git={status}
      data-ghost={props.ghost || undefined}
      aria-level={depth + 1}
      aria-posinset={props.position}
      aria-setsize={props.setSize}
      aria-expanded={directory ? expanded : undefined}
      aria-selected={props.selected}
      aria-busy={props.busy || undefined}
      tabIndex={props.tabbable ? 0 : -1}
      title={path}
    >
      {depth > 0 ? <span className="files-row-indent" style={{ width: depth * INDENT }} aria-hidden="true" /> : null}
      <span className="files-row-chevron" aria-hidden="true">
        {directory ? <ChevronRight /> : null}
      </span>
      <FileIcon path={path} type={type} open={expanded} />
      <span className="files-row-name">{name}</span>
      {status && directory ? (
        <>
          <span className="files-git-dot" aria-hidden="true" />
          <span className="sr-only">, contient des modifications</span>
        </>
      ) : null}
      {status && !directory ? (
        <>
          <span className="files-git-letter" aria-hidden="true">
            {GIT_LETTERS[status]}
          </span>
          <span className="sr-only">, {GIT_LABELS[status]}</span>
        </>
      ) : null}
    </div>
  );
});

interface NoteViewProps {
  index: number;
  note: NoteRow['note'];
  depth: number;
  message: string | undefined;
  hidden: number | undefined;
  tabbable: boolean;
}

const NoteView = memo(function NoteView({ index, note, depth, message, hidden, tabbable }: NoteViewProps) {
  const indent = depth > 0 ? <span className="files-row-indent" style={{ width: depth * INDENT }} aria-hidden="true" /> : null;
  if (note === 'error') {
    return (
      <div
        role="treeitem"
        className="files-note"
        data-note={note}
        data-index={index}
        aria-level={depth + 1}
        aria-selected={false}
        tabIndex={tabbable ? 0 : -1}
        title={message}
      >
        {indent}
        <span className="files-note-body">
          <TriangleAlert className="files-note-icon" aria-hidden="true" />
          <span className="files-note-text">Lecture impossible</span>
          <span className="files-note-action">Réessayer</span>
        </span>
      </div>
    );
  }
  return (
    <div role="none" className="files-note" data-note={note} data-index={index}>
      {indent}
      <span className="files-note-body">
        {note === 'loading' ? <span className="ui-loader" aria-hidden="true" /> : null}
        <span className="files-note-text">
          {note === 'loading'
            ? 'Lecture…'
            : note === 'empty'
              ? 'Dossier vide'
              : plural(hidden ?? 0, 'autre entrée non affichée', 'autres entrées non affichées')}
        </span>
      </span>
    </div>
  );
});

function rowIndex(target: EventTarget): number {
  if (!(target instanceof Element)) return -1;
  const element = target.closest<HTMLElement>('[data-index]');
  return element ? Number(element.dataset.index) : -1;
}

/**
 * L'arbre de fichiers : une liste plate de lignes au rôle `treeitem`, parcourue au clavier
 * comme un arbre (flèches, Début/Fin, ouvrir/fermer, saisie des premières lettres). Une seule
 * ligne à la fois est atteignable par Tab ; les flèches déplacent le focus de l'une à l'autre.
 */
export function FileTree({
  rows,
  git,
  activePath,
  cursor,
  onCursorChange,
  onOpenFile,
  onToggle,
  onExpand,
  onCollapse,
  onRetry,
  onMenu,
  scrollTo,
  label,
}: FileTreeProps) {
  const treeRef = useRef<HTMLDivElement>(null);
  const typed = useRef({ text: '', at: 0 });
  const scrolled = useRef(0);

  // Ligne atteignable par Tab : la ligne courante, sinon son plus proche parent affiché
  // (elle a pu disparaître avec un dossier replié), sinon la première.
  const tabbableIndex = useMemo(() => {
    const byID = new Map<string, number>();
    rows.forEach((row, index) => {
      if (isNavigable(row)) byID.set(row.id, index);
    });
    for (let id = cursor; id !== null && id.length > 0; id = id.startsWith('/') ? '' : dirname(id)) {
      const index = byID.get(id);
      if (index !== undefined) return index;
    }
    return edgeRow(rows, 'first');
  }, [rows, cursor]);

  useEffect(() => {
    if (!scrollTo || scrollTo.nonce === scrolled.current) return;
    const index = rows.findIndex((row) => row.id === scrollTo.id);
    // Ses dossiers parents ne sont peut-être pas encore lus : on réessaiera quand les lignes changeront.
    if (index === -1) return;
    scrolled.current = scrollTo.nonce;
    treeRef.current?.children[index]?.scrollIntoView({ block: 'nearest' });
  }, [scrollTo, rows]);

  const focusRow = (index: number): void => {
    const row = rows[index];
    const element = treeRef.current?.children[index];
    if (!row || !(element instanceof HTMLElement)) return;
    element.focus();
    onCursorChange(row.id);
  };

  const activate = (row: TreeRow): void => {
    if (row.kind === 'note') {
      if (row.note === 'error') onRetry(row.parent);
    } else if (row.type === 'directory') {
      onToggle(row.path);
    } else {
      onOpenFile(row.path);
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const index = rowIndex(event.target);
    const row = rows[index];
    if (!row) return;

    const recent = event.timeStamp - typed.current.at < TYPE_AHEAD_PAUSE && typed.current.text.length > 0;
    // Une espace au milieu d'un mot en cours de saisie fait partie du nom cherché.
    const typing = event.key.length === 1 && (event.key !== ' ' || recent);
    if (typing) {
      event.preventDefault();
      typed.current = { text: (recent ? typed.current.text : '') + event.key, at: event.timeStamp };
      const found = typeAheadRow(rows, index, typed.current.text);
      if (found !== -1) focusRow(found);
      return;
    }

    let target: number | null = null;
    switch (event.key) {
      case 'ArrowDown':
        target = stepRow(rows, index, 1);
        break;
      case 'ArrowUp':
        target = stepRow(rows, index, -1);
        break;
      case 'Home':
        target = edgeRow(rows, 'first');
        break;
      case 'End':
        target = edgeRow(rows, 'last');
        break;
      case 'PageDown':
      case 'PageUp': {
        const page = Math.max(1, Math.floor(event.currentTarget.clientHeight / ROW_HEIGHT) - 1);
        target = index;
        for (let step = 0; step < page; step += 1) target = stepRow(rows, target, event.key === 'PageDown' ? 1 : -1);
        break;
      }
      case 'ArrowRight':
        if (row.kind !== 'entry' || row.type !== 'directory') return;
        if (!row.expanded) onExpand(row.path);
        else {
          // Déjà déplié : la flèche descend sur le premier enfant.
          const next = stepRow(rows, index, 1);
          if (rows[next]?.parent === row.path) target = next;
        }
        break;
      case 'ArrowLeft':
        if (row.kind === 'entry' && row.type === 'directory' && row.expanded) onCollapse(row.path);
        else target = parentRow(rows, index);
        break;
      case 'Enter':
      case ' ':
        activate(row);
        // La note d'échec disparaît avec la relecture : le focus remonte sur son dossier plutôt que de se perdre.
        if (row.kind === 'note') target = parentRow(rows, index);
        break;
      default:
        return;
    }
    event.preventDefault();
    if (target !== null && target !== -1 && target !== index) focusRow(target);
  };

  const onClick = (event: MouseEvent<HTMLDivElement>): void => {
    const row = rows[rowIndex(event.target)];
    if (!row || !isNavigable(row)) return;
    onCursorChange(row.id);
    activate(row);
  };

  const onContextMenu = (event: MouseEvent<HTMLDivElement>): void => {
    const index = rowIndex(event.target);
    const row = rows[index];
    const element = treeRef.current?.children[index];
    if (!row || row.kind !== 'entry' || !element) return;
    event.preventDefault();
    onCursorChange(row.id);
    // Ouvert au clavier, le menu n'a pas de position de souris fiable : il s'ancre sous la ligne.
    const box = element.getBoundingClientRect();
    const inside = event.clientX >= box.left && event.clientX <= box.right && event.clientY >= box.top && event.clientY <= box.bottom;
    onMenu(row, inside ? { x: event.clientX, y: event.clientY } : { x: box.left + 2 * INDENT, y: box.bottom });
  };

  return (
    <div ref={treeRef} role="tree" aria-label={label} className="files-tree scroll-y" onKeyDown={onKeyDown} onClick={onClick} onContextMenu={onContextMenu}>
      {rows.map((row, index) =>
        row.kind === 'entry' ? (
          <EntryView
            key={row.id}
            index={index}
            path={row.path}
            name={row.name}
            type={row.type}
            depth={row.depth}
            position={row.position}
            setSize={row.setSize}
            expanded={row.expanded}
            busy={row.busy}
            ghost={row.ghost}
            status={row.ghost && row.type === 'file' ? 'deleted' : entryStatus(git, row.path, row.type)}
            selected={row.path === activePath}
            tabbable={index === tabbableIndex}
          />
        ) : (
          <NoteView
            key={row.id}
            index={index}
            note={row.note}
            depth={row.depth}
            message={row.message}
            hidden={row.hidden}
            tabbable={index === tabbableIndex}
          />
        ),
      )}
    </div>
  );
}
