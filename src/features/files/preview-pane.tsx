import { AtSign, Code, Eye, File, FileX, FolderSearch } from 'lucide-react';
import { memo, useCallback, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { prepareText } from '@/features/files/code-lines';
import { CodeView, type LineTarget } from '@/features/files/code-view';
import { mentionFile, revealInExplorer } from '@/features/files/file-actions';
import { FileInfo } from '@/features/files/file-info';
import { describeFileType, detectFileKind, imageMime, isVectorImage } from '@/features/files/file-kind';
import { resolveDocumentLink } from '@/features/files/file-paths';
import { GIT_LABELS, type GitFile } from '@/features/files/git-index';
import { ImageView, type ImageDimensions } from '@/features/files/image-view';
import { loadPreview, type PreviewData } from '@/features/files/load-preview';
import { PathCrumbs } from '@/features/files/path-crumbs';
import { previewIDs } from '@/features/files/preview-tabs';
import { Scanner } from '@/features/lutin/scanner';
import { formatBytes, formatInteger, plural } from '@/lib/format';
import { languageForPath } from '@/lib/highlight';
import { basename } from '@/lib/path';
import { useResource } from '@/lib/use-resource';
import { isDesktop } from '@/platform/backend';
import { useAppStore } from '@/state/app-store';
import { Badge, type Tone } from '@/ui/badge';
import { Button, IconButton } from '@/ui/button';
import { CopyButton } from '@/ui/code-block';
import { Markdown } from '@/ui/markdown';
import { EmptyState, ErrorState, LoadingState } from '@/ui/states';
import { Segmented, type SegmentOption } from '@/ui/tabs';

type ViewMode = 'rendered' | 'source';

const VIEW_MODES: readonly SegmentOption<ViewMode>[] = [
  { value: 'rendered', label: 'Rendu', icon: <Eye /> },
  { value: 'source', label: 'Source', icon: <Code /> },
];

/** Au-delà, mettre un document en page coûterait trop cher : seule sa source est montrée. */
const MAX_RENDERED_LENGTH = 200_000;

const GIT_TONES: Record<GitFile['status'], Tone> = { added: 'ok', modified: 'warn', deleted: 'err' };

interface PreviewPaneProps {
  directory: string;
  /** Chemin du fichier, relatif au projet. */
  path: string;
  /** Onglet affiché. Les autres restent montés, cachés, pour garder contenu et défilement. */
  active: boolean;
  /** État git du fichier, s'il a changé. */
  git: GitFile | undefined;
  /** Ligne à montrer et à mettre en évidence. */
  target: LineTarget | null;
  onTargetApplied: (path: string, nonce: number) => void;
  /** Change quand le fichier a pu être modifié sur le disque : le contenu est alors relu. */
  stamp: string;
  /** Place comptée : les libellés des commandes cèdent la place à leurs icônes. */
  compact: boolean;
  onClose: (path: string) => void;
  onRevealDirectory: (path: string) => void;
  /** Ouvre un autre fichier du projet (lien d'un document). */
  onOpenPath: (path: string, line?: number) => void;
  /** Un lien du document désigne quelque chose hors du projet. */
  onOutsideLink: (href: string) => void;
}

/** Un fichier ouvert : son chemin et ses actions, son contenu selon sa nature, et sa ligne d'état. */
export const PreviewPane = memo(function PreviewPane({
  directory,
  path,
  active,
  git,
  target,
  onTargetApplied,
  stamp,
  compact,
  onClose,
  onRevealDirectory,
  onOpenPath,
  onOutsideLink,
}: PreviewPaneProps) {
  const ids = previewIDs(path);
  const kind = detectFileKind(path);
  const vector = isVectorImage(path);
  const resource = useResource(`fichiers-apercu|${directory}|${path}`, (signal) => loadPreview(directory, path, signal));
  const data: PreviewData | undefined = resource.data;

  const [mode, setMode] = useState<ViewMode>(target ? 'source' : 'rendered');
  const [seenTarget, setSeenTarget] = useState(target?.nonce ?? 0);
  // Une ligne visée n'a de sens que dans la source : on y bascule à chaque nouvelle demande.
  if (target && target.nonce !== seenTarget) {
    setSeenTarget(target.nonce);
    setMode('source');
  }

  const [dimensions, setDimensions] = useState<ImageDimensions | null>(null);
  const applyTarget = useCallback((nonce: number) => onTargetApplied(path, nonce), [onTargetApplied, path]);

  const seenStamp = useRef(stamp);
  const { reload } = resource;
  useEffect(() => {
    // Un aperçu caché attend d'être affiché pour se relire : inutile de charger ce qu'on ne regarde pas.
    if (!active || seenStamp.current === stamp) return;
    seenStamp.current = stamp;
    reload();
  }, [active, stamp, reload]);

  const text = data?.kind === 'text' ? data : null;
  const prepared = useMemo(() => (text ? prepareText(text.text, text.truncated) : null), [text]);
  const vectorBlob = useMemo(
    () => (text && vector && !text.truncated ? new Blob([text.text], { type: imageMime(path) }) : null),
    [text, vector, path],
  );
  const canRender = text !== null && !text.truncated && (vector || (kind === 'markdown' && text.text.length <= MAX_RENDERED_LENGTH));
  const rendered = canRender && mode === 'rendered';

  const onDocumentClick = (event: MouseEvent<HTMLDivElement>): void => {
    const link = event.target instanceof Element ? event.target.closest('a') : null;
    const href = link?.getAttribute('href');
    if (!href) return;
    const destination = resolveDocumentLink(directory, path, href);
    // Un lien du web suit la voie ordinaire du kit ; tout le reste se résout depuis ce document.
    if (destination.kind === 'external') return;
    event.preventDefault();
    event.stopPropagation();
    if (destination.kind === 'path') onOpenPath(destination.path, destination.line);
    else if (!href.trim().startsWith('#')) onOutsideLink(href);
  };

  let body: ReactNode;
  if (resource.status === 'loading' || resource.status === 'idle') {
    body = <LoadingState label="Lecture du fichier…" />;
  } else if (!data) {
    body = <ErrorState title="Impossible de lire le fichier" message={resource.error} onRetry={reload} />;
  } else if (data.kind === 'missing') {
    body =
      git?.status === 'deleted' ? (
        <EmptyState
          icon={<FileX />}
          title="Fichier supprimé"
          description="Ce fichier n’existe plus sur le disque ; sa suppression n’est pas encore validée."
          action={
            <Button size="sm" onClick={() => useAppStore.getState().openWorkbench('diff')}>
              Voir les modifications
            </Button>
          }
        />
      ) : (
        <EmptyState
          icon={<FileX />}
          title="Fichier introuvable"
          description={<span className="mono selectable">{path}</span>}
          action={
            <Button size="sm" onClick={() => onClose(path)}>
              Fermer l’onglet
            </Button>
          }
        />
      );
  } else if (data.kind === 'opaque') {
    body = <FileInfo path={path} reason={data.reason} size={data.size} />;
  } else if (data.kind === 'image') {
    body = <ImageView blob={data.blob} name={basename(path)} vector={false} onDimensions={setDimensions} />;
  } else if (!prepared || prepared.lineCount === 0) {
    body = <EmptyState icon={<File />} title="Fichier vide" description="Ce fichier ne contient rien." />;
  } else if (rendered && vectorBlob) {
    body = <ImageView blob={vectorBlob} name={basename(path)} vector onDimensions={setDimensions} />;
  } else if (rendered) {
    body = (
      <div className="files-doc scroll" role="group" aria-label={`Document ${basename(path)}`} tabIndex={0} onClickCapture={onDocumentClick}>
        <div className="files-doc-page">
          <Markdown text={data.text} />
        </div>
      </div>
    );
  } else {
    body = (
      <CodeView
        text={prepared.text}
        lineCount={prepared.lineCount}
        columns={prepared.columns}
        language={languageForPath(path)}
        target={target}
        onTargetApplied={applyTarget}
        truncated={data.truncated}
        label={`Contenu de ${basename(path)}`}
      />
    );
  }

  const facts: string[] = [describeFileType(path)];
  if (prepared && prepared.lineCount > 0 && !(rendered && vectorBlob)) facts.push(plural(prepared.lineCount, 'ligne'));
  if (dimensions && (data?.kind === 'image' || (rendered && vectorBlob))) {
    facts.push(`${formatInteger(dimensions.width)} × ${formatInteger(dimensions.height)} px`);
  }
  const size = data && data.kind !== 'missing' ? data.size : null;
  if (size !== null) facts.push(formatBytes(size));

  return (
    <div id={ids.panel} className="files-pane" role="tabpanel" aria-labelledby={ids.tab} hidden={!active}>
      <header className="files-pathbar">
        <PathCrumbs path={path} onRevealDirectory={onRevealDirectory} />
        <CopyButton text={path} label="Copier le chemin" />
        <span className="grow" />
        {canRender ? (
          <Segmented options={VIEW_MODES} value={mode} onChange={setMode} label="Affichage du fichier" size="sm" iconOnly={compact} />
        ) : null}
        <IconButton label="Mentionner dans le message" size="sm" onClick={() => mentionFile(path)}>
          <AtSign />
        </IconButton>
        {text ? <CopyButton text={text.text} label={text.truncated ? 'Copier le début du fichier' : 'Copier le contenu'} /> : null}
        {isDesktop() ? (
          <IconButton label="Afficher dans l’explorateur" size="sm" onClick={() => revealInExplorer(directory, path)}>
            <FolderSearch />
          </IconButton>
        ) : null}
      </header>

      <div className="files-pane-body">{body}</div>

      <footer className="files-status">
        <span className="files-status-facts truncate">{facts.join(' · ')}</span>
        {resource.refreshing ? <Scanner size="sm" /> : null}
        <span className="grow" />
        {data && resource.status === 'error' ? (
          <Badge tone="err" title={resource.error}>
            relecture impossible
          </Badge>
        ) : null}
        {text?.truncated ? (
          <Badge tone="warn" title="Le fichier est trop long : seul son début est affiché">
            aperçu tronqué
          </Badge>
        ) : null}
        {git ? (
          <span className="files-status-git">
            {git.additions > 0 ? <span className="files-status-add num">+{formatInteger(git.additions)}</span> : null}
            {git.deletions > 0 ? <span className="files-status-del num">{`−${formatInteger(git.deletions)}`}</span> : null}
            <Badge tone={GIT_TONES[git.status]}>{GIT_LABELS[git.status]}</Badge>
          </span>
        ) : null}
      </footer>
    </div>
  );
});
