/** Déplacement de la sélection dans la liste de résultats, au clavier. */

const NAVIGATION_KEYS = ['ArrowDown', 'ArrowUp', 'Home', 'End', 'PageDown', 'PageUp'] as const;

export type NavigationKey = (typeof NAVIGATION_KEYS)[number];

export function isNavigationKey(key: string): key is NavigationKey {
  return (NAVIGATION_KEYS as readonly string[]).includes(key);
}

/**
 * Index sélectionné après une touche de navigation, ou -1 si la liste est vide.
 * Les flèches bouclent d'un bout à l'autre ; les sauts de page s'arrêtent aux extrémités,
 * pour qu'on sache qu'on y est arrivé.
 */
export function nextIndex(current: number, count: number, key: NavigationKey, pageSize: number): number {
  if (count <= 0) return -1;
  const last = count - 1;
  const from = Math.min(Math.max(current, 0), last);
  const page = Math.max(1, Math.floor(pageSize));
  switch (key) {
    case 'ArrowDown':
      // Sans sélection, la première flèche vers le bas va sur la première entrée.
      return current < 0 ? 0 : (from + 1) % count;
    case 'ArrowUp':
      return current < 0 ? last : (from - 1 + count) % count;
    case 'Home':
      return 0;
    case 'End':
      return last;
    case 'PageDown':
      return Math.min(last, from + page);
    case 'PageUp':
      return Math.max(0, from - page);
  }
}
