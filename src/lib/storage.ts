/**
 * Préférences d'interface persistées dans `localStorage` (thème, largeurs de panneaux,
 * dernier dossier ouvert…). Rien de sensible n'y est jamais écrit.
 */

const PREFIX = 'lutin:';

/** Lit une préférence ; renvoie `fallback` si elle est absente, illisible ou d'une autre forme. */
export function loadPreference<T>(key: string, fallback: T, isValid: (value: unknown) => value is T): T {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    if (raw === null) return fallback;
    const value: unknown = JSON.parse(raw);
    return isValid(value) ? value : fallback;
  } catch (error) {
    // Stockage désactivé ou JSON corrompu : la préférence est simplement perdue.
    console.warn(`[préférences] lecture de « ${key} » impossible :`, error);
    return fallback;
  }
}

export function savePreference(key: string, value: unknown): void {
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify(value));
  } catch (error) {
    console.warn(`[préférences] écriture de « ${key} » impossible :`, error);
  }
}

export const isString = (value: unknown): value is string => typeof value === 'string';
export const isBoolean = (value: unknown): value is boolean => typeof value === 'boolean';
export const isFiniteNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
export const isStringOrNull = (value: unknown): value is string | null => value === null || typeof value === 'string';
export const isStringArray = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === 'string');
