import { ChevronRight } from 'lucide-react';
import { useId, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { cx } from '@/lib/cx';

interface RowShellProps {
  /** Identifiant stable de la ligne : sert de repère de défilement et au déplacement au clavier. */
  rowKey: string;
  expanded: boolean;
  onToggle: (expanded: boolean) => void;
  /** Cette ligne est l'arrêt de tabulation de sa liste (une seule à la fois, voir `ActivityGroup`). */
  tabbable: boolean;
  /** Teinte de la ligne : réflexion, erreur, appel resté en plan. */
  tone?: 'think' | 'err' | 'warn';
  /**
   * Nom accessible du bouton d'en-tête, état compris (« lit src/prix.ts, terminé »). Il est
   * donné en clair plutôt que déduit du contenu, dont une partie (le lien) est hors du bouton.
   */
  label: string;
  /** Contenu visible du bouton d'en-tête : icône, verbe, complément. */
  heading: ReactNode;
  /**
   * Élément cliquable posé à côté du bouton (lien vers un fichier). Le bouton ne peut pas le
   * contenir : un bouton dans un bouton n'est ni valide ni atteignable au clavier.
   */
  link?: ReactNode;
  /** Partie droite de l'en-tête : chiffres, durée, état. */
  trailing?: ReactNode;
  /** Détail montré quand la ligne est dépliée. */
  children: ReactNode;
}

/**
 * Ligne repliable d'une suite d'activité (réflexion ou appel d'outil) : un en-tête d'une
 * ligne, cliquable sur toute sa largeur, et un détail en dessous.
 */
export function RowShell({ rowKey, expanded, onToggle, tabbable, tone, label, heading, link, trailing, children }: RowShellProps) {
  const bodyID = useId();
  const toggle = useRef<HTMLButtonElement>(null);

  const onKeyDown = (event: KeyboardEvent<HTMLLIElement>): void => {
    if (event.key !== 'Escape' || !expanded) return;
    // Échap referme la ligne d'où qu'on soit dans son détail, et rend le focus à l'en-tête
    // pour ne pas le perdre avec le contenu qui disparaît.
    event.stopPropagation();
    onToggle(false);
    toggle.current?.focus();
  };

  return (
    <li className="thread-row" data-row={rowKey} data-anchor={rowKey} data-open={expanded || undefined} data-tone={tone} onKeyDown={onKeyDown}>
      <div className="thread-row-head">
        <button
          ref={toggle}
          type="button"
          className={cx('thread-row-toggle', link ? 'thread-row-toggle-fixed' : undefined)}
          data-row-toggle=""
          aria-label={label}
          aria-expanded={expanded}
          aria-controls={expanded ? bodyID : undefined}
          tabIndex={tabbable ? 0 : -1}
          onClick={() => onToggle(!expanded)}
        >
          <ChevronRight className="thread-row-chevron" aria-hidden="true" />
          {heading}
        </button>
        {link}
        {trailing ? <span className="thread-row-trailing">{trailing}</span> : null}
      </div>
      {expanded ? (
        <div id={bodyID} className="thread-row-body">
          {children}
        </div>
      ) : null}
    </li>
  );
}
