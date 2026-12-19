/**
 * Que dire, et quoi proposer, quand il n'y a rien à compter. L'invitation principale est
 * toujours de lancer une conversation ; l'action secondaire élargit le regard, d'abord
 * dans le temps, puis aux autres projets.
 */
import type { PeriodID } from '@/features/dashboard/period';
import type { ScopeID } from '@/features/dashboard/project-scope';

export interface EmptyAdvice {
  title: string;
  description: string;
  /** Ce qu'il reste à élargir : la période, la portée, ou plus rien (`null`). */
  widen: 'period' | 'scope' | null;
}

export function emptyAdvice(period: PeriodID, scope: ScopeID): EmptyAdvice {
  if (period !== 'all') {
    return {
      title: 'Aucune activité sur cette période',
      description: 'Le lutin a dormi tout du long. Lancez une conversation pour le réveiller, ou regardez plus loin en arrière.',
      widen: 'period',
    };
  }
  if (scope === 'project') {
    return {
      title: 'Aucune activité dans ce projet',
      description: 'Le lutin n’a encore rien fait ici. Lancez une conversation : les chiffres suivront.',
      widen: 'scope',
    };
  }
  return {
    title: 'Aucune activité pour l’instant',
    description: 'Le lutin attend sa première conversation : les chiffres suivront.',
    widen: null,
  };
}
