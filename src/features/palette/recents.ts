/** Actions lancées récemment depuis la palette : elles sont proposées en premier à l'ouverture. */
import { isStringArray, loadPreference, savePreference } from '@/lib/storage';

const STORAGE_KEY = 'palette.recent-actions';

/** Au-delà, les plus anciennes sont oubliées. */
export const RECENT_CAPACITY = 8;

/** Place `id` en tête de l'historique, sans doublon, borné à `capacity` entrées. */
export function pushRecent(history: readonly string[], id: string, capacity = RECENT_CAPACITY): string[] {
  return [id, ...history.filter((item) => item !== id)].slice(0, Math.max(0, capacity));
}

/**
 * Historique tel qu'il doit être lu : sans doublon ni entrée vide, borné. Ce qui vient du
 * stockage a pu être écrit par une autre version de l'app, ou modifié à la main.
 */
export function sanitizeRecent(history: readonly string[], capacity = RECENT_CAPACITY): string[] {
  const unique: string[] = [];
  for (const id of history) {
    if (id.length > 0 && !unique.includes(id)) unique.push(id);
  }
  return unique.slice(0, Math.max(0, capacity));
}

export function loadRecentActions(): string[] {
  return sanitizeRecent(loadPreference(STORAGE_KEY, [], isStringArray));
}

export function rememberAction(id: string): void {
  savePreference(STORAGE_KEY, pushRecent(loadRecentActions(), id));
}
