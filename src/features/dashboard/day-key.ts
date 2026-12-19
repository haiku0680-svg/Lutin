/**
 * Arithmétique sur les jours civils, au format qu'emploie le serveur (`AAAA-MM-JJ`).
 *
 * Tous les calculs passent par l'UTC : un jour civil y dure toujours 24 h, alors qu'en
 * heure locale les changements d'heure en font de 23 ou 25 h et décaleraient les additions.
 * Seules `localDayKey` et `localMidnight` regardent le fuseau de la machine, parce que le
 * serveur regroupe l'activité dans ce même fuseau.
 */

/** Un jour civil : `2026-12-03`. L'ordre alphabétique est l'ordre chronologique. */
export type DayKey = string;

const DAY_MS = 86_400_000;
const PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

function pad(value: number, length: number): string {
  return String(value).padStart(length, '0');
}

/** Minuit UTC du jour, ou `NaN` si la clé ne désigne pas un vrai jour (`2026-02-31`). */
function toUtc(key: string): number {
  const match = PATTERN.exec(key);
  if (!match) return Number.NaN;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  // `setUTCFullYear` plutôt que `Date.UTC` : ce dernier lit les années 0 à 99 comme 1900 à 1999.
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  const exact = date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
  return exact ? date.getTime() : Number.NaN;
}

function fromUtc(timestamp: number): DayKey {
  const date = new Date(timestamp);
  return `${pad(date.getUTCFullYear(), 4)}-${pad(date.getUTCMonth() + 1, 2)}-${pad(date.getUTCDate(), 2)}`;
}

/** Vrai pour une chaîne `AAAA-MM-JJ` qui désigne un jour existant. */
export function isDayKey(value: unknown): value is DayKey {
  return typeof value === 'string' && !Number.isNaN(toUtc(value));
}

/** Année, mois (1 à 12) et jour d'une clé valide. */
export function dayParts(key: DayKey): { year: number; month: number; day: number } {
  const date = new Date(toUtc(key));
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() };
}

/** Jour civil d'un instant, dans le fuseau de la machine. */
export function localDayKey(timestamp: number): DayKey {
  const date = new Date(timestamp);
  return `${pad(date.getFullYear(), 4)}-${pad(date.getMonth() + 1, 2)}-${pad(date.getDate(), 2)}`;
}

/** Instant (ms) où le jour commence dans le fuseau de la machine. */
export function localMidnight(key: DayKey): number {
  const { year, month, day } = dayParts(key);
  const date = new Date(0);
  date.setFullYear(year, month - 1, day);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

/** Le jour situé `amount` jours plus tard (ou plus tôt si négatif). */
export function addDays(key: DayKey, amount: number): DayKey {
  return fromUtc(toUtc(key) + Math.round(amount) * DAY_MS);
}

/** Nombre de jours de `start` à `end` (négatif si `end` précède `start`). */
export function daysBetween(start: DayKey, end: DayKey): number {
  return Math.round((toUtc(end) - toUtc(start)) / DAY_MS);
}

/** Rang du jour dans une semaine qui commence le lundi : 0 = lundi … 6 = dimanche. */
export function weekdayIndex(key: DayKey): number {
  return (new Date(toUtc(key)).getUTCDay() + 6) % 7;
}

/** Le lundi de la semaine du jour. */
export function startOfWeek(key: DayKey): DayKey {
  return addDays(key, -weekdayIndex(key));
}

/** Ramène un jour dans l'intervalle `[first, last]`. */
export function clampDay(key: DayKey, first: DayKey, last: DayKey): DayKey {
  if (key < first) return first;
  if (key > last) return last;
  return key;
}
