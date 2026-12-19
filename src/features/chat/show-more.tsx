import { ChevronDown, ChevronUp } from 'lucide-react';
import { plural } from '@/lib/format';

interface ShowMoreProps {
  expanded: boolean;
  onToggle: () => void;
  /** Nombre d'éléments masqués, s'il est connu. */
  hidden?: number;
  /** Nom de ces éléments au singulier : « ligne », « fichier », « résultat ». */
  unit?: string;
}

/** Bouton « Afficher tout » d'un contenu coupé, qui devient « Réduire » une fois déplié. */
export function ShowMore({ expanded, onToggle, hidden = 0, unit = 'ligne' }: ShowMoreProps) {
  return (
    <button type="button" className="thread-more" aria-expanded={expanded} onClick={onToggle}>
      {expanded ? <ChevronUp aria-hidden="true" /> : <ChevronDown aria-hidden="true" />}
      <span>{expanded ? 'Réduire' : 'Afficher tout'}</span>
      {!expanded && hidden > 0 ? <span className="thread-more-count">{plural(hidden, unit)} de plus</span> : null}
    </button>
  );
}
