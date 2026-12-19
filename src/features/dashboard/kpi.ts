/**
 * Les chiffres clés du tableau de bord : pour chaque tuile, la valeur en grand, son
 * étiquette et une précision qui la met en perspective (moyenne, part, repère).
 */
import type { SessionStats } from '@/api/types';
import type { Streaks } from '@/features/dashboard/activity-grid';
import { formatAverage, formatCount, formatDay } from '@/features/dashboard/dashboard-format';
import type { DayKey } from '@/features/dashboard/day-key';
import { periodDays, type PeriodID } from '@/features/dashboard/period';
import { formatCompact, formatCost, plural, totalTokens } from '@/lib/format';

export type KpiID = 'cost' | 'tokens' | 'sessions' | 'prompts' | 'steps' | 'activeDays' | 'streak';

export interface Kpi {
  id: KpiID;
  label: string;
  /** Le grand chiffre, déjà mis en forme. */
  value: string;
  /** Précision sous le chiffre ; toujours présente, pour que les tuiles gardent la même hauteur. */
  hint: string;
  /** Explication de la mesure, en infobulle. */
  help: string;
}

interface KpiContext {
  period: PeriodID;
  /**
   * Séries calculées sur l'année du calendrier. `null` tant qu'elle n'est pas chargée : on
   * se rabat sur la série du serveur, qui est bornée par la période demandée.
   */
  streaks: Streaks | null;
}

function costHint(stats: SessionStats): string {
  if (stats.cost <= 0) return 'rien de facturé';
  if (stats.sessions <= 0) return 'sur la période';
  return `${formatCost(stats.cost / stats.sessions)} / conversation`;
}

function activeDaysHint(stats: SessionStats, period: PeriodID): string {
  const days = periodDays(period);
  if (days !== null) return `sur ${days} jours`;
  const first: DayKey | undefined = stats.activity[0]?.date;
  return first ? `depuis le ${formatDay(first, 'medium')}` : 'sur tout l’historique';
}

function streakTile(stats: SessionStats, streaks: Streaks | null): Pick<Kpi, 'value' | 'hint'> {
  if (!streaks) {
    return { value: formatCount(stats.streak), hint: stats.streak > 1 ? 'jours d’affilée' : 'jour d’affilée' };
  }
  if (streaks.current === 0) return { value: '0', hint: 'aucune série en cours' };
  const value = `${formatCount(streaks.current)}${streaks.open ? '+' : ''}`;
  if (!streaks.activeToday) return { value, hint: 'à prolonger aujourd’hui' };
  return { value, hint: streaks.current > 1 ? 'jours d’affilée' : 'jour d’affilée' };
}

export function buildKpis(stats: SessionStats, context: KpiContext): Kpi[] {
  const { tokens } = stats;
  return [
    {
      id: 'cost',
      label: 'Coût',
      value: formatCost(stats.cost),
      hint: costHint(stats),
      help: 'Coût des appels aux modèles, tel que le calcule OpenCode',
    },
    {
      id: 'tokens',
      label: 'Jetons',
      value: formatCompact(totalTokens(tokens)),
      hint: tokens.cache.read > 0 ? `+ ${formatCompact(tokens.cache.read)} relus du cache` : 'sans lecture de cache',
      help: 'Jetons d’entrée, de sortie, de réflexion et d’écriture du cache',
    },
    {
      id: 'sessions',
      label: 'Conversations',
      value: formatCount(stats.sessions),
      hint: stats.subagents > 0 ? plural(stats.subagents, 'sous-conversation') : 'sans sous-conversation',
      help: 'Conversations actives sur la période',
    },
    {
      id: 'prompts',
      label: 'Messages',
      value: formatCount(stats.prompts),
      hint: stats.sessions > 0 ? `${formatAverage(stats.prompts / stats.sessions)} / conversation` : 'aucun envoi',
      help: 'Messages que vous avez envoyés à l’agent',
    },
    {
      id: 'steps',
      label: 'Étapes',
      value: formatCount(stats.steps),
      hint: stats.prompts > 0 ? `${formatAverage(stats.steps / stats.prompts)} / message` : 'aucun appel',
      help: 'Une étape est un appel au modèle : l’agent en enchaîne plusieurs par message',
    },
    {
      id: 'activeDays',
      label: 'Jours actifs',
      value: formatCount(stats.activeDays),
      hint: activeDaysHint(stats, context.period),
      help: 'Jours où l’agent a travaillé au moins une fois',
    },
    {
      id: 'streak',
      label: 'Série en cours',
      ...streakTile(stats, context.streaks),
      help: 'Jours actifs consécutifs jusqu’à aujourd’hui',
    },
  ];
}
