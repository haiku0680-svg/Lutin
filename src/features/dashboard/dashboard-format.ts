/**
 * Mises en forme propres au tableau de bord, en complément de `@/lib/format` (qui ne sait
 * pas encore écrire une date sans heure, un pourcentage ni une moyenne).
 */
import { dayParts, type DayKey } from '@/features/dashboard/day-key';
import { formatCompact, formatInteger } from '@/lib/format';

// Les jours civils sont formatés en UTC, à midi : le résultat ne dépend ni du fuseau de la
// machine ni d'un changement d'heure.
const UTC = { timeZone: 'UTC' } as const;
const longDay = new Intl.DateTimeFormat('fr-FR', { ...UTC, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const mediumDay = new Intl.DateTimeFormat('fr-FR', { ...UTC, day: 'numeric', month: 'short', year: 'numeric' });
const shortDay = new Intl.DateTimeFormat('fr-FR', { ...UTC, day: 'numeric', month: 'short' });
const monthOnly = new Intl.DateTimeFormat('fr-FR', { ...UTC, month: 'short' });
const average = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 });

export type DayStyle = 'long' | 'medium' | 'short';

const DAY_FORMATS: Record<DayStyle, Intl.DateTimeFormat> = { long: longDay, medium: mediumDay, short: shortDay };

function noon(key: DayKey): Date {
  const { year, month, day } = dayParts(key);
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  date.setUTCHours(12);
  return date;
}

/** Le premier du mois s'écrit « 1er » : Intl l'ignore. */
function ordinalFirst(text: string): string {
  return text.replace(/(^|\s)1 (?=\p{L})/u, (_match, before: string) => `${before}1er `);
}

/**
 * Un jour civil : « jeudi 3 décembre 2026 » (long), « 3 déc. 2026 » (medium) ou
 * « 3 déc. » (short).
 */
export function formatDay(key: DayKey, style: DayStyle = 'medium'): string {
  return ordinalFirst(DAY_FORMATS[style].format(noon(key)));
}

/** Nom abrégé du mois d'un jour : « déc. », « mars ». */
export function formatMonth(key: DayKey): string {
  return monthOnly.format(noon(key));
}

/** Intervalle de jours : « du 4 nov. au 3 déc. 2026 » (l'année de début n'est écrite que si elle diffère). */
export function formatDayRange(start: DayKey, end: DayKey): string {
  const sameYear = dayParts(start).year === dayParts(end).year;
  return `du ${formatDay(start, sameYear ? 'short' : 'medium')} au ${formatDay(end, 'medium')}`;
}

/**
 * Étendue des chiffres affichés : bornée (« du 4 nov. au 3 déc. 2026 ») ou, pour tout
 * l'historique, ouverte sur le premier jour d'activité connu (« depuis le 29 nov. 2026 »).
 */
export function formatPeriodRange(start: DayKey | null, today: DayKey, firstActive?: DayKey): string {
  if (start !== null) return formatDayRange(start, today);
  return firstActive ? `depuis le ${formatDay(firstActive)}` : 'tout l’historique';
}

/**
 * Part en pourcentage entier. Les extrêmes ne sont jamais arrondis à tort : une part
 * infime mais réelle s'écrit « < 1 % », un presque-tout « > 99 % » ; « 0 % » et « 100 % »
 * sont réservés aux valeurs exactes.
 */
export function formatShare(ratio: number | null): string {
  if (ratio === null || !Number.isFinite(ratio)) return '—';
  const percent = ratio * 100;
  if (percent <= 0) return '0\u00a0%';
  if (percent < 1) return '<\u00a01\u00a0%';
  if (percent >= 100) return '100\u00a0%';
  if (percent > 99) return '>\u00a099\u00a0%';
  return `${Math.round(percent)}\u00a0%`;
}

/** Moyenne à une décimale au plus : « 9,7 », « 12 ». */
export function formatAverage(value: number): string {
  if (!Number.isFinite(value)) return '—';
  return average.format(value);
}

/**
 * Compteur pour un grand chiffre : exact tant qu'il tient dans une tuile (« 8 926 »),
 * abrégé au-delà (« 124,6 k »).
 */
export function formatCount(value: number): string {
  return Math.abs(value) < 100_000 ? formatInteger(value) : formatCompact(value);
}

/**
 * Texte destiné à la police pixel. Intl sépare les milliers par une espace fine insécable
 * (U+202F) que cette police dessine presque sans largeur : « 9 236 » s'y lirait « 9236 ».
 * On la remplace par une espace insécable pleine, qui garde le nombre sur une ligne.
 */
export function pixelSpacing(text: string): string {
  return text.replace(/[\u2009\u202f]/g, '\u00a0');
}

/** Noms des jours, du lundi au dimanche : en entier pour les lecteurs d'écran, abrégés pour la grille. */
export const WEEKDAYS: readonly { name: string; short: string }[] = [
  { name: 'lundi', short: 'lun' },
  { name: 'mardi', short: 'mar' },
  { name: 'mercredi', short: 'mer' },
  { name: 'jeudi', short: 'jeu' },
  { name: 'vendredi', short: 'ven' },
  { name: 'samedi', short: 'sam' },
  { name: 'dimanche', short: 'dim' },
];
