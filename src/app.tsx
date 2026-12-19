import { useEffect, useState } from 'react';
import { DashboardView } from '@/features/dashboard/dashboard-view';
import { ExtensionsHub } from '@/features/extensions/extensions-hub';
import { CommandPalette } from '@/features/palette/command-palette';
import { SessionSidebar } from '@/features/sessions/session-sidebar';
import { SettingsView } from '@/features/settings/settings-view';
import { ActivityRail } from '@/features/shell/activity-rail';
import { BootScreen } from '@/features/shell/boot-screen';
import { ChatView } from '@/features/shell/chat-view';
import '@/features/shell/shell.css';
import { StatusBar } from '@/features/shell/status-bar';
import { TitleBar } from '@/features/shell/title-bar';
import { useBackgroundRequests } from '@/features/shell/use-background-requests';
import { useGlobalHotkeys } from '@/features/shell/use-global-hotkeys';
import { Workbench } from '@/features/shell/workbench';
import { useVoiceRuntime } from '@/features/voice/use-voice-runtime';
import { SIDEBAR_WIDTH, useAppStore, WORKBENCH_WIDTH } from '@/state/app-store';
import { boot } from '@/state/boot';
import { ErrorBoundary } from '@/ui/error-boundary';
import { ResizeHandle } from '@/ui/resize-handle';
import { Toaster } from '@/ui/toaster';

/** Vue « conversations » : liste des sessions, fil, atelier. Reste montée même cachée. */
function ConversationLayout({ hidden }: { hidden: boolean }) {
  const sidebarOpen = useAppStore((state) => state.sidebarOpen);
  const sidebarWidth = useAppStore((state) => state.sidebarWidth);
  const setSidebarWidth = useAppStore((state) => state.setSidebarWidth);
  const workbenchOpen = useAppStore((state) => state.workbenchOpen);
  const workbenchWidth = useAppStore((state) => state.workbenchWidth);
  const setWorkbenchWidth = useAppStore((state) => state.setWorkbenchWidth);

  // L'atelier n'est monté qu'à sa première ouverture, puis seulement caché : le terminal
  // garde ainsi sa connexion quand on replie le panneau.
  const [workbenchMounted, setWorkbenchMounted] = useState(workbenchOpen);
  useEffect(() => {
    if (workbenchOpen) setWorkbenchMounted(true);
  }, [workbenchOpen]);

  return (
    <div className="shell-conversation" hidden={hidden}>
      <div className="shell-sidebar" style={{ width: sidebarWidth }} hidden={!sidebarOpen}>
        <ErrorBoundary what="la liste des conversations">
          <SessionSidebar />
        </ErrorBoundary>
      </div>
      {sidebarOpen ? (
        <ResizeHandle
          value={sidebarWidth}
          min={SIDEBAR_WIDTH.min}
          max={SIDEBAR_WIDTH.max}
          defaultValue={SIDEBAR_WIDTH.initial}
          onChange={setSidebarWidth}
          panel="before"
          label="Largeur de la liste des conversations"
        />
      ) : null}
      <ChatView />
      {workbenchOpen ? (
        <ResizeHandle
          value={workbenchWidth}
          min={WORKBENCH_WIDTH.min}
          max={WORKBENCH_WIDTH.max}
          defaultValue={WORKBENCH_WIDTH.initial}
          onChange={setWorkbenchWidth}
          panel="after"
          label="Largeur de l’atelier"
        />
      ) : null}
      {workbenchMounted ? (
        <div className="shell-workbench" style={{ width: workbenchWidth }} hidden={!workbenchOpen}>
          <Workbench />
        </div>
      ) : null}
    </div>
  );
}

function Workspace() {
  const view = useAppStore((state) => state.view);
  return (
    <>
      <div className="shell-body" data-modal-inert="">
        <ActivityRail />
        <main className="shell-main">
          <ConversationLayout hidden={view !== 'chat'} />
          {view === 'dashboard' ? (
            <ErrorBoundary what="le tableau de bord">
              <DashboardView />
            </ErrorBoundary>
          ) : null}
          {view === 'extensions' ? (
            <ErrorBoundary what="les extensions">
              <ExtensionsHub />
            </ErrorBoundary>
          ) : null}
          {view === 'settings' ? (
            <ErrorBoundary what="les réglages">
              <SettingsView />
            </ErrorBoundary>
          ) : null}
        </main>
      </div>
      <StatusBar />
      <ErrorBoundary what="la palette de commandes" compact>
        <CommandPalette />
      </ErrorBoundary>
    </>
  );
}

export function App() {
  const ready = useAppStore((state) => state.boot.phase === 'ready');
  const snowfallEnabled = useAppStore((state) => state.snowfallEnabled);
  useGlobalHotkeys();
  useVoiceRuntime();
  useBackgroundRequests();

  useEffect(() => {
    void boot();
  }, []);

  useEffect(() => {
    document.documentElement.dataset.softUi = snowfallEnabled ? 'true' : 'false';
  }, [snowfallEnabled]);

  return (
    <div className="shell" data-snowfall={snowfallEnabled || undefined}>
      <TitleBar />
      {ready ? <Workspace /> : <BootScreen />}
      <Toaster />
    </div>
  );
}
