/**
 * Du relevé d'activité du serveur (une entrée par jour actif) à la grille du calendrier :
 * jours manquants comblés, semaines en colonnes du lundi au dimanche, paliers d'intensité.
 */
import { addDays, dayParts, daysBetween, startOfWeek, type DayKey } from '@/features/dashboard/day-key';
import type { DayActivity } from '@/features/dashboard/stats-shape';

/** Nombre de semaines demandées au serveur et affichées quand la place le permet : un an. */
export const CALENDAR_WEEKS = 53;

/** 0 = aucune activité, puis quatre paliers nets jusqu'au jour le plus chargé. */
export type Intensity = 0 | 1 | 2 | 3 | 4;

const TOP_LEVEL = 4;

export interface DayCell {
  date: DayKey;
  steps: number;
  level: Intensity;
  /** Faux pour un jour antérieur à la période choisie : il est montré, mais en ton neutre. */
  inPeriod: boolean;
}

export interface WeekColumn {
  /** Lundi de la semaine. */
  start: DayKey;
  /** Sept cases, du lundi au dimanche. `null` : jour à venir, hors de la grille. */
  days: (DayCell | null)[];
}

export interface ActivityGrid {
  weeks: WeekColumn[];
  /** Premier et dernier jour de la grille (le dernier est aujourd'hui). */
  first: DayKey;
  last: DayKey;
  /** Plus grand nombre d'étapes en un jour : la référence des paliers. */
  max: number;
  steps: number;
  activeDays: number;
  /** Jour le plus chargé (le plus récent en cas d'égalité). */
  best: DayActivity | null;
}

/** Premier jour d'une grille de `weeks` semaines qui se termine par la semaine de `today`. */
export function calendarStart(today: DayKey, weeks: number): DayKey {
  return addDays(startOfWeek(today), -7 * (Math.max(1, Math.round(weeks)) - 1));
}

/**
 * Une entrée par jour de `first` à `last` inclus, à zéro quand le serveur n'a rien relevé.
 * Les entrées hors de l'intervalle sont ignorées.
 */
export function fillDays(activity: readonly DayActivity[], first: DayKey, last: DayKey): DayActivity[] {
  const length = daysBetween(first, last) + 1;
  if (!(length > 0)) return [];
  const steps = new Map<DayKey, number>();
  for (const day of activity) steps.set(day.date, (steps.get(day.date) ?? 0) + day.steps);
  return Array.from({ length }, (_, index) => {
    const date = addDays(first, index);
    return { date, steps: steps.get(date) ?? 0 };
  });
}

/**
 * Palier d'un jour, proportionnel au jour le plus chargé : quatre tranches égales de
 * `max`. Linéaire exprès : deux fois plus d'étapes se lit comme deux fois plus d'encre.
 */
export function intensityLevel(steps: number, max: number): Intensity {
  if (!(steps > 0) || !(max > 0)) return 0;
  // Le produit d'abord : `steps / max` arrondi pourrait faire basculer un jour pile sur une borne.
  return Math.min(TOP_LEVEL, Math.max(1, Math.ceil((steps * TOP_LEVEL) / max))) as Intensity;
}

/**
 * Nombres d'étapes (bornes incluses) qui donnent un palier, pour légender l'échelle.
 * `null` pour le palier zéro, et quand `max` est si petit qu'aucun entier n'y tombe.
 */
export function levelRange(level: Intensity, max: number): { from: number; to: number } | null {
  if (level === 0 || !(max > 0)) return null;
  const from = Math.floor((max * (level - 1)) / TOP_LEVEL) + 1;
  const to = Math.floor((max * level) / TOP_LEVEL);
  return from <= to ? { from, to } : null;
}

interface GridOptions {
  today: DayKey;
  /** Nombre de colonnes ; la dernière est la semaine en cours. */
  weeks: number;
  /** Premier jour de la période choisie ; `null` : toute la grille est dans la période. */
  periodStart: DayKey | null;
}

/** Construit la grille : `weeks` colonnes, la dernière s'arrêtant à aujourd'hui. */
export function buildActivityGrid(activity: readonly DayActivity[], options: GridOptions): ActivityGrid {
  const { today, periodStart } = options;
  const first = calendarStart(today, options.weeks);
  const days = fillDays(activity, first, today);

  let max = 0;
  let steps = 0;
  let activeDays = 0;
  let best: DayActivity | null = null;
  for (const day of days) {
    if (day.steps <= 0) continue;
    steps += day.steps;
    activeDays += 1;
    if (day.steps >= max) {
      max = day.steps;
      best = day;
    }
  }

  const weeks: WeekColumn[] = [];
  for (let index = 0; index < days.length; index += 7) {
    const slice = days.slice(index, index + 7);
    const cells: (DayCell | null)[] = slice.map((day) => ({
      date: day.date,
      steps: day.steps,
      level: intensityLevel(day.steps, max),
      inPeriod: periodStart === null || day.date >= periodStart,
    }));
    while (cells.length < 7) cells.push(null);
    weeks.push({ start: addDays(first, index), days: cells });
  }

  return { weeks, first, last: today, max, steps, activeDays, best };
}

export interface MonthMark {
  /** Indice de la colonne au-dessus de laquelle écrire le mois. */
  column: number;
  /** Premier jour du mois annoncé. */
  month: DayKey;
}

/**
 * Où écrire les noms de mois : au-dessus de la colonne qui contient le 1er du mois. La
 * première colonne annonce aussi son mois, sauf si l'étiquette suivante est trop proche
 * (moins de `minGap` colonnes) et qu'elles se chevaucheraient.
 */
export function monthMarks(weeks: readonly WeekColumn[], minGap = 3): MonthMark[] {
  const marks: MonthMark[] = [];
  weeks.forEach((week, column) => {
    const firstOfMonth = week.days.find((day) => day !== null && dayParts(day.date).day === 1);
    if (firstOfMonth) marks.push({ column, month: firstOfMonth.date });
  });
  const opening = weeks[0];
  const next = marks[0];
  if (opening && (!next || next.column >= minGap)) {
    const { day } = dayParts(opening.start);
    marks.unshift({ column: 0, month: addDays(opening.start, 1 - day) });
  }
  return marks;
}

export interface Streaks {
  /** Jours actifs d'affilée jusqu'à aujourd'hui (ou hier si rien n'a encore eu lieu aujourd'hui). */
  current: number;
  /** Plus longue série de la fenêtre observée. */
  longest: number;
  activeToday: boolean;
  /** La série en cours remonte jusqu'au début de la fenêtre : elle est peut-être plus longue. */
  open: boolean;
}

/**
 * Séries de jours actifs consécutifs. Une série reste « en cours » tant qu'une journée
 * entière n'a pas été manquée : sans activité aujourd'hui, elle compte jusqu'à hier.
 * Les jours postérieurs à `today` (horloge déréglée) sont ignorés.
 */
export function streaks(activity: readonly DayActivity[], today: DayKey, windowStart?: DayKey): Streaks {
  const active = new Set<DayKey>();
  for (const day of activity) if (day.steps > 0 && day.date <= today) active.add(day.date);

  let longest = 0;
  let run = 0;
  let previous: DayKey | null = null;
  for (const date of [...active].sort()) {
    run = previous !== null && daysBetween(previous, date) === 1 ? run + 1 : 1;
    longest = Math.max(longest, run);
    previous = date;
  }

  const activeToday = active.has(today);
  let cursor = activeToday ? today : addDays(today, -1);
  let current = 0;
  while (active.has(cursor)) {
    current += 1;
    cursor = addDays(cursor, -1);
  }
  const open = current > 0 && windowStart !== undefined && addDays(cursor, 1) <= windowStart;
  return { current, longest, activeToday, open };
}
