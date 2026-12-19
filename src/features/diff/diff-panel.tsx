import { RotateCw } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import '@/features/diff/diff.css';
import { DiffFileBlock } from '@/features/diff/diff-file';
import { DiffHeader } from '@/features/diff/diff-header';
import { DiffIndex } from '@/features/diff/diff-index';
import { isLargeFile, sumTotals, type DiffFile } from '@/features/diff/file-diffs';
import type { DiffSource } from '@/features/diff/refresh-events';
import type { Repository } from '@/features/diff/repository';
import { useDiffData, type DiffScope } from '@/features/diff/use-diff-data';
import { useRepository } from '@/features/diff/use-repository';
import { useSessionMood } from '@/features/lutin/use-mood';
import { isBoolean, loadPreference, savePreference } from '@/lib/storage';
import { useIsBusy } from '@/state/session-store';
import { Button } from '@/ui/button';
import { EmptyState, ErrorState, LoadingState } from '@/ui/states';

export interface DiffPanelProps {
  /** Conversation dont on montre les modifications ; `null` tant qu'aucune n'est ouverte. */
  sessionID: string | null;
  directory: string;
}

type ScopeKind = 'last' | 'all';

const isSourceOrNull = (value: unknown): value is DiffSource | null =>
  value === null || value === 'session' || value === 'working' || value === 'branch' || value === 'committed';

const isScopeKind = (value: unknown): value is ScopeKind => value === 'last' || value === 'all';

const NO_OVERRIDES: Readonly<Record<string, boolean>> = {};

/** Ouvert par défaut, sauf les fichiers volumineux ; le choix de l'utilisateur l'emporte. */
const isExpanded = (file: DiffFile, overrides: Readonly<Record<string, boolean>>): boolean =>
  overrides[file.path] ?? !isLargeFile(file);

/** Bloc du fichier `path` dans la zone de défilement, s'il est affiché. */
function blockOf(root: HTMLElement | null, path: string): HTMLElement | null {
  for (const block of root?.querySelectorAll<HTMLElement>('[data-diff-file]') ?? []) {
    if (block.dataset.diffFile === path) return block;
  }
  return null;
}

/** Le lutin au travail, tant que l'agent n'a encore rien modifié pendant ce tour. */
function WaitingForChanges({ sessionID }: { sessionID: string }) {
  const mood = useSessionMood(sessionID);
  return (
    <EmptyState
      mood={mood === 'idle' || mood === 'sleeping' ? 'working' : mood}
      title="Rien pour l’instant"
      description="Les modifications de l’agent apparaîtront ici au fil de son travail."
    />
  );
}

interface NothingProps {
  source: DiffSource;
  scope: DiffScope;
  repository: Repository;
  onShowAll: () => void;
  onShowLast: () => void;
}

/** « Aucune modification » : le lutin au repos, et la raison propre à la vue choisie. */
function Nothing({ source, scope, repository, onShowAll, onShowLast }: NothingProps) {
  let description: string;
  let action: ReactNode = null;
  if (source === 'session') {
    if (scope.kind === 'last') {
      description = 'Le dernier tour n’a modifié aucun fichier.';
      action = (
        <Button size="sm" onClick={onShowAll}>
          Voir toute la conversation
        </Button>
      );
    } else if (scope.kind === 'turn') {
      description = 'Ce tour n’a modifié aucun fichier.';
      action = (
        <Button size="sm" onClick={onShowLast}>
          Revenir au dernier tour
        </Button>
      );
    } else {
      description = 'Cette conversation n’a modifié aucun fichier.';
    }
  } else if (source === 'working') {
    description = 'Tout est validé : le dossier est identique au dernier commit.';
  } else if (repository.current !== null && repository.current === repository.base) {
    description = `Vous êtes sur la branche de base (${repository.base}) : il n’y a rien à lui comparer.`;
  } else if (source === 'branch') {
    description = repository.base ? `La branche est identique à sa base (${repository.base}).` : 'La branche est identique à sa base.';
  } else {
    description = repository.base
      ? `Aucun commit sur cette branche depuis sa base (${repository.base}).`
      : 'Aucun commit sur cette branche depuis sa base.';
  }
  return <EmptyState mood="idle" title="Aucune modification" description={description} action={action} />;
}

/**
 * Les modifications : ce que l'agent a changé dans la conversation, ou l'état du dépôt git
 * (non validé, branche, commits), fichier par fichier, en vue unifiée.
 */
export function DiffPanel({ sessionID, directory }: DiffPanelProps) {
  const [storedSource, setStoredSource] = useState(() => loadPreference<DiffSource | null>('diff.source', null, isSourceOrNull));
  const [scopeKind, setScopeKind] = useState(() => loadPreference<ScopeKind>('diff.scope', 'last', isScopeKind));
  const [turn, setTurn] = useState<{ sessionID: string; messageID: string } | null>(null);
  const [indexOpen, setIndexOpen] = useState(() => loadPreference('diff.index', true, isBoolean));
  const [overrides, setOverrides] = useState(NO_OVERRIDES);
  const [current, setCurrent] = useState<string | null>(null);
  const scroller = useRef<HTMLDivElement>(null);

  // Tant que l'utilisateur n'a rien choisi, on montre ce qui a le plus de chances de
  // l'intéresser : la conversation ouverte, sinon l'état du dossier.
  const source: DiffSource = storedSource ?? (sessionID !== null ? 'session' : 'working');
  const scope = useMemo<DiffScope>(
    () => (turn !== null && turn.sessionID === sessionID ? { kind: 'turn', messageID: turn.messageID } : { kind: scopeKind }),
    [turn, sessionID, scopeKind],
  );

  const repository = useRepository(directory);
  const data = useDiffData({ source, sessionID, directory, scope });
  const busy = useIsBusy(sessionID);
  const files = data.files;

  // Changer de vue repart d'une page blanche : replis et position de lecture ne valent
  // que pour la liste qu'on avait sous les yeux.
  const view = `${source}|${directory}|${sessionID ?? ''}|${scope.kind === 'turn' ? scope.messageID : scope.kind}`;
  const [seenView, setSeenView] = useState(view);
  if (seenView !== view) {
    setSeenView(view);
    setOverrides(NO_OVERRIDES);
    setCurrent(null);
  }
  useEffect(() => {
    if (scroller.current) scroller.current.scrollTop = 0;
  }, [view]);

  const changeSource = (next: DiffSource): void => {
    setStoredSource(next);
    savePreference('diff.source', next);
  };

  const changeScope = useCallback(
    (next: DiffScope): void => {
      if (next.kind === 'turn') {
        if (sessionID !== null) setTurn({ sessionID, messageID: next.messageID });
        return;
      }
      setTurn(null);
      setScopeKind(next.kind);
      savePreference('diff.scope', next.kind);
    },
    [sessionID],
  );

  // Les boutons des états vides disparaissent avec l'état qu'ils quittent : sans relais, le
  // focus retomberait sur la page et la navigation au clavier repartirait du début.
  const panel = useRef<HTMLElement>(null);
  const focusAfter = (selector: string): void => {
    setTimeout(() => panel.current?.querySelector<HTMLElement>(selector)?.focus({ preventScroll: true }), 0);
  };
  const showSource = (next: DiffSource): void => {
    changeSource(next);
    focusAfter('.diff-source [aria-checked="true"]');
  };
  const showScope = (next: DiffScope): void => {
    changeScope(next);
    focusAfter('.diff-scope');
  };

  const toggleIndex = (): void => {
    setIndexOpen(!indexOpen);
    savePreference('diff.index', !indexOpen);
  };

  const toggleFile = useCallback((path: string, expanded: boolean): void => {
    if (!expanded) {
      // Replié depuis son en-tête collant, le fichier doit rester sous les yeux : sans ce
      // recalage, on se retrouverait au milieu d'un des fichiers suivants.
      const node = scroller.current;
      const block = blockOf(node, path);
      if (block && node && block.offsetTop < node.scrollTop) node.scrollTop = block.offsetTop;
    }
    setOverrides((previous) => ({ ...previous, [path]: expanded }));
  }, []);

  const anyExpanded = files?.some((file) => isExpanded(file, overrides)) ?? false;
  const toggleAll = (): void => {
    setOverrides(Object.fromEntries((files ?? []).map((file) => [file.path, !anyExpanded])));
    if (scroller.current) scroller.current.scrollTop = 0;
  };

  const jumpTo = useCallback((path: string): void => {
    const node = scroller.current;
    const block = blockOf(node, path);
    if (!block || !node) return;
    node.scrollTop = block.offsetTop;
    setCurrent(path);
    block.querySelector<HTMLButtonElement>('.diff-file-toggle')?.focus({ preventScroll: true });
  }, []);

  const showIndex = indexOpen && files !== undefined && files.length > 1;

  // Fichier en cours de lecture, pour le repérer dans la liste : le dernier dont le début
  // a atteint le haut de la zone de défilement.
  const frame = useRef(0);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);
  const onScroll = (): void => {
    if (!showIndex) return;
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      const node = scroller.current;
      if (!node) return;
      let reading: string | null = null;
      for (const block of node.querySelectorAll<HTMLElement>('[data-diff-file]')) {
        if (block.offsetTop > node.scrollTop + 1) break;
        reading = block.dataset.diffFile ?? null;
      }
      setCurrent(reading);
    });
  };

  const summary = useMemo(() => (files ? { files: files.length, ...sumTotals(files) } : null), [files]);

  let body: ReactNode;
  if (source !== 'session' && repository.known === false) {
    body = (
      <EmptyState
        mood="idle"
        title="Pas de dépôt git ici"
        description="Ce dossier n’est pas suivi par git : seules les modifications d’une conversation peuvent être affichées."
        action={
          sessionID !== null ? (
            <Button size="sm" onClick={() => showSource('session')}>
              Voir la conversation
            </Button>
          ) : undefined
        }
      />
    );
  } else if (data.status === 'idle') {
    body = (
      <EmptyState
        mood="sleeping"
        title="Aucune conversation ouverte"
        description="Ouvrez une conversation pour voir ce que l’agent y modifie."
        action={
          repository.known === true ? (
            <Button size="sm" onClick={() => showSource('working')}>
              Voir les modifications non validées
            </Button>
          ) : undefined
        }
      />
    );
  } else if (files === undefined) {
    body =
      data.status === 'error' ? (
        <ErrorState title="Impossible de charger les modifications" message={data.error} onRetry={data.reload} />
      ) : (
        <LoadingState label="Chargement des modifications…" />
      );
  } else if (files.length === 0) {
    body =
      source === 'session' && busy && sessionID !== null && scope.kind === 'last' ? (
        <WaitingForChanges sessionID={sessionID} />
      ) : (
        <Nothing
          source={source}
          scope={scope}
          repository={repository}
          onShowAll={() => showScope({ kind: 'all' })}
          onShowLast={() => showScope({ kind: 'last' })}
        />
      );
  } else {
    body = files.map((file) => (
      <DiffFileBlock
        key={file.path}
        file={file}
        expanded={isExpanded(file, overrides)}
        deferred={overrides[file.path] === undefined && isLargeFile(file)}
        onToggle={toggleFile}
      />
    ));
  }

  const listed = files !== undefined && files.length > 0 && !(source !== 'session' && repository.known === false);

  return (
    <section ref={panel} className="diff-panel" aria-label="Modifications">
      <DiffHeader
        source={source}
        onSourceChange={changeSource}
        sessionID={sessionID}
        scope={scope}
        onScopeChange={changeScope}
        repository={repository}
        summary={listed ? summary : null}
        refreshing={data.refreshing}
        onReload={data.status === 'idle' ? undefined : data.reload}
        anyExpanded={anyExpanded}
        onToggleAll={toggleAll}
        indexOpen={indexOpen}
        onToggleIndex={toggleIndex}
      />
      {data.status === 'error' && listed ? (
        <div className="diff-stale" role="status">
          <span className="diff-stale-text selectable">Actualisation impossible : {data.error}</span>
          <Button size="sm" variant="ghost" icon={<RotateCw />} onClick={data.reload}>
            Réessayer
          </Button>
        </div>
      ) : null}
      {showIndex && listed ? <DiffIndex files={files} current={current ?? files[0]?.path ?? null} onJump={jumpTo} /> : null}
      <div ref={scroller} className="diff-scroll scroll-y" data-list={listed || undefined} onScroll={onScroll}>
        {body}
      </div>
    </section>
  );
}
