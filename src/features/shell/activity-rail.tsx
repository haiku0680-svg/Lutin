import { Clapperboard, Columns2, FileSearch, Globe, LayoutDashboard, MessagesSquare, Puzzle, Settings, SquareTerminal, type LucideIcon } from 'lucide-react';
import { shortcutLabel } from '@/lib/hotkeys';
import { useAppStore, type View, type WorkbenchTab } from '@/state/app-store';
import { useSessionStore } from '@/state/session-store';

interface RailItem {
  view: View;
  label: string;
  icon: LucideIcon;
  shortcut: string;
}

const VIEWS: readonly RailItem[] = [
  { view: 'chat', label: 'Conversations', icon: MessagesSquare, shortcut: 'Mod+1' },
  { view: 'dashboard', label: 'Tableau de bord', icon: LayoutDashboard, shortcut: 'Mod+2' },
  { view: 'extensions', label: 'Extensions', icon: Puzzle, shortcut: 'Mod+3' },
];

const SETTINGS: RailItem = { view: 'settings', label: 'Réglages', icon: Settings, shortcut: 'Mod+,' };

const TOOLS: readonly { tab: WorkbenchTab; label: string; icon: LucideIcon }[] = [
  { tab: 'analysis', label: 'Reverse engineering', icon: FileSearch },
  { tab: 'browser', label: 'Navigateur intégré', icon: Globe },
  { tab: 'terminal', label: 'Terminal', icon: SquareTerminal },
  { tab: 'media', label: 'Création multimédia', icon: Clapperboard },
];

function RailButton({ item, current, badge }: { item: RailItem; current: View; badge?: 'attention' | 'unread' | null }) {
  const setView = useAppStore((state) => state.setView);
  const Icon = item.icon;
  const active = item.view === current;
  const suffix = badge === 'attention' ? ' — une réponse est attendue' : badge === 'unread' ? ' — du nouveau' : '';
  return (
    <button
      type="button"
      className="shell-rail-button"
      aria-label={`${item.label}${suffix}`}
      aria-current={active ? 'page' : undefined}
      title={`${item.label} (${shortcutLabel(item.shortcut)})`}
      onClick={() => setView(item.view)}
    >
      <Icon aria-hidden="true" />
      <span className="shell-rail-label">{item.label}</span>
      {badge ? <span className="shell-rail-badge" data-kind={badge} aria-hidden="true" /> : null}
    </button>
  );
}

/** Rail vertical de gauche : les vues de l'app, puis l'atelier et les réglages en bas. */
export function ActivityRail() {
  const view = useAppStore((state) => state.view);
  const workbenchOpen = useAppStore((state) => state.workbenchOpen);
  const toggleWorkbench = useAppStore((state) => state.toggleWorkbench);
  const workbenchTab = useAppStore((state) => state.workbenchTab);
  const openWorkbench = useAppStore((state) => state.openWorkbench);
  const setView = useAppStore((state) => state.setView);

  // Pastille sur « Conversations » : une question en attente prime sur une simple nouveauté.
  const badge = useSessionStore((state): 'attention' | 'unread' | null => {
    for (const list of Object.values(state.permissions)) if (list.length > 0) return 'attention';
    for (const list of Object.values(state.forms)) if (list.length > 0) return 'attention';
    for (const id of Object.keys(state.unread)) if (id !== state.activeID) return 'unread';
    return null;
  });

  return (
    <nav className="shell-rail" aria-label="Navigation principale">
      <span className="shell-rail-section-label">Espace</span>
      {VIEWS.map((item) => (
        <RailButton key={item.view} item={item} current={view} badge={item.view === 'chat' ? badge : null} />
      ))}
      <div className="shell-rail-divider" role="separator" aria-label="Outils" />
      <span className="shell-rail-section-label">Outils</span>
      {TOOLS.map(({ tab, label, icon: Icon }) => (
        <button
          key={tab}
          type="button"
          className="shell-rail-button"
          aria-label={label}
          aria-pressed={view === 'chat' && workbenchOpen && workbenchTab === tab}
          title={label}
          onClick={() => openWorkbench(tab)}
        >
          <Icon aria-hidden="true" />
          <span className="shell-rail-label">{label}</span>
        </button>
      ))}
      <div className="grow" />
      <span className="shell-rail-section-label">Application</span>
      <button
        type="button"
        className="shell-rail-button"
        aria-label="Atelier (modifications, fichiers, terminal)"
        aria-pressed={workbenchOpen && view === 'chat'}
        title={`Atelier (${shortcutLabel('Mod+J')})`}
        onClick={() => {
          if (view !== 'chat') {
            setView('chat');
            if (!workbenchOpen) toggleWorkbench();
          } else {
            toggleWorkbench();
          }
        }}
      >
        <Columns2 aria-hidden="true" />
        <span className="shell-rail-label">Atelier</span>
      </button>
      <RailButton item={SETTINGS} current={view} />
    </nav>
  );
}
