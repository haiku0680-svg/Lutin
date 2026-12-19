/** Choix « Ce projet / Tous » de la liste, mémorisé d'un lancement à l'autre. */
import { loadPreference, savePreference } from '@/lib/storage';

/** `project` : les conversations du dossier courant. `all` : celles de tous les projets. */
export type ScopeChoice = 'project' | 'all';

const PREFERENCE_KEY = 'sessions.scope';

export const isScopeChoice = (value: unknown): value is ScopeChoice => value === 'project' || value === 'all';

export function loadScopeChoice(): ScopeChoice {
  return loadPreference(PREFERENCE_KEY, 'project', isScopeChoice);
}

export function saveScopeChoice(choice: ScopeChoice): void {
  savePreference(PREFERENCE_KEY, choice);
}
