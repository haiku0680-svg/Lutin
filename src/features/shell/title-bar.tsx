import { Copy, Minus, Search, Square, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { LutinSprite, moodSentence } from '@/features/lutin/lutin-sprite';
import { useGlobalMood } from '@/features/lutin/use-mood';
import { ProjectPicker } from '@/features/shell/project-picker';
import { useVoiceStore } from '@/features/voice/voice-store';
import { errorMessage } from '@/api/client';
import { isDesktop, windowControls } from '@/platform/backend';
import { useAppStore } from '@/state/app-store';
import { Kbd } from '@/ui/badge';

function useMaximized(): boolean {
  const [maximized, setMaximized] = useState(false);
  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    const refresh = (): void => {
      windowControls.isMaximized().then(
        (value) => {
          if (!disposed) setMaximized(value);
        },
        (error: unknown) => console.warn('[fenêtre] état indisponible :', errorMessage(error)),
      );
    };
    refresh();
    windowControls.onResized(refresh).then(
      (stop) => {
        if (disposed) stop();
        else unlisten = stop;
      },
      (error: unknown) => console.warn('[fenêtre] suivi du redimensionnement indisponible :', errorMessage(error)),
    );
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);
  return maximized;
}

function WindowControls() {
  const maximized = useMaximized();
  const report = (error: unknown): void => useAppStore.getState().reportError('Commande de fenêtre impossible', error);
  return (
    <div className="shell-window-controls">
      <button type="button" aria-label="Réduire" title="Réduire" onClick={() => void windowControls.minimize().catch(report)}>
        <Minus aria-hidden="true" />
      </button>
      <button
        type="button"
        aria-label={maximized ? 'Restaurer' : 'Agrandir'}
        title={maximized ? 'Restaurer' : 'Agrandir'}
        onClick={() => void windowControls.toggleMaximize().catch(report)}
      >
        {maximized ? <Copy aria-hidden="true" className="shell-restore-icon" /> : <Square aria-hidden="true" />}
      </button>
      <button
        type="button"
        data-close=""
        aria-label="Fermer"
        title="Fermer"
        onClick={() => void windowControls.close().catch(report)}
      >
        <X aria-hidden="true" />
      </button>
    </div>
  );
}

/**
 * Barre de titre maison (la fenêtre n'a pas de décorations natives) : marque, projet
 * courant, accès à la palette, et les trois boutons de fenêtre. Tout l'espace libre
 * sert à déplacer la fenêtre.
 */
export function TitleBar() {
  const ready = useAppStore((state) => state.boot.phase === 'ready');
  const setPaletteOpen = useAppStore((state) => state.setPaletteOpen);
  const mood = useGlobalMood();
  const speaking = useVoiceStore((state) => state.reading !== null);
  const moodLabel = moodSentence(ready ? mood : 'working');

  return (
    <header className="shell-titlebar" data-tauri-drag-region>
      {/* Pendant une lecture à voix haute, le lutin sautille (voir voice.css). */}
      <div className="shell-brand" data-tauri-drag-region data-speaking={speaking || undefined}>
        <LutinSprite
          mood={ready ? mood : 'working'}
          scale={2}
          label={speaking ? `${moodLabel} et lit à voix haute` : moodLabel}
        />
        <span className="shell-brand-name pixel" data-tauri-drag-region>
          Lutin
        </span>
      </div>

      {ready ? (
        <div className="shell-titlebar-tools" data-modal-inert="">
          <ProjectPicker />
        </div>
      ) : null}

      <div className="shell-titlebar-center" data-tauri-drag-region>
        {ready ? (
          <div data-modal-inert="">
            <button type="button" className="shell-palette-trigger" onClick={() => setPaletteOpen(true)}>
              <Search aria-hidden="true" />
              <span className="truncate">Rechercher ou lancer une commande…</span>
              <Kbd keys="Mod+K" />
            </button>
          </div>
        ) : null}
      </div>

      {isDesktop() ? <WindowControls /> : null}
    </header>
  );
}
