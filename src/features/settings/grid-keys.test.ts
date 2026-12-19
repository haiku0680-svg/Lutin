import { describe, expect, it } from 'vitest';
import { countColumns, gridTarget } from '@/features/settings/grid-keys';

describe('nombre de colonnes d’une grille', () => {
  it('compte les cases de la première rangée', () => {
    expect(countColumns([0, 0, 0, 180, 180, 180])).toBe(3);
    expect(countColumns([12, 12, 208, 208, 404, 404])).toBe(2);
  });

  it('voit une seule rangée quand toutes les cases sont alignées', () => {
    expect(countColumns([8, 8, 8, 8])).toBe(4);
  });

  it('voit une seule colonne quand chaque case est sous la précédente', () => {
    expect(countColumns([0, 40, 80])).toBe(1);
  });

  it('tolère des positions fractionnaires sur une même rangée', () => {
    expect(countColumns([10, 10.5, 9.75, 60])).toBe(3);
  });

  it('vaut zéro sans case', () => {
    expect(countColumns([])).toBe(0);
  });
});

describe('déplacement dans une grille de trois colonnes sur deux rangées', () => {
  const move = (key: string, index: number): number | null => gridTarget(key, index, 6, 3);

  it('va à droite et à gauche dans l’ordre de lecture', () => {
    expect(move('ArrowRight', 0)).toBe(1);
    expect(move('ArrowLeft', 4)).toBe(3);
  });

  it('passe à la rangée suivante en bout de rangée', () => {
    expect(move('ArrowRight', 2)).toBe(3);
    expect(move('ArrowLeft', 3)).toBe(2);
  });

  it('boucle de la dernière case à la première, et inversement', () => {
    expect(move('ArrowRight', 5)).toBe(0);
    expect(move('ArrowLeft', 0)).toBe(5);
  });

  it('descend et monte d’une rangée en gardant la colonne', () => {
    expect(move('ArrowDown', 1)).toBe(4);
    expect(move('ArrowUp', 5)).toBe(2);
  });

  it('reste sur place au bord haut et au bord bas', () => {
    expect(move('ArrowUp', 1)).toBe(1);
    expect(move('ArrowDown', 4)).toBe(4);
  });

  it('saute à la première et à la dernière case', () => {
    expect(move('Home', 4)).toBe(0);
    expect(move('End', 1)).toBe(5);
  });

  it('ignore les autres touches', () => {
    expect(move('Enter', 1)).toBeNull();
    expect(move(' ', 1)).toBeNull();
    expect(move('Tab', 1)).toBeNull();
  });
});

describe('déplacement dans une grille à la dernière rangée incomplète', () => {
  // Huit cases sur trois colonnes : la dernière rangée n'a que deux cases (6 et 7).
  const move = (key: string, index: number): number | null => gridTarget(key, index, 8, 3);

  it('descend sur la dernière case quand il n’y a rien juste en dessous', () => {
    expect(move('ArrowDown', 5)).toBe(7);
  });

  it('descend normalement quand la case du dessous existe', () => {
    expect(move('ArrowDown', 3)).toBe(6);
    expect(move('ArrowDown', 4)).toBe(7);
  });

  it('ne descend pas plus bas que la dernière rangée', () => {
    expect(move('ArrowDown', 6)).toBe(6);
    expect(move('ArrowDown', 7)).toBe(7);
  });
});

describe('déplacement sur une seule rangée ou une seule colonne', () => {
  it('traite haut et bas comme précédent et suivant sur une rangée', () => {
    expect(gridTarget('ArrowDown', 2, 8, 8)).toBe(3);
    expect(gridTarget('ArrowUp', 0, 8, 8)).toBe(7);
    expect(gridTarget('ArrowDown', 7, 8, 8)).toBe(0);
  });

  it('parcourt une colonne en boucle', () => {
    expect(gridTarget('ArrowDown', 2, 3, 1)).toBe(0);
    expect(gridTarget('ArrowUp', 0, 3, 1)).toBe(2);
  });

  it('reste linéaire quand les colonnes annoncées dépassent le nombre de cases', () => {
    expect(gridTarget('ArrowDown', 1, 3, 12)).toBe(2);
  });
});

describe('cas limites', () => {
  it('ne renvoie rien pour une grille vide', () => {
    expect(gridTarget('ArrowRight', 0, 0, 3)).toBeNull();
  });

  it('repart de la première case quand le rang courant est inconnu', () => {
    expect(gridTarget('ArrowRight', -1, 6, 3)).toBe(1);
    expect(gridTarget('ArrowRight', 42, 6, 3)).toBe(1);
  });

  it('considère au moins une colonne', () => {
    expect(gridTarget('ArrowDown', 0, 4, 0)).toBe(1);
    expect(gridTarget('ArrowDown', 0, 4, Number.NaN)).toBe(1);
  });
});
