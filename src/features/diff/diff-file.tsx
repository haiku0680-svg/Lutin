import { ChevronRight, FileSymlink, Info, SquareArrowOutUpRight, TriangleAlert } from 'lucide-react';
import {
  memo,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from 'react';
import { countsLabel, FilePath, LineCounts, StatusTile } from '@/features/diff/diff-file-label';
import { DiffLines } from '@/features/diff/diff-lines';
import { STATUS_LABELS, type DiffFile } from '@/features/diff/file-diffs';
import { firstChangedLine, parsePatch } from '@/features/diff/patch';
import { buildRows, expandGap, type GapRow, type Reveal } from '@/features/diff/rows';
import { formatInteger } from '@/lib/format';
import { languageForPath } from '@/lib/highlight';
import { normalizePath } from '@/lib/path';
import { useAppStore } from '@/state/app-store';
import { Badge } from '@/ui/badge';
import { Button, IconButton } from '@/ui/button';
import { CopyButton } from '@/ui/code-block';

const NO_REVEAL: Reveal = {};

/** Langages (noms et alias highlight.js) dont les lignes sont du texte, pas des déclarations. */
const PROSE_LANGUAGES = new Set(['markdown', 'md', 'mkdown', 'mkd', 'plaintext', 'text', 'txt']);

/** Marge autour de la zone visible dans laquelle un bloc prépare ses lignes à l'avance. */
const NEAR_MARGIN = '600px 0px';

/**
 * Vrai dès que l'élément s'approche de la zone visible du panneau, et pour de bon ensuite.
 * Colorer et dessiner toutes les lignes de tous les fichiers d'un coup figerait l'ouverture
 * d'un gros diff : chaque bloc attend d'être sur le point d'apparaître.
 */
function useNearViewport<T extends HTMLElement>(): { ref: RefObject<T | null>; near: boolean } {
  const ref = useRef<T>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const node = ref.current;
    if (near || !node) return undefined;
    if (typeof IntersectionObserver === 'undefined') {
      setNear(true);
      return undefined;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setNear(true);
      },
      { root: node.closest('.diff-scroll'), rootMargin: NEAR_MARGIN },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [near]);
  return { ref, near };
}

function Note({ tone, icon, children }: { tone?: 'warn'; icon: ReactNode; children: ReactNode }) {
  return (
    <p className="diff-note" data-tone={tone}>
      <span className="diff-note-icon" aria-hidden="true">
        {icon}
      </span>
      <span className="diff-note-text selectable">{children}</span>
    </p>
  );
}

interface DiffFileBlockProps {
  file: DiffFile;
  expanded: boolean;
  /** Replié d'office parce que volumineux : le bloc propose de l'afficher. */
  deferred: boolean;
  onToggle: (path: string, expanded: boolean) => void;
}

/** Un fichier modifié : en-tête collant (état, chemin, compteurs, actions) et ses lignes. */
export const DiffFileBlock = memo(function DiffFileBlock({ file, expanded, deferred, onToggle }: DiffFileBlockProps) {
  const bodyID = useId();
  const { ref, near } = useNearViewport<HTMLElement>();

  // Les dépliages se repèrent par position dans le patch : ils ne valent plus rien s'il change.
  const [reveal, setReveal] = useState<Reveal>(NO_REVEAL);
  const [revealedPatch, setRevealedPatch] = useState(file.patch);
  if (revealedPatch !== file.patch) {
    setRevealedPatch(file.patch);
    setReveal(NO_REVEAL);
  }

  const parsed = useMemo(() => (expanded ? parsePatch(file.patch) : null), [expanded, file.patch]);
  const language = useMemo(() => languageForPath(file.path), [file.path]);
  // Dans un texte, n'importe quelle phrase passerait pour une déclaration englobante.
  const sections = language !== undefined && !PROSE_LANGUAGES.has(language);
  const rows = useMemo(() => (parsed ? buildRows(parsed.hunks, reveal, sections) : []), [parsed, reveal, sections]);

  const onExpand = useCallback((row: GapRow) => setReveal((current) => expandGap(current, row)), []);

  const openFile = (): void => {
    const hunks = (parsed ?? parsePatch(file.patch)).hunks;
    useAppStore.getState().openFile(file.path, firstChangedLine(hunks));
  };

  const path = normalizePath(file.path);
  const { label } = STATUS_LABELS[file.status];
  const counts = countsLabel(file.additions, file.deletions);
  const changedLines = file.additions + file.deletions;
  const gapRows = rows.reduce((count, row) => count + (row.type === 'gap' ? 1 : 0), 0);
  const modeChanged = parsed !== null && parsed.oldMode !== null && parsed.newMode !== null && parsed.oldMode !== parsed.newMode;
  const incomplete = file.truncated || parsed?.incomplete === true;
  const empty = parsed !== null && parsed.hunks.length === 0 && !file.binary && !incomplete;

  return (
    <section ref={ref} className="diff-file" data-diff-file={file.path} data-expanded={expanded || undefined} aria-label={path}>
      <header className="diff-file-header">
        <button
          type="button"
          className="diff-file-toggle"
          aria-expanded={expanded}
          aria-controls={expanded ? bodyID : undefined}
          title={path}
          onClick={() => onToggle(file.path, !expanded)}
        >
          <ChevronRight className="diff-chevron" aria-hidden="true" />
          <StatusTile status={file.status} />
          <FilePath path={file.path} />
          <span className="sr-only">
            , {label}
            {counts ? `, ${counts}` : ''}
          </span>
        </button>
        {file.binary ? <Badge>binaire</Badge> : null}
        {incomplete ? (
          <Badge tone="warn" title="Le serveur n’a envoyé qu’une partie du patch">
            tronqué
          </Badge>
        ) : null}
        <LineCounts additions={file.additions} deletions={file.deletions} />
        <CopyButton text={file.patch} label="Copier le patch" />
        {file.status === 'deleted' ? null : (
          <IconButton label="Ouvrir le fichier" size="sm" onClick={openFile}>
            <SquareArrowOutUpRight />
          </IconButton>
        )}
      </header>

      {expanded && parsed ? (
        <div className="diff-file-body" id={bodyID}>
          {file.previousPath ? (
            <Note icon={<FileSymlink />}>
              Renommé depuis {normalizePath(file.previousPath)}
              {parsed.similarity !== null && parsed.similarity < 100 ? ` (contenu identique à ${parsed.similarity}\u{a0}%)` : ''}
            </Note>
          ) : null}
          {modeChanged ? (
            <Note icon={<Info />}>
              Droits modifiés : {parsed.oldMode} → {parsed.newMode}
            </Note>
          ) : null}
          {file.binary ? <Note icon={<Info />}>Fichier binaire : son contenu n’est pas affiché</Note> : null}
          {empty && !modeChanged && !file.previousPath ? (
            <Note icon={<Info />}>{file.status === 'added' ? 'Fichier vide' : 'Aucune ligne modifiée'}</Note>
          ) : null}
          {rows.length === 0 ? null : near ? (
            <DiffLines
              path={file.path}
              hunks={parsed.hunks}
              rows={rows}
              language={language}
              canOpen={file.status !== 'deleted'}
              onExpand={onExpand}
            />
          ) : (
            <div
              className="diff-placeholder"
              style={{ '--diff-line-rows': rows.length - gapRows, '--diff-gap-rows': gapRows } as CSSProperties}
            />
          )}
          {incomplete ? (
            <Note tone="warn" icon={<TriangleAlert />}>
              Patch tronqué par le serveur : la suite des modifications n’est pas affichée
              {file.status === 'deleted' ? '' : '. Ouvrez le fichier pour le voir en entier'}
            </Note>
          ) : null}
        </div>
      ) : null}

      {!expanded && deferred ? (
        <div className="diff-file-deferred">
          <span>Fichier volumineux, replié pour garder le panneau fluide</span>
          <Button size="sm" onClick={() => onToggle(file.path, true)}>
            Afficher les {formatInteger(changedLines)} lignes modifiées
          </Button>
        </div>
      ) : null}
    </section>
  );
});
