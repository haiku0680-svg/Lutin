import { useLayoutEffect, useRef, useState } from 'react';

interface ClampedTextProps {
  text: string;
  /** Nombre de lignes montrées tant que le texte est replié. */
  lines?: 2 | 4;
}

/**
 * Texte libre limité à quelques lignes, avec un bouton pour lire la suite. Les descriptions
 * et les messages d'erreur viennent de la configuration de l'utilisateur ou du serveur et
 * vont d'un mot à un millier de signes : le bouton n'apparaît que si le texte déborde
 * vraiment, ce qui dépend de la largeur disponible et se mesure donc à l'écran plutôt que
 * de se deviner au nombre de caractères.
 */
export function ClampedText({ text, lines = 2 }: ClampedTextProps) {
  const textRef = useRef<HTMLParagraphElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [overflowing, setOverflowing] = useState(false);

  useLayoutEffect(() => {
    const element = textRef.current;
    // Déplié, le texte ne déborde plus par définition : la dernière mesure repliée reste valable.
    if (!element || expanded) return undefined;
    const measure = (): void => setOverflowing(element.scrollHeight > element.clientHeight + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [text, expanded]);

  return (
    <div className="settings-clamp">
      <p ref={textRef} className="settings-clamp-text selectable" data-clamped={expanded ? undefined : lines}>
        {text}
      </p>
      {overflowing || expanded ? (
        // Le libellé dit déjà l'état : pas d'`aria-expanded`, qui ferait lire « Réduire, développé ».
        <button type="button" className="settings-clamp-toggle" onClick={() => setExpanded(!expanded)}>
          {expanded ? 'Réduire' : 'Lire la suite'}
        </button>
      ) : null}
    </div>
  );
}
