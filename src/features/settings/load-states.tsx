import type { ReactNode } from 'react';
import type { LoadPhase } from '@/features/settings/load-phase';
import { ErrorState, LoadingState } from '@/ui/states';

interface LoadStatesProps {
  phase: LoadPhase;
  /** « Chargement des agents… » */
  loadingLabel: string;
  /** « Impossible de charger les agents » */
  errorTitle: string;
  /** Message technique de l'erreur, quand il est connu. */
  errorMessage?: string;
  onRetry: () => void;
  /** Vrai quand le chargement a abouti mais qu'il n'y a rien à lister. */
  isEmpty: boolean;
  /** État vide (un `EmptyState`, en général). */
  empty: ReactNode;
  /** Le contenu, rendu seulement une fois les données prêtes et non vides. */
  children: () => ReactNode;
}

/**
 * Les états que toute liste chargée doit traiter, dans une carte de hauteur stable :
 * chargement, erreur avec « Réessayer », vide, puis le contenu.
 */
export function LoadStates({
  phase,
  loadingLabel,
  errorTitle,
  errorMessage,
  onRetry,
  isEmpty,
  empty,
  children,
}: LoadStatesProps) {
  if (phase === 'error') {
    return (
      <div className="settings-card settings-card-state">
        <ErrorState compact title={errorTitle} message={errorMessage} onRetry={onRetry} />
      </div>
    );
  }
  if (phase === 'loading') {
    return (
      <div className="settings-card settings-card-state">
        <LoadingState compact label={loadingLabel} />
      </div>
    );
  }
  if (isEmpty) return <div className="settings-card settings-card-state">{empty}</div>;
  return <>{children()}</>;
}
