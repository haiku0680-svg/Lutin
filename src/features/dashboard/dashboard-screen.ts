/**
 * Lequel des quatre écrans du tableau de bord montrer : le squelette, l'erreur, l'état
 * vide ou les chiffres. Une seule décision, pour que le contenu et l'annonce faite aux
 * lecteurs d'écran ne puissent pas se contredire.
 */
import type { SessionStats } from '@/api/types';
import { emptyAdvice, type EmptyAdvice } from '@/features/dashboard/empty-advice';
import type { PeriodID } from '@/features/dashboard/period';
import type { ScopeID } from '@/features/dashboard/project-scope';
import { isEmptyStats } from '@/features/dashboard/stats-shape';
import type { StatsView } from '@/features/dashboard/stats-view';

export type DashboardScreen =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'empty'; advice: EmptyAdvice }
  | { kind: 'ready'; stats: SessionStats; stale: boolean };

interface ScreenInput {
  /** On cherche encore à quel projet appartient le dossier ouvert. */
  resolving: boolean;
  view: Pick<StatsView, 'phase' | 'stats' | 'stale' | 'error'>;
  period: PeriodID;
  scope: ScopeID;
}

const LOADING: DashboardScreen = { kind: 'loading' };

export function resolveScreen({ resolving, view, period, scope }: ScreenInput): DashboardScreen {
  if (resolving) return LOADING;
  switch (view.phase) {
    case 'loading':
      return LOADING;
    case 'error':
      return { kind: 'error', message: view.error ?? 'Erreur inconnue' };
    case 'idle':
      // Rien à demander : le serveur ne connaît pas ce dossier, l'agent n'y a donc jamais
      // travaillé. Regarder plus loin dans le temps n'y changerait rien.
      return { kind: 'empty', advice: emptyAdvice('all', 'project') };
    case 'ready': {
      const { stats } = view;
      if (!stats) return LOADING;
      if (!isEmptyStats(stats)) return { kind: 'ready', stats, stale: view.stale };
      // Un état vide périmé n'apprend rien et inviterait à cliquer pour rien : on attend.
      return view.stale ? LOADING : { kind: 'empty', advice: emptyAdvice(period, scope) };
    }
  }
}

/**
 * Phrase annoncée aux lecteurs d'écran quand l'écran change. Elle ne change que si les
 * chiffres changent : une actualisation sans nouveauté reste donc silencieuse. L'erreur
 * n'est pas annoncée ici, son écran est déjà une alerte.
 */
export function screenAnnouncement(screen: DashboardScreen, describe: (stats: SessionStats) => string): string {
  switch (screen.kind) {
    case 'loading':
      return 'Chargement des statistiques…';
    case 'empty':
      return screen.advice.title;
    case 'ready':
      return screen.stale ? '' : describe(screen.stats);
    case 'error':
      return '';
  }
}
