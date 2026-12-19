import { useEffect } from 'react';
import { matchesShortcut } from '@/lib/hotkeys';
import { APP_ACTIONS, isActionAvailable, runAction } from '@/state/actions';
import { useAppStore } from '@/state/app-store';
import { isBackgroundLocked } from '@/ui/layers';

/**
 * Branche les raccourcis clavier des actions globales (`APP_ACTIONS`).
 *
 * Deux garde-fous :
 *   - dans une zone marquée `data-hotkeys="off"` (le terminal), seuls les raccourcis avec
 *     Maj passent : Ctrl+L, Ctrl+K, Ctrl+N… appartiennent au shell ;
 *   - tant qu'un dialogue modal est ouvert, seule la palette reste joignable.
 */
export function useGlobalHotkeys(): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || event.isComposing) return;
      if (!event.ctrlKey && !event.metaKey) return;
      if (useAppStore.getState().boot.phase !== 'ready') return;

      const action = APP_ACTIONS.find((candidate) => candidate.keys && matchesShortcut(event, candidate.keys));
      if (!action) return;

      const inTerminal = event.target instanceof Element && event.target.closest('[data-hotkeys="off"]') !== null;
      if (inTerminal && !event.shiftKey) return;

      // Le raccourci est à nous : on empêche le navigateur intégré d'y réagir aussi.
      event.preventDefault();
      if (isBackgroundLocked() && action.id !== 'palette.open') return;
      if (!isActionAvailable(action)) return;
      runAction(action);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
}
