import { describe, expect, it } from 'vitest';
import { isNavigationKey, nextIndex } from '@/features/palette/navigation';

describe('nextIndex', () => {
  it('fait boucler les flèches d’un bout à l’autre', () => {
    expect(nextIndex(4, 5, 'ArrowDown', 3)).toBe(0);
    expect(nextIndex(0, 5, 'ArrowUp', 3)).toBe(4);
    expect(nextIndex(1, 5, 'ArrowDown', 3)).toBe(2);
  });

  it('part du bon bout quand rien n’est sélectionné', () => {
    expect(nextIndex(-1, 5, 'ArrowDown', 3)).toBe(0);
    expect(nextIndex(-1, 5, 'ArrowUp', 3)).toBe(4);
  });

  it('va au début et à la fin', () => {
    expect(nextIndex(2, 5, 'Home', 3)).toBe(0);
    expect(nextIndex(2, 5, 'End', 3)).toBe(4);
  });

  it('saute d’une page et s’arrête aux extrémités', () => {
    expect(nextIndex(1, 20, 'PageDown', 8)).toBe(9);
    expect(nextIndex(15, 20, 'PageDown', 8)).toBe(19);
    expect(nextIndex(3, 20, 'PageUp', 8)).toBe(0);
  });

  it('se rabat sur une page d’une ligne si la taille est absurde', () => {
    expect(nextIndex(2, 5, 'PageDown', 0)).toBe(3);
  });

  it('renvoie -1 pour une liste vide', () => {
    expect(nextIndex(0, 0, 'ArrowDown', 3)).toBe(-1);
  });

  it('ramène une sélection hors limites dans la liste', () => {
    expect(nextIndex(12, 5, 'PageUp', 2)).toBe(2);
  });
});

describe('isNavigationKey', () => {
  it('ne reconnaît que les touches de déplacement', () => {
    expect(isNavigationKey('PageDown')).toBe(true);
    expect(isNavigationKey('Enter')).toBe(false);
  });
});
