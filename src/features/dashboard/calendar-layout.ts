/**
 * Gabarit du calendrier d'activité selon la largeur disponible : des cases carrées, en
 * pixels entiers (jamais de fraction, les arêtes baveraient), les plus grandes possibles
 * pour montrer l'année entière ; en dessous d'une certaine largeur, on montre moins de semaines.
 */
import { CALENDAR_WEEKS } from '@/features/dashboard/activity-grid';

export interface CalendarMetrics {
  /** Nombre de colonnes (semaines) affichées. */
  weeks: number;
  /** Côté d'une case et espace entre deux cases, en pixels. */
  cell: number;
  gap: number;
}

const LARGEST_CELL = 16;
const SMALLEST_CELL = 8;
/** Moins de semaines que ça ne ressemble plus à un calendrier. */
export const MIN_WEEKS = 12;

/** L'espace entre les cases rétrécit avec elles, pour garder les proportions de la grille. */
function gapFor(cell: number): number {
  if (cell >= 14) return 4;
  if (cell >= 10) return 3;
  return 2;
}

/** Largeur occupée par `weeks` colonnes. */
export function calendarWidth(metrics: CalendarMetrics): number {
  return metrics.weeks * (metrics.cell + metrics.gap) - metrics.gap;
}

/**
 * Gabarit pour une largeur donnée (celle réservée aux colonnes, hors noms des jours).
 * `null` : largeur pas encore mesurée, on part du gabarit le plus généreux.
 */
export function calendarMetrics(width: number | null, maxWeeks = CALENDAR_WEEKS): CalendarMetrics {
  const widest: CalendarMetrics = { weeks: maxWeeks, cell: LARGEST_CELL, gap: gapFor(LARGEST_CELL) };
  if (width === null || !Number.isFinite(width)) return widest;

  for (let cell = LARGEST_CELL; cell >= SMALLEST_CELL; cell -= 1) {
    const metrics: CalendarMetrics = { weeks: maxWeeks, cell, gap: gapFor(cell) };
    if (calendarWidth(metrics) <= width) return metrics;
  }

  const gap = gapFor(SMALLEST_CELL);
  const fitting = Math.floor((width + gap) / (SMALLEST_CELL + gap));
  return { weeks: Math.min(maxWeeks, Math.max(MIN_WEEKS, fitting)), cell: SMALLEST_CELL, gap };
}
