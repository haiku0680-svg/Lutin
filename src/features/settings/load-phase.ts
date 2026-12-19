/** Où en est un chargement, ramené aux trois états qu'une liste des réglages sait afficher. */

export type LoadPhase = 'loading' | 'error' | 'ready';

type Status = 'idle' | 'loading' | 'ready' | 'error';

/** État d'une ressource de `useResource`. `idle` ne se produit pas ici : il vaut un chargement. */
export function resourcePhase(status: Status): LoadPhase {
  return status === 'ready' || status === 'error' ? status : 'loading';
}

/**
 * État du catalogue de l'app (modèles, agents, commandes). Pendant un rechargement, le
 * catalogue garde son contenu précédent : on continue de l'afficher plutôt que de le
 * remplacer par un indicateur d'attente.
 */
export function catalogPhase(status: Status, hasContent: boolean): LoadPhase {
  if (status === 'error') return 'error';
  return status === 'ready' || hasContent ? 'ready' : 'loading';
}

/** État d'un bloc qui dépend de plusieurs chargements : l'erreur l'emporte, puis l'attente. */
export function combinePhases(...phases: LoadPhase[]): LoadPhase {
  if (phases.includes('error')) return 'error';
  return phases.includes('loading') ? 'loading' : 'ready';
}
