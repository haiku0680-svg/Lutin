import { ArrowLeft, ChevronsDownUp, ChevronsUpDown, GitBranch, ListTree, RotateCw } from 'lucide-react';
import { countsLabel, LineCounts } from '@/features/diff/diff-file-label';
import { DiffScopeMenu } from '@/features/diff/diff-scope-menu';
import type { DiffTotals } from '@/features/diff/file-diffs';
import type { DiffSource } from '@/features/diff/refresh-events';
import type { Repository } from '@/features/diff/repository';
import type { DiffScope } from '@/features/diff/use-diff-data';
import { Scanner, scannerForMood } from '@/features/lutin/scanner';
import { useSessionMood } from '@/features/lutin/use-mood';
import { plural } from '@/lib/format';
import { IconButton } from '@/ui/button';
import { Segmented, type SegmentOption } from '@/ui/tabs';

const SOURCES: readonly SegmentOption<DiffSource>[] = [
  { value: 'session', label: 'Conversation', title: 'Ce que l’agent a modifié dans cette conversation' },
  { value: 'working', label: 'Non validé', title: 'Modifications du dossier pas encore validées dans git' },
  {
    value: 'branch',
    label: 'Branche',
    title: 'Tout ce que la branche apporte par rapport à sa base, modifications non validées comprises',
  },
  { value: 'committed', label: 'Commits', title: 'Ce que les commits de la branche apportent par rapport à sa base' },
];

/** Rappel de la branche courante et, pour les vues qui s'y comparent, de sa base. */
function BranchReminder({ source, repository }: { source: DiffSource; repository: Repository }) {
  const current = repository.current ?? 'commit détaché';
  const base = source === 'working' ? null : repository.base;
  const title = base ? `${current}, comparée à ${base}` : `Branche courante : ${current}`;
  return (
    <span className="diff-branch" title={title}>
      <GitBranch aria-hidden="true" />
      <span className="diff-branch-name">{current}</span>
      {base ? (
        <>
          <ArrowLeft className="diff-branch-arrow" role="img" aria-label="comparée à" />
          <span className="diff-branch-name" data-base="">
            {base}
          </span>
        </>
      ) : null}
    </span>
  );
}

/** Le scanner du lutin, tant que l'agent de la conversation travaille : d'autres modifications arrivent. */
function AgentActivity({ sessionID }: { sessionID: string }) {
  const { mode, tone } = scannerForMood(useSessionMood(sessionID));
  if (mode === 'off') return null;
  return (
    <span className="diff-activity" title="L’agent travaille : les modifications se mettent à jour">
      <Scanner mode={mode} tone={tone} size="sm" />
    </span>
  );
}

interface DiffHeaderProps {
  source: DiffSource;
  onSourceChange: (source: DiffSource) => void;
  sessionID: string | null;
  scope: DiffScope;
  onScopeChange: (scope: DiffScope) => void;
  repository: Repository;
  /** Nombre de fichiers affichés et leurs totaux ; `null` tant qu'il n'y a rien à compter. */
  summary: (DiffTotals & { files: number }) | null;
  refreshing: boolean;
  /** Absent : rien à recharger (pas de conversation ouverte). */
  onReload: (() => void) | undefined;
  anyExpanded: boolean;
  onToggleAll: () => void;
  indexOpen: boolean;
  onToggleIndex: () => void;
}

/** En-tête du panneau : source des modifications, portée ou branche, totaux et actions. */
export function DiffHeader({
  source,
  onSourceChange,
  sessionID,
  scope,
  onScopeChange,
  repository,
  summary,
  refreshing,
  onReload,
  anyExpanded,
  onToggleAll,
  indexOpen,
  onToggleIndex,
}: DiffHeaderProps) {
  const hasFiles = summary !== null && summary.files > 0;
  const counts = summary ? countsLabel(summary.additions, summary.deletions) : '';
  const canIndex = summary !== null && summary.files > 1;
  return (
    <header className="diff-header">
      <Segmented options={SOURCES} value={source} onChange={onSourceChange} label="Source des modifications" className="diff-source" />

      <div className="diff-actions">
        <IconButton
          label="Liste des fichiers"
          size="sm"
          // Désactivé, le bouton ne doit pas avoir l'air enclenché : la liste n'est pas là.
          active={indexOpen && canIndex}
          disabled={!canIndex}
          onClick={onToggleIndex}
        >
          <ListTree />
        </IconButton>
        <IconButton label={anyExpanded ? 'Tout replier' : 'Tout déplier'} size="sm" disabled={!hasFiles} onClick={onToggleAll}>
          {anyExpanded ? <ChevronsDownUp /> : <ChevronsUpDown />}
        </IconButton>
        <IconButton
          label="Actualiser"
          size="sm"
          className="diff-reload"
          data-busy={refreshing || undefined}
          disabled={onReload === undefined}
          onClick={onReload}
        >
          <RotateCw />
        </IconButton>
      </div>

      <div className="diff-meta">
        {source === 'session' ? (
          sessionID !== null ? (
            <DiffScopeMenu sessionID={sessionID} scope={scope} onChange={onScopeChange} />
          ) : null
        ) : repository.known === true ? (
          <BranchReminder source={source} repository={repository} />
        ) : null}
        <span className="diff-meta-space" />
        {source === 'session' && sessionID !== null ? <AgentActivity sessionID={sessionID} /> : null}
        {hasFiles ? (
          <span className="diff-totals">
            <span className="diff-totals-files">{plural(summary.files, 'fichier')}</span>
            <LineCounts additions={summary.additions} deletions={summary.deletions} />
            {counts ? <span className="sr-only">, {counts}</span> : null}
          </span>
        ) : null}
      </div>
    </header>
  );
}
