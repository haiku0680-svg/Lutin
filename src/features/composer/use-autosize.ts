import { useEffect, useLayoutEffect, type RefObject } from 'react';

/**
 * Ajuste la hauteur du champ à son contenu. La hauteur maximale (une dizaine de lignes)
 * est fixée en CSS : au-delà, c'est le champ qui défile.
 */
function fit(field: HTMLTextAreaElement | null): void {
  // Champ masqué (vue en arrière-plan) : toute mesure vaudrait zéro.
  if (!field || field.clientWidth === 0) return;
  const before = field.offsetHeight;
  field.style.height = 'auto';
  field.style.height = `${field.scrollHeight}px`;
  // Les panneaux flottants ancrés au compositeur (suggestions) ne se replacent que sur un
  // défilement ou un redimensionnement de la fenêtre : on leur signale que l'ancre a bougé.
  if (field.offsetHeight !== before) field.dispatchEvent(new Event('scroll'));
}

/** Fait grandir `ref` avec `value`, et le réajuste quand sa largeur ou les polices changent. */
export function useAutosize(ref: RefObject<HTMLTextAreaElement | null>, value: string): void {
  useLayoutEffect(() => {
    fit(ref.current);
  }, [ref, value]);

  useEffect(() => {
    const field = ref.current;
    if (!field) return undefined;
    let width = field.clientWidth;
    // Une autre largeur change les retours à la ligne, donc la hauteur ; c'est aussi par
    // là qu'on apprend qu'un champ masqué redevient visible.
    const observer = new ResizeObserver(() => {
      if (field.clientWidth === width) return;
      width = field.clientWidth;
      fit(field);
    });
    observer.observe(field);
    // Les polices web arrivent après le premier rendu et n'ont pas la même hauteur de ligne.
    void document.fonts.ready.then(() => {
      if (field.isConnected) fit(field);
    });
    return () => observer.disconnect();
  }, [ref]);
}
