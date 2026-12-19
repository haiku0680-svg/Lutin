import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { placePopover } from '@/ui/popover';

interface CalendarTooltipProps {
  /** Retrouve la case décrite ; `null` si elle n'est plus à l'écran. */
  anchor: () => HTMLElement | null;
  /** Change quand la bulle doit se replacer (autre case). */
  anchorKey: string;
  /**
   * Côté du carré visible, en pixels : la case réagit sur une zone plus large que son
   * carré (elle englobe l'espace qui la sépare de ses voisines), la bulle vise le carré.
   */
  anchorSize: number;
  children: ReactNode;
}

const OFFSET = 6;

/**
 * Bulle d'une case du calendrier, centrée au-dessus d'elle. Purement visuelle : le même
 * texte est déjà le nom accessible de la case, la bulle est donc cachée aux lecteurs d'écran.
 *
 * Rendue dans `document.body` : le tableau de bord est un conteneur de requêtes CSS, ce qui
 * en ferait le repère d'un élément `position: fixed` placé à l'intérieur.
 */
export function CalendarTooltip({ anchor, anchorKey, anchorSize, children }: CalendarTooltipProps) {
  const ref = useRef<HTMLDivElement>(null);
  const latestAnchor = useRef(anchor);

  useLayoutEffect(() => {
    latestAnchor.current = anchor;
  });

  useLayoutEffect(() => {
    const bubble = ref.current;
    if (!bubble) return undefined;

    const place = (): void => {
      const target = latestAnchor.current();
      const box = target?.getBoundingClientRect();
      // La zone qui défile rogne ses cases : une case sortie de cette zone n'a plus de bulle.
      const clip = target?.closest('.dash')?.getBoundingClientRect();
      if (!box || (clip && (box.top + anchorSize <= clip.top || box.top >= clip.bottom))) {
        bubble.style.visibility = 'hidden';
        return;
      }
      const size = { width: bubble.offsetWidth, height: bubble.offsetHeight };
      const center = box.left + anchorSize / 2;
      // `placePopover` aligne sur un bord de l'ancre : on lui donne une ancre de la largeur
      // de la bulle, centrée sur le carré, pour obtenir un centrage.
      const centered = {
        left: center - size.width / 2,
        right: center + size.width / 2,
        top: box.top,
        bottom: box.top + anchorSize,
      };
      const position = placePopover(
        centered,
        size,
        { width: window.innerWidth, height: window.innerHeight },
        'top-start',
        OFFSET,
      );
      bubble.style.left = `${position.left}px`;
      bubble.style.top = `${position.top}px`;
      bubble.style.visibility = 'visible';
    };

    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [anchorKey, anchorSize]);

  return createPortal(
    <div ref={ref} className="dash-tip" aria-hidden="true">
      {children}
    </div>,
    document.body,
  );
}
