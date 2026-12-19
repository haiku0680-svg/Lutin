import { RotateCw } from 'lucide-react';
import type { ReactNode } from 'react';
import { LutinSprite } from '@/features/lutin/lutin-sprite';
import { Scanner } from '@/features/lutin/scanner';
import { cx } from '@/lib/cx';
import type { Mood } from '@/state/session-reducer';
import { Button } from '@/ui/button';
import '@/ui/ui.css';

interface EmptyStateProps {
  /** Affiche le lutin dans cette humeur au-dessus du titre. */
  mood?: Mood;
  /** Ou une icône, pour les états vides plus discrets. */
  icon?: ReactNode;
  title: string;
  description?: ReactNode;
  /** Action proposée (un `Button`, en général). */
  action?: ReactNode;
  /** Version resserrée pour les petits panneaux. */
  compact?: boolean;
  className?: string;
}

/** État vide : il n'y a rien à montrer ici, voici pourquoi et quoi faire. */
export function EmptyState({ mood, icon, title, description, action, compact = false, className }: EmptyStateProps) {
  return (
    <div className={cx('ui-state', className)} data-compact={compact || undefined}>
      {mood ? <LutinSprite mood={mood} scale={compact ? 3 : 5} /> : null}
      {icon ? (
        <span className="ui-state-icon" aria-hidden="true">
          {icon}
        </span>
      ) : null}
      <p className="ui-state-title">{title}</p>
      {description ? <p className="ui-state-description">{description}</p> : null}
      {action}
    </div>
  );
}

interface LoadingStateProps {
  /** Ce qui est en train de charger : « Chargement des modifications… ». */
  label?: string;
  compact?: boolean;
  className?: string;
}

/** État de chargement : le scanner et une phrase. */
export function LoadingState({ label = 'Chargement…', compact = false, className }: LoadingStateProps) {
  return (
    <div className={cx('ui-state', className)} data-compact={compact || undefined} role="status" aria-live="polite">
      <Scanner tone="accent" />
      <p className="ui-state-description">{label}</p>
    </div>
  );
}

interface ErrorStateProps {
  /** Ce qui a échoué : « Impossible de charger les modifications ». */
  title: string;
  /** Message technique de l'erreur. */
  message?: string;
  /** Présent : affiche un bouton « Réessayer ». */
  onRetry?: () => void;
  compact?: boolean;
  className?: string;
}

/** État d'erreur : ce qui a échoué, le message, et un moyen de réessayer. */
export function ErrorState({ title, message, onRetry, compact = false, className }: ErrorStateProps) {
  return (
    <div className={cx('ui-state', className)} data-compact={compact || undefined} data-tone="err" role="alert">
      <LutinSprite mood="error" scale={compact ? 3 : 4} />
      <p className="ui-state-title">{title}</p>
      {message ? <p className="ui-state-description mono selectable">{message}</p> : null}
      {onRetry ? (
        <Button size="sm" icon={<RotateCw />} onClick={onRetry}>
          Réessayer
        </Button>
      ) : null}
    </div>
  );
}

interface PanelHeaderProps {
  /** Titre du panneau, rendu en étiquette (petites capitales mono). */
  title: string;
  /** Information secondaire après le titre (compteur, chemin…). */
  meta?: ReactNode;
  /** Boutons alignés à droite. */
  actions?: ReactNode;
  className?: string;
  children?: ReactNode;
}

/** En-tête d'un panneau : titre à gauche, actions à droite, 36 px de haut. */
export function PanelHeader({ title, meta, actions, className, children }: PanelHeaderProps) {
  return (
    <header className={cx('ui-panel-header', className)}>
      <h2 className="label">{title}</h2>
      {meta ? <span className="ui-panel-header-meta truncate">{meta}</span> : null}
      {children}
      {actions ? <div className="ui-panel-header-actions">{actions}</div> : null}
    </header>
  );
}
