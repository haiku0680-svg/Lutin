import type { ReactNode } from 'react';

interface RequestHeaderProps {
  icon: ReactNode;
  /** Nature de la demande : « Autorisation demandée », « Question de l’agent ». */
  kicker: string;
  /** Identifiant du titre, pour nommer la carte (`aria-labelledby`). */
  titleId: string;
  title: string;
  /** Rang de la demande affichée parmi celles qui attendent (à partir de 1). */
  position: number;
  total: number;
}

/** En-tête commun aux cartes de demande : ce que c'est, ce qui est demandé, combien attendent. */
export function RequestHeader({ icon, kicker, titleId, title, position, total }: RequestHeaderProps) {
  return (
    <header className="composer-request-header">
      <span className="composer-request-icon" aria-hidden="true">
        {icon}
      </span>
      <span className="composer-request-kicker label">{kicker}</span>
      {total > 1 ? (
        <span className="composer-request-count label num">
          <span className="sr-only">Demande </span>
          {position} sur {total}
        </span>
      ) : null}
      <h3 id={titleId} className="composer-request-title">
        {title}
      </h3>
    </header>
  );
}
