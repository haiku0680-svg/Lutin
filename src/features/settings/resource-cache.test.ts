import { describe, expect, it } from 'vitest';
import { ResourceCache, withCached } from '@/features/settings/resource-cache';
import type { Resource } from '@/lib/use-resource';

const reload = (): void => undefined;

function resource<T>(status: Resource<T>['status'], data?: T, error?: string): Resource<T> {
  return { status, data, error, refreshing: false, reload };
}

describe('ResourceCache', () => {
  it('rend la dernière valeur retenue pour une clé', () => {
    const cache = new ResourceCache();
    cache.set('a', [1]);
    cache.set('a', [2]);
    expect(cache.get('a')).toEqual([2]);
    expect(cache.get('b')).toBeUndefined();
  });

  it('oublie les clés les moins récemment écrites au-delà de sa capacité', () => {
    const cache = new ResourceCache(2);
    cache.set('a', 1);
    cache.set('b', 2);
    cache.set('a', 3);
    cache.set('c', 4);
    expect(cache.get('b')).toBeUndefined();
    expect(cache.get('a')).toBe(3);
    expect(cache.get('c')).toBe(4);
  });
});

describe('withCached', () => {
  it('montre la valeur retenue pendant le chargement, comme une actualisation', () => {
    const result = withCached(resource<number[]>('loading'), [1, 2]);
    expect(result.status).toBe('ready');
    expect(result.data).toEqual([1, 2]);
    expect(result.refreshing).toBe(true);
    expect(result.reload).toBe(reload);
  });

  it('laisse le chargement tel quel sans valeur retenue', () => {
    const loading = resource<number[]>('loading');
    expect(withCached(loading, undefined)).toBe(loading);
  });

  it('ne masque jamais une erreur', () => {
    const failed = resource<number[]>('error', undefined, 'Le serveur a répondu 500.');
    expect(withCached(failed, [1])).toBe(failed);
  });

  it('préfère une lecture aboutie à la valeur retenue', () => {
    const ready = resource<number[]>('ready', [3]);
    expect(withCached(ready, [1])).toBe(ready);
  });
});
