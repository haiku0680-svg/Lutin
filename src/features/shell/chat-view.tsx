import { Snowfall } from '@/features/shell/snowfall';
import { CornerLeftUp, PanelLeftClose, PanelLeftOpen, PanelRightClose, PanelRightOpen } from 'lucide-react';
import { MessageList } from '@/features/chat/message-list';
import { RewindDialog } from '@/features/chat/rewind-dialog';
import { Composer } from '@/features/composer/composer';
import { GoalPanel } from '@/features/goals/goal-panel';
import { ActivityLine } from '@/features/lutin/activity-line';
import { Welcome } from '@/features/shell/welcome';
import { basename } from '@/lib/path';
import { useAppStore } from '@/state/app-store';
import { useActiveSession, useSessionStore } from '@/state/session-store';
import { Badge } from '@/ui/badge';
import { IconButton } from '@/ui/button';
import { ErrorBoundary } from '@/ui/error-boundary';

function ChatHeader() {
  const session = useActiveSession();
  const activeID = useSessionStore((state) => state.activeID);
  const select = useSessionStore((state) => state.select);
  const sidebarOpen = useAppStore((state) => state.sidebarOpen);
  const toggleSidebar = useAppStore((state) => state.toggleSidebar);
  const workbenchOpen = useAppStore((state) => state.workbenchOpen);
  const toggleWorkbench = useAppStore((state) => state.toggleWorkbench);

  const title = activeID === null ? 'Nouvelle conversation' : (session?.title ?? 'Conversation sans titre');
  return (
    <header className="chat-header">
      <IconButton
        label={sidebarOpen ? 'Masquer la liste des conversations' : 'Afficher la liste des conversations'}
        shortcut="Mod+B"
        onClick={toggleSidebar}
      >
        {sidebarOpen ? <PanelLeftClose /> : <PanelLeftOpen />}
      </IconButton>
      {session?.parentID ? (
        <IconButton label="Revenir à la conversation parente" onClick={() => select(session.parentID ?? null)}>
          <CornerLeftUp />
        </IconButton>
      ) : null}
      <h1 className="chat-title truncate" title={title}>
        {title}
      </h1>
      {session ? (
        <Badge title={session.location.directory}>{basename(session.location.directory)}</Badge>
      ) : null}
      {session?.parentID ? <Badge tone="think">sous-conversation</Badge> : null}
      <span className="grow" />
      <IconButton label={workbenchOpen ? 'Masquer l’atelier' : 'Afficher l’atelier'} shortcut="Mod+J" onClick={toggleWorkbench}>
        {workbenchOpen ? <PanelRightClose /> : <PanelRightOpen />}
      </IconButton>
    </header>
  );
}

/**
 * Colonne centrale : en-tête, fil de la conversation (ou accueil), puis le quai du bas
 * avec la ligne d'activité de l'agent et le compositeur.
 */
export function ChatView() {
  const snow = useAppStore((state) => state.snowfallEnabled);
  const activeID = useSessionStore((state) => state.activeID);
  return (
    <section className="chat" aria-label="Conversation">
      <ChatHeader />
      <RewindDialog key={activeID} sessionId={activeID} />
      <div className="chat-body">
        {activeID === null ? (
          <Welcome />
        ) : (
          <ErrorBoundary what="le fil de la conversation">
            {/* La clé remet à zéro l'état local du fil (défilement, replis) à chaque conversation. */}
            <MessageList key={activeID} sessionID={activeID} />
          </ErrorBoundary>
        )}
      </div>
      <div className="chat-dock">
        {snow && <Snowfall />}
        <div className="chat-column">
          <ActivityLine sessionID={activeID} />
          <GoalPanel id={activeID} />
          <ErrorBoundary what="le compositeur" compact>
            <Composer sessionID={activeID} />
          </ErrorBoundary>
        </div>
      </div>
    </section>
  );
}
