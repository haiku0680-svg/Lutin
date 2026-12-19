import { Clapperboard, FileSearch, FolderTree, GitCompareArrows, Globe, SquareTerminal, X } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { AnalysisPanel } from '@/features/analysis/analysis-panel';
import { BrowserPanel } from '@/features/browser/browser-panel';
import { DiffPanel } from '@/features/diff/diff-panel';
import { FilesPanel } from '@/features/files/files-panel';
import { MediaStudio } from '@/features/media/media-studio';
import { TerminalPanel } from '@/features/terminal/terminal-panel';
import { useAppStore, type WorkbenchTab } from '@/state/app-store';
import { useSessionStore, useWorkDirectory } from '@/state/session-store';
import { IconButton } from '@/ui/button';
import { ErrorBoundary } from '@/ui/error-boundary';
import { EmptyState } from '@/ui/states';
import { tabIDs, Tabs, type TabItem } from '@/ui/tabs';

const TABS: readonly TabItem<WorkbenchTab>[] = [
  { id: 'diff', label: 'Modifications', icon: <GitCompareArrows /> },
  { id: 'files', label: 'Fichiers', icon: <FolderTree /> },
  { id: 'terminal', label: 'Terminal', icon: <SquareTerminal /> },
  { id: 'analysis', label: 'Analyse', icon: <FileSearch /> },
  { id: 'browser', label: 'Navigateur', icon: <Globe /> },
  { id: 'media', label: 'Média', icon: <Clapperboard /> },
];

const PANEL_NAMES: Record<WorkbenchTab, string> = {
  diff: 'les modifications',
  files: 'les fichiers',
  terminal: 'le terminal',
  browser: 'le navigateur',
  analysis: 'l’analyse statique',
  media: 'le studio multimédia',
};

const ID_PREFIX = 'workbench';

/**
 * L'atelier : le panneau de droite avec les modifications, les fichiers et le terminal.
 * Un onglet n'est monté qu'à sa première visite, puis reste monté (simplement caché) pour
 * garder son état : terminal connecté, fichier ouvert, position de défilement.
 */
export function Workbench() {
  const tab = useAppStore((state) => state.workbenchTab);
  const openWorkbench = useAppStore((state) => state.openWorkbench);
  const toggleWorkbench = useAppStore((state) => state.toggleWorkbench);
  const directory = useWorkDirectory();
  const sessionID = useSessionStore((state) => state.activeID);
  const [visited, setVisited] = useState<ReadonlySet<WorkbenchTab>>(() => new Set([tab]));

  useEffect(() => {
    setVisited((previous) => (previous.has(tab) ? previous : new Set([...previous, tab])));
  }, [tab]);

  const panel = (id: WorkbenchTab, content: (directory: string) => ReactNode): ReactNode => {
    const ids = tabIDs(ID_PREFIX, id);
    return (
      <div key={id} id={ids.panel} className="workbench-panel" role="tabpanel" aria-labelledby={ids.tab} hidden={tab !== id}>
        {visited.has(id) ? (
          directory !== null || id === 'analysis' || id === 'browser' || id === 'media' ? (
            <ErrorBoundary what={PANEL_NAMES[id]}>{content(directory ?? '')}</ErrorBoundary>
          ) : (
            <EmptyState
              mood="sleeping"
              title="Aucun dossier ouvert"
              description="Choisissez un projet dans la barre de titre pour voir ses fichiers et ses modifications."
            />
          )
        ) : null}
      </div>
    );
  };

  return (
    <aside className="workbench" aria-label="Atelier">
      <div className="workbench-head">
        <Tabs items={TABS} value={tab} onChange={openWorkbench} label="Outils de l’atelier" idPrefix={ID_PREFIX} />
        <span className="grow" />
        <IconButton label="Fermer l’atelier" shortcut="Mod+J" size="sm" onClick={toggleWorkbench}>
          <X />
        </IconButton>
      </div>
      {panel('diff', (current) => (
        <DiffPanel sessionID={sessionID} directory={current} />
      ))}
      {panel('files', (current) => (
        <FilesPanel directory={current} />
      ))}
      {panel('terminal', (current) => (
        <TerminalPanel directory={current} />
      ))}
      {panel('analysis', () => <AnalysisPanel />)}
      {panel('browser', () => <BrowserPanel />)}
      {panel('media', () => <MediaStudio />)}
    </aside>
  );
}
