/** Périodes proposées par le tableau de bord, et les bornes qu'elles donnent aux requêtes. */
import { addDays, type DayKey } from '@/features/dashboard/day-key';

export type PeriodID = '7d' | '30d' | '90d' | 'all';

export interface PeriodOption {
  value: PeriodID;
  label: string;
  /** Nombre de jours civils couverts, aujourd'hui compris ; `null` = tout l'historique. */
  days: number | null;
}

export const PERIODS: readonly PeriodOption[] = [
  { value: '7d', label: '7 jours', days: 7 },
  { value: '30d', label: '30 jours', days: 30 },
  { value: '90d', label: '90 jours', days: 90 },
  { value: 'all', label: 'Tout', days: null },
];

export const DEFAULT_PERIOD: PeriodID = '30d';

export function isPeriodID(value: unknown): value is PeriodID {
  return PERIODS.some((period) => period.value === value);
}

export function periodDays(period: PeriodID): number | null {
  return PERIODS.find((option) => option.value === period)?.days ?? null;
}

/**
 * Premier jour couvert par la période (inclus). Les périodes sont calées sur des jours
 * civils entiers, aujourd'hui compris : « 7 jours » va de J-6 à aujourd'hui, pour que le
 * nombre de jours affiché dans le calendrier soit exactement celui de l'intitulé.
 * `null` : pas de borne (tout l'historique).
 */
export function periodStart(period: PeriodID, today: DayKey): DayKey | null {
  const days = periodDays(period);
  return days === null ? null : addDays(today, -(days - 1));
}
