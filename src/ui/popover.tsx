import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { cx } from '@/lib/cx';
import { focusFirst, isInUpperLayer, pushLayer } from '@/ui/layers';
import '@/ui/ui.css';

export type Placement = 'bottom-start' | 'bottom-end' | 'top-start' | 'top-end' | 'right-start' | 'left-start';

/** Un élément (par sa ref) ou un point de l'écran (menu contextuel au clic droit). */
export type PopoverAnchor = RefObject<HTMLElement | null> | { x: number; y: number };

interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

const MARGIN = 8;
const clamp = (value: number, min: number, max: number): number => Math.min(Math.max(value, min), Math.max(min, max));

/**
 * Position d'un panneau de taille `size` autour de `anchor`, dans une fenêtre `viewport`.
 * Le panneau bascule de l'autre côté s'il ne tient pas, puis est ramené dans la fenêtre.
 */
export function placePopover(
  anchor: Box,
  size: { width: number; height: number },
  viewport: { width: number; height: number },
  placement: Placement,
  offset: number,
): { left: number; top: number } {
  const [side, align] = placement.split('-');
  let left: number;
  let top: number;
  if (side === 'bottom' || side === 'top') {
    left = align === 'end' ? anchor.right - size.width : anchor.left;
    const below = anchor.bottom + offset;
    const above = anchor.top - offset - size.height;
    const fitsBelow = below + size.height <= viewport.height - MARGIN;
    const fitsAbove = above >= MARGIN;
    if (side === 'bottom') top = fitsBelow || !fitsAbove ? below : above;
    else top = fitsAbove || !fitsBelow ? above : below;
  } else {
    top = anchor.top;
    const after = anchor.right + offset;
    const before = anchor.left - offset - size.width;
    const fitsAfter = after + size.width <= viewport.width - MARGIN;
    const fitsBefore = before >= MARGIN;
    if (side === 'right') left = fitsAfter || !fitsBefore ? after : before;
    else left = fitsBefore || !fitsAfter ? before : after;
  }
  return {
    left: Math.round(clamp(left, MARGIN, viewport.width - size.width - MARGIN)),
    top: Math.round(clamp(top, MARGIN, viewport.height - size.height - MARGIN)),
  };
}

function anchorBox(anchor: PopoverAnchor): Box | null {
  if ('current' in anchor) return anchor.current?.getBoundingClientRect() ?? null;
  return { left: anchor.x, top: anchor.y, right: anchor.x, bottom: anchor.y };
}

interface PopoverProps {
  open: boolean;
  /** Appelé sur Échap ou sur un clic à l'extérieur. */
  onClose: () => void;
  anchor: PopoverAnchor;
  placement?: Placement;
  /** Écart avec l'ancre, en pixels. */
  offset?: number;
  /** Le panneau est au moins aussi large que l'ancre (listes déroulantes). */
  matchWidth?: boolean;
  role?: 'dialog' | 'menu' | 'listbox';
  /** Nom accessible du panneau. */
  label: string;
  /**
   * Par défaut le focus entre dans le panneau à l'ouverture (élément `data-autofocus`,
   * sinon le premier focusable) et revient à l'ancre à la fermeture. `false` laisse le
   * focus où il est : suggestions affichées pendant une saisie.
   */
  autoFocus?: boolean;
  className?: string;
  children: ReactNode;
}

/** Panneau flottant ancré à un élément. Rendu hors du flux, au-dessus de tout le reste. */
export function Popover({ open, ...props }: PopoverProps) {
  return open ? <PopoverPanel {...props} /> : null;
}

function PopoverPanel({
  onClose,
  anchor,
  placement = 'bottom-start',
  offset = 4,
  matchWidth = false,
  role = 'dialog',
  label,
  autoFocus = true,
  className,
  children,
}: Omit<PopoverProps, 'open'>) {
  const panelRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{ left: number; top: number; minWidth?: number } | null>(null);
  const [depth, setDepth] = useState(0);

  const latest = useRef({ onClose, anchor });
  useEffect(() => {
    latest.current = { onClose, anchor };
  });

  // Un point d'ancrage est souvent recréé à chaque rendu : on ne dépend que de ses valeurs.
  const pointX = 'current' in anchor ? null : anchor.x;
  const pointY = 'current' in anchor ? null : anchor.y;
  const anchorRef = 'current' in anchor ? anchor : null;

  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!panel) return undefined;
    const update = (): void => {
      const box = anchorBox(anchorRef ?? { x: pointX ?? 0, y: pointY ?? 0 });
      if (!box) return;
      const minWidth = matchWidth ? Math.round(box.right - box.left) : undefined;
      if (minWidth !== undefined) panel.style.minWidth = `${minWidth}px`;
      const next = placePopover(
        box,
        { width: panel.offsetWidth, height: panel.offsetHeight },
        { width: window.innerWidth, height: window.innerHeight },
        placement,
        offset,
      );
      setPosition((previous) =>
        previous && previous.left === next.left && previous.top === next.top && previous.minWidth === minWidth
          ? previous
          : { ...next, minWidth },
      );
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(panel);
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
    };
  }, [anchorRef, pointX, pointY, placement, offset, matchWidth]);

  // Le panneau reste caché (visibility: hidden) tant qu'il n'est pas placé : un élément caché
  // refuse le focus, on attend donc la première position pour le donner.
  const placed = position !== null;
  useEffect(() => {
    if (placed && autoFocus) focusFirst(panelRef.current);
  }, [placed, autoFocus]);

  useEffect(() => {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const layer = pushLayer({ onEscape: () => latest.current.onClose() });
    setDepth(layer.depth);

    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (panelRef.current?.contains(target)) return;
      // Un clic sur l'ancre la laisse décider (elle bascule généralement l'ouverture).
      const currentAnchor = latest.current.anchor;
      if ('current' in currentAnchor && currentAnchor.current?.contains(target)) return;
      if (isInUpperLayer(target, layer.depth)) return;
      latest.current.onClose();
    };
    document.addEventListener('pointerdown', onPointerDown, true);

    return () => {
      layer.pop();
      document.removeEventListener('pointerdown', onPointerDown, true);
      // Le focus ne revient à l'élément d'origine que s'il s'est perdu avec le panneau :
      // si l'utilisateur a cliqué ailleurs, on ne le lui reprend pas.
      const active = document.activeElement;
      if (autoFocus && previousFocus?.isConnected && (active === null || active === document.body)) {
        previousFocus.focus({ preventScroll: true });
      }
    };
  }, [autoFocus]);

  return createPortal(
    <div
      ref={panelRef}
      className={cx('ui-popover', className)}
      role={role}
      aria-label={label}
      tabIndex={-1}
      data-layer={depth}
      style={{
        left: position?.left ?? 0,
        top: position?.top ?? 0,
        minWidth: position?.minWidth,
        visibility: position ? 'visible' : 'hidden',
      }}
    >
      {children}
    </div>,
    document.body,
  );
}
