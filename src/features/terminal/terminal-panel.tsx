import '@xterm/xterm/css/xterm.css';
import '@/features/terminal/terminal.css';
import { ClipboardPaste, Copy, Eraser, TextSelect } from 'lucide-react';
import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type MouseEvent } from 'react';
import { api } from '@/api/endpoints';
import { LocalServerLink } from '@/features/terminal/local-server-link';
import { TerminalRegistry } from '@/features/terminal/terminal-registry';
import { TerminalSession } from '@/features/terminal/terminal-session';
import { TerminalBanner, TerminalCover } from '@/features/terminal/terminal-status-view';
import { shouldFocusOnReveal } from '@/features/terminal/terminal-focus';
import { TERMINAL_SHORTCUTS } from '@/features/terminal/terminal-keys';
import { focusOpenedMenu, TerminalTabBar, terminalTabDomID } from '@/features/terminal/terminal-tab-bar';
import { defaultTitle, FALLBACK_LABEL, shellChoices, shellLabel } from '@/features/terminal/terminal-titles';
import { serverUrlFromOutput } from '@/features/terminal/local-server-address';
import { useResource } from '@/lib/use-resource';
import { useAppStore } from '@/state/app-store';
import { isBackgroundLocked } from '@/ui/layers';
import { Menu, type MenuEntry } from '@/ui/menu';

export interface TerminalPanelProps {
  directory: string;
}

/** Délai d'apaisement du redimensionnement : un glissement de séparateur produit des dizaines de mesures. */
const FIT_DEBOUNCE_MS = 60;

type FocusTarget = { kind: 'terminal' } | { kind: 'tab'; id: string } | { kind: 'empty' };

function disposeSession(session: TerminalSession): void {
  session.dispose().catch((error: unknown) => {
    useAppStore.getState().reportError('Le terminal n’a pas pu être fermé', error);
  });
}

function userIsActive(): boolean | null {
  const activation = (navigator as Navigator & { userActivation?: { isActive: boolean } }).userActivation;
  return activation ? activation.isActive : null;
}

/**
 * Le terminal de l'atelier : des shells ouverts dans le dossier du projet, un par onglet.
 * Le panneau reste monté quand il est caché ; ses terminaux survivent aux changements de
 * dossier et ne sont supprimés qu'à leur fermeture ou au démontage du panneau.
 */
export function TerminalPanel({ directory }: TerminalPanelProps) {
  const [registry] = useState(() => new TerminalRegistry<TerminalSession>());
  const getView = useCallback(() => registry.view(directory), [registry, directory]);
  const view = useSyncExternalStore(registry.subscribe, getView);
  const themeID = useAppStore((state) => state.themeID);
  const [serverUrls, setServerUrls] = useState<Record<string, string>>({});

  const shellsResource = useResource('terminal-shells', () => api.server.shells());
  const shells = useMemo(() => shellChoices(shellsResource.data), [shellsResource.data]);

  const viewportRef = useRef<HTMLDivElement>(null);
  const sectionRef = useRef<HTMLElement>(null);
  const [visible, setVisible] = useState(false);
  /** Où poser le focus au prochain rendu, une fois sa cible en place. */
  const focusTarget = useRef<FocusTarget | null>(null);
  const latest = useRef({ directory, shells });
  useEffect(() => {
    latest.current = { directory, shells };
  });
  const panelID = useId();
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; selection: boolean } | null>(null);

  // Libération au démontage. Différée d'un tour : en mode strict, React démonte et
  // remonte aussitôt chaque composant, ce qui ne doit pas tuer les shells.
  const releaseTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** La page se ferme : plus rien ne doit être lancé. */
  const leaving = useRef(false);
  useEffect(() => {
    const timers = releaseTimer;
    if (timers.current !== null) clearTimeout(timers.current);
    timers.current = null;
    return () => {
      timers.current = setTimeout(() => {
        timers.current = null;
        for (const session of registry.clear()) disposeSession(session);
      }, 0);
    };
  }, [registry]);

  // Rechargement de la page : React ne démonte rien, les shells survivraient sans
  // propriétaire. On demande leur suppression pendant qu'il en est encore temps.
  useEffect(() => {
    const onPageHide = (): void => {
      // Le registre vidé passerait pour « jamais ouvert » : sans ce verrou, un terminal
      // neuf serait lancé dans la seconde qui reste, et survivrait à la page.
      leaving.current = true;
      for (const session of registry.clear()) session.releaseOnUnload();
    };
    window.addEventListener('pagehide', onPageHide);
    return () => window.removeEventListener('pagehide', onPageHide);
  }, [registry]);

  const openTerminal = useCallback(
    (command: string | null, focus: boolean, script?: string): void => {
      if (leaving.current) return;
      const target = latest.current.directory;
      // Identifiant tiré au sort : un compteur de module repartirait de zéro au rechargement
      // à chaud, alors que les terminaux déjà ouverts, eux, restent.
      const id = `t-${crypto.randomUUID()}`;
      const titlesBut = (self: TerminalSession | null): string[] =>
        registry
          .sessions(target)
          .filter((session) => session !== self)
          .map((session) => session.currentTitle);
      const label = script ? 'serveur web' : command ? shellLabel(command, latest.current.shells) : FALLBACK_LABEL;
      let output = '';
      let detected = false;
      const session = new TerminalSession({
        id,
        directory: target,
        title: defaultTitle(label, titlesBut(null)),
        command,
        args: script ? ['-NoProfile', '-Command', script] : undefined,
        onOutput: script ? (text) => {
          if (detected) return;
          output = (output + text).slice(-4096);
          const url = serverUrlFromOutput(output);
          if (!url) return;
          detected = true;
          setServerUrls((previous) => ({ ...previous, [id]: url }));
        } : undefined,
        titleFor: (launched, self) => script ? null : defaultTitle(shellLabel(launched, latest.current.shells), titlesBut(self)),
        onLeave: () => document.getElementById(terminalTabDomID(id))?.focus(),
        onChange: () => registry.touch(id),
      });
      registry.add(target, session);
      session.start();
      if (focus) focusTarget.current = { kind: 'terminal' };
    },
    [registry],
  );

  // Visibilité réelle du panneau : caché, il mesure zéro et rien ne doit être recalculé.
  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return undefined;
    let shown = false;
    let initial = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const measure = (): void => {
      const now = viewport.clientWidth > 0 && viewport.clientHeight > 0;
      if (now !== shown) {
        shown = now;
        if (now) {
          const active = document.activeElement;
          const reveal = shouldFocusOnReveal({
            initial,
            userActive: userIsActive(),
            // Un onglet cliqué à la souris garde lui aussi le focus : seul `:focus-visible`
            // distingue le parcours au clavier, qui ne doit pas être interrompu.
            keyboardOnTab:
              active instanceof HTMLElement && active.getAttribute('role') === 'tab' && active.matches(':focus-visible'),
            modalOpen: isBackgroundLocked(),
          });
          if (reveal) focusTarget.current ??= { kind: 'terminal' };
        }
        setVisible(now);
      }
      initial = false;
      if (timer !== null) clearTimeout(timer);
      timer = null;
      if (now) {
        timer = setTimeout(() => {
          timer = null;
          registry.active(latest.current.directory)?.fit();
        }, FIT_DEBOUNCE_MS);
      }
    };
    // Première mesure tout de suite : l'observateur n'est servi qu'au prochain affichage
    // d'une image, qu'une fenêtre en arrière-plan peut longtemps différer.
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(viewport);
    return () => {
      observer.disconnect();
      if (timer !== null) clearTimeout(timer);
    };
  }, [registry]);

  // Premier affichage pour ce dossier : un terminal s'ouvre de lui-même.
  useEffect(() => {
    if (visible && !view.started) openTerminal(null, false);
  }, [visible, view.started, openTerminal]);

  // Les écrans du dossier courant prennent place, ceux des autres dossiers se retirent sans mourir.
  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const here = new Set(registry.sessions(directory));
    for (const session of registry.all()) {
      if (here.has(session)) session.attach(viewport, session.id === view.activeID);
      else session.detach();
    }
    if (visible) registry.active(directory)?.fit();
  }, [registry, directory, view, visible]);

  // Le focus demandé est posé après le rendu qui a mis sa cible en place.
  useEffect(() => {
    const target = focusTarget.current;
    if (target === null) return;
    if (target.kind === 'terminal') {
      const active = registry.active(directory);
      if (!active || !visible) return;
      focusTarget.current = null;
      active.focus();
      return;
    }
    const element =
      target.kind === 'tab'
        ? document.getElementById(terminalTabDomID(target.id))
        : sectionRef.current?.querySelector<HTMLElement>('.term-cover button');
    focusTarget.current = null;
    element?.focus();
  });

  useEffect(() => {
    for (const session of registry.all()) session.applyAppearance();
    registry.active(latest.current.directory)?.fit();
  }, [registry, themeID]);

  const select = useCallback(
    (id: string, focusTerminal: boolean): void => {
      registry.activate(latest.current.directory, id);
      if (!focusTerminal) return;
      // Onglet déjà actif : aucun rendu ne suivra pour poser le focus.
      if (view.activeID === id) registry.find(id)?.focus();
      else focusTarget.current = { kind: 'terminal' };
    },
    [registry, view.activeID],
  );

  const close = useCallback(
    (id: string): void => {
      const fromTabBar = document.activeElement instanceof Element && document.activeElement.closest('.term-tabs') !== null;
      const session = registry.remove(id);
      setServerUrls((previous) => {
        if (!(id in previous)) return previous;
        const next = { ...previous };
        delete next[id];
        return next;
      });
      if (session) disposeSession(session);
      const next = registry.active(latest.current.directory);
      // Le focus suit le geste : au clavier dans la barre, il reste dans la barre ; sans
      // onglet restant, il va au bouton qui en ouvre un ; sinon, au terminal voisin.
      if (!next) focusTarget.current = { kind: 'empty' };
      else if (fromTabBar) focusTarget.current = { kind: 'tab', id: next.id };
      else if (view.activeID === id) focusTarget.current = { kind: 'terminal' };
    },
    [registry, view.activeID],
  );

  const rename = useCallback(
    (id: string, title: string): void => {
      registry
        .find(id)
        ?.rename(title)
        .catch((error: unknown) => useAppStore.getState().reportError('Renommage impossible', error));
    },
    [registry],
  );

  const active = view.tabs.find((tab) => tab.id === view.activeID);
  const activePhase = active?.phase;

  // Le focus attendait le shell dans l'écran, désormais recouvert par l'échec : il passe
  // au bouton « Réessayer », sans quoi le clavier tomberait dans une zone invisible.
  useEffect(() => {
    if (activePhase !== 'failed' || !viewportRef.current?.contains(document.activeElement)) return;
    sectionRef.current?.querySelector<HTMLElement>('.term-cover button')?.focus();
  }, [activePhase]);

  const activeSession = (): TerminalSession | undefined => (view.activeID ? registry.find(view.activeID) : undefined);

  const onContextMenu = (event: MouseEvent<HTMLDivElement>): void => {
    const session = activeSession();
    if (!session) return;
    event.preventDefault();
    setContextMenu({ x: event.clientX, y: event.clientY, selection: session.hasSelection() });
    focusOpenedMenu('term-context-menu');
  };

  const contextItems: MenuEntry[] = [
    {
      id: 'copy',
      label: 'Copier',
      icon: <Copy />,
      shortcut: TERMINAL_SHORTCUTS.copy,
      disabled: !contextMenu?.selection,
      onSelect: () => activeSession()?.copy(),
    },
    { id: 'paste', label: 'Coller', icon: <ClipboardPaste />, shortcut: TERMINAL_SHORTCUTS.paste, onSelect: () => activeSession()?.paste() },
    { id: 'select-all', label: 'Tout sélectionner', icon: <TextSelect />, onSelect: () => activeSession()?.selectAll() },
    { type: 'separator', id: 'separator' },
    { id: 'clear', label: 'Effacer l’écran', icon: <Eraser />, onSelect: () => activeSession()?.clear() },
  ];

  const closeContextMenu = (): void => {
    // Le menu rend le focus à l'élément d'origine, le terminal ; on s'en assure.
    focusTarget.current = { kind: 'terminal' };
    setContextMenu(null);
  };

  return (
    <section ref={sectionRef} className="term" aria-label="Terminal">
      {view.tabs.length > 0 ? (
        <TerminalTabBar
          tabs={view.tabs}
          activeID={view.activeID}
          panelID={panelID}
          shells={shells}
          onSelect={select}
          onClose={close}
          onRename={rename}
          onCreate={(command) => openTerminal(command, true)}
        />
      ) : null}
      <LocalServerLink
        key={directory}
        directory={directory}
        detectedUrl={view.activeID ? serverUrls[view.activeID] : undefined}
        onRun={(script) => openTerminal('powershell.exe', true, script)}
      />
      <div className="term-body">
        <div
          ref={viewportRef}
          id={panelID}
          className="term-viewport"
          role="tabpanel"
          aria-label={active ? `Terminal ${active.title}` : 'Terminal'}
          data-hotkeys="off"
          onContextMenu={onContextMenu}
        />
        <TerminalCover
          directory={directory}
          tab={active}
          started={view.started}
          onCreate={() => openTerminal(null, true)}
          onRestart={() => {
            focusTarget.current = { kind: 'terminal' };
            activeSession()?.restart();
          }}
        />
      </div>
      <TerminalBanner
        tab={active}
        onReconnect={() => activeSession()?.reconnectNow()}
        onRestart={() => {
          focusTarget.current = { kind: 'terminal' };
          activeSession()?.restart();
        }}
        onClose={() => {
          if (view.activeID) close(view.activeID);
        }}
      />
      {contextMenu ? (
        <Menu
          open
          onClose={closeContextMenu}
          anchor={{ x: contextMenu.x, y: contextMenu.y }}
          items={contextItems}
          label="Actions du terminal"
          className="term-context-menu"
        />
      ) : null}
    </section>
  );
}
