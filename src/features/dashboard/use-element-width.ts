import { useLayoutEffect, useRef, useState, type RefObject } from 'react';

/**
 * Largeur d'un élément en pixels entiers, tenue à jour quand il change de taille.
 * `null` jusqu'à la première mesure, faite avant que le navigateur ne peigne : ce qui en
 * dépend (le gabarit du calendrier) est donc juste dès la première image visible.
 */
export function useElementWidth<T extends HTMLElement>(): { ref: RefObject<T | null>; width: number | null } {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState<number | null>(null);

  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return undefined;
    const measure = (): void => setWidth(Math.floor(node.getBoundingClientRect().width));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  return { ref, width };
}
