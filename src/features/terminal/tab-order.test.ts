/** Tests du parcours de la barre d'onglets des terminaux. */
import { describe, expect, it } from 'vitest';
import { neighbourAfterClose, tabIndexForKey } from '@/features/terminal/tab-order';

describe('tabIndexForKey', () => {
  it('avance et recule d’un onglet', () => {
    expect(tabIndexForKey('ArrowRight', 0, 3)).toBe(1);
    expect(tabIndexForKey('ArrowDown', 1, 3)).toBe(2);
    expect(tabIndexForKey('ArrowLeft', 2, 3)).toBe(1);
    expect(tabIndexForKey('ArrowUp', 1, 3)).toBe(0);
  });

  it('boucle aux deux extrémités', () => {
    expect(tabIndexForKey('ArrowRight', 2, 3)).toBe(0);
    expect(tabIndexForKey('ArrowLeft', 0, 3)).toBe(2);
  });

  it('va au premier et au dernier onglet', () => {
    expect(tabIndexForKey('Home', 2, 3)).toBe(0);
    expect(tabIndexForKey('End', 0, 3)).toBe(2);
  });

  it('part d’une extrémité quand aucun onglet n’a le focus', () => {
    expect(tabIndexForKey('ArrowRight', -1, 3)).toBe(0);
    expect(tabIndexForKey('ArrowLeft', -1, 3)).toBe(2);
  });

  it('reste sur place avec un seul onglet', () => {
    expect(tabIndexForKey('ArrowRight', 0, 1)).toBe(0);
    expect(tabIndexForKey('ArrowLeft', 0, 1)).toBe(0);
  });

  it('ignore les autres touches', () => {
    for (const key of ['Enter', ' ', 'Tab', 'Delete', 'F2', 'a']) {
      expect(tabIndexForKey(key, 0, 3)).toBeNull();
    }
  });

  it('ne vise rien dans une barre vide', () => {
    expect(tabIndexForKey('ArrowRight', -1, 0)).toBeNull();
    expect(tabIndexForKey('Home', -1, 0)).toBeNull();
  });
});

describe('neighbourAfterClose', () => {
  const keys = ['a', 'b', 'c'];

  it('active l’onglet qui prend la place de l’onglet fermé', () => {
    expect(neighbourAfterClose(keys, 'a')).toBe('b');
    expect(neighbourAfterClose(keys, 'b')).toBe('c');
  });

  it('se rabat sur le voisin de gauche quand on ferme le dernier de la barre', () => {
    expect(neighbourAfterClose(keys, 'c')).toBe('b');
  });

  it('ne rend rien quand on ferme le seul onglet', () => {
    expect(neighbourAfterClose(['a'], 'a')).toBeNull();
  });

  it('ne rend rien pour un onglet inconnu', () => {
    expect(neighbourAfterClose(keys, 'z')).toBeNull();
    expect(neighbourAfterClose([], 'a')).toBeNull();
  });
});
