import { useEffect } from 'react';
import { ResourceCache, withCached } from '@/features/settings/resource-cache';
import { useResource, type Resource } from '@/lib/use-resource';

// Partagée par toutes les sections : elle survit au démontage du panneau, c'est son rôle.
const cache = new ResourceCache();

/** `useResource`, plus la dernière valeur connue affichée d'emblée quand on revient sur une section. */
export function useCachedResource<T>(key: string, load: (signal: AbortSignal) => Promise<T>): Resource<T> {
  const resource = useResource(key, load);
  const fresh = resource.status === 'ready' ? resource.data : undefined;

  useEffect(() => {
    if (fresh !== undefined) cache.set(key, fresh);
  }, [key, fresh]);

  return withCached(resource, cache.get<T>(key));
}
