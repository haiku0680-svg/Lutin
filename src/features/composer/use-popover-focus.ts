import { useEffect } from 'react';
import { focusFirst } from '@/ui/layers';

/** Au-delà, on renonce : le panneau ne s'est pas montré. */
const MAX_FRAMES = 6;

/**
 * Fait entrer le focus dans un panneau flottant (`Popover`, `Menu`) à son ouverture.
 *
 * `Popover` tente de le faire lui-même, mais au premier rendu son panneau est encore
 * `visibility: hidden` (il attend d'être placé) et refuse le focus : sans ce relais, les
 * flèches d'un menu ouvert au clavier ne font rien et la frappe repart dans le champ. On
 * réessaie donc aux images suivantes, jusqu'à ce que le panneau soit visible.
 */
export function usePopoverFocus(open: boolean, panelSelector: string): void {
  useEffect(() => {
    if (!open) return undefined;
    let frames = 0;
    let handle = 0;
    const attempt = (): void => {
      const panel = document.querySelector<HTMLElement>(panelSelector);
      if (panel?.contains(document.activeElement)) return;
      if (panel && getComputedStyle(panel).visibility === 'visible') {
        focusFirst(panel);
        if (panel.contains(document.activeElement)) return;
      }
      frames += 1;
      if (frames < MAX_FRAMES) handle = requestAnimationFrame(attempt);
    };
    handle = requestAnimationFrame(attempt);
    return () => cancelAnimationFrame(handle);
  }, [open, panelSelector]);
}
