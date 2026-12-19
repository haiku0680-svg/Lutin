import { useLayoutEffect, useRef, useState, type RefObject } from 'react';

export interface ElementSize {
  width: number;
  height: number;
}

interface Measured<T extends HTMLElement> {
  ref: RefObject<T | null>;
  /** Dernière taille mesurée en pixels entiers ; `null` tant que l'élément n'a jamais été affiché. */
  size: ElementSize | null;
  /** Faux quand l'élément n'occupe aucune place (onglet de l'atelier caché). */
  visible: boolean;
}

/**
 * Suit la taille d'un élément. Quand il est caché (`hidden` sur un parent) sa taille tombe
 * à zéro : on garde alors la dernière vraie mesure, pour ne pas recalculer une mise en page
 * absurde qui se verrait un instant à son retour.
 */
export function useElementSize<T extends HTMLElement>(): Measured<T> {
  const ref = useRef<T>(null);
  const [size, setSize] = useState<ElementSize | null>(null);
  const [visible, setVisible] = useState(true);

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return undefined;
    const measure = (): void => {
      const width = Math.round(element.clientWidth);
      const height = Math.round(element.clientHeight);
      const shown = width > 0 && height > 0;
      setVisible(shown);
      if (!shown) return;
      setSize((previous) => (previous && previous.width === width && previous.height === height ? previous : { width, height }));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return { ref, size, visible };
}
