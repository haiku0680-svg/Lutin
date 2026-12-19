/**
 * Mémoire des dernières listes lues par les réglages. Chaque changement de section remonte
 * le panneau : sans elle, revenir sur une section ferait réapparaître « Chargement… » à
 * chaque fois. Avec elle, la dernière liste connue s'affiche aussitôt pendant que la
 * nouvelle lecture se fait. Logique pure, sans React.
 */
import type { Resource } from '@/lib/use-resource';

/** Assez pour quelques projets ouverts tour à tour ; au-delà, les plus anciens sont oubliés. */
const MAX_ENTRIES = 24;

export class ResourceCache {
  private readonly entries = new Map<string, unknown>();

  constructor(private readonly maxEntries = MAX_ENTRIES) {}

  get<T>(key: string): T | undefined {
    return this.entries.get(key) as T | undefined;
  }

  set(key: string, value: unknown): void {
    // Réinsérer place la clé en fin d'ordre : la Map garde ainsi l'ordre d'usage.
    this.entries.delete(key);
    this.entries.set(key, value);
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next();
      if (oldest.done) break;
      this.entries.delete(oldest.value);
    }
  }
}

/**
 * Combine l'état d'une lecture et la dernière valeur retenue pour sa clé : tant que la
 * lecture n'a rien donné, la valeur retenue tient lieu de résultat, présentée comme une
 * actualisation en cours. Une erreur reste une erreur : elle doit se voir.
 */
export function withCached<T>(resource: Resource<T>, cached: T | undefined): Resource<T> {
  if (resource.status !== 'loading' || cached === undefined) return resource;
  return { ...resource, status: 'ready', data: cached, refreshing: true };
}
