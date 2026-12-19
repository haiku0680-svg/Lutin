import { useCallback, useState } from 'react';
import { loadPreference, savePreference } from '@/lib/storage';

/**
 * État React doublé d'une préférence persistée : la valeur est relue au montage et écrite
 * à chaque changement (hauteur de l'arbre, arbre replié…).
 */
export function useStoredState<T>(key: string, fallback: T, isValid: (value: unknown) => value is T): [T, (value: T) => void] {
  const [value, setValue] = useState<T>(() => loadPreference(key, fallback, isValid));
  const update = useCallback(
    (next: T): void => {
      setValue(next);
      savePreference(key, next);
    },
    [key],
  );
  return [value, update];
}
