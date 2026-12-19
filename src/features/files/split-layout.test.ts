/** Tests de `split-layout.ts` : partage de la place entre l'arbre et l'aperçu. */
import { describe, expect, it } from 'vitest';
import {
  PREVIEW_MIN_HEIGHT,
  PREVIEW_MIN_WIDTH,
  SIDE_MIN_WIDTH,
  splitMode,
  TREE_MIN_HEIGHT,
  TREE_WIDTH,
  treeHeight,
  treeHeightBounds,
  treeWidth,
  treeWidthBounds,
} from '@/features/files/split-layout';

describe('splitMode', () => {
  it('empile l’arbre et l’aperçu dans un atelier étroit', () => {
    expect(splitMode(320)).toBe('stacked');
    expect(splitMode(SIDE_MIN_WIDTH - 1)).toBe('stacked');
  });

  it('les place côte à côte dès que la largeur le permet', () => {
    expect(splitMode(SIDE_MIN_WIDTH)).toBe('side');
    expect(splitMode(960)).toBe('side');
  });
});

describe('hauteur de l’arbre empilé', () => {
  it('laisse toujours sa hauteur minimale à l’aperçu', () => {
    expect(treeHeightBounds(700)).toEqual({ min: TREE_MIN_HEIGHT, max: 700 - PREVIEW_MIN_HEIGHT });
  });

  it('donne à l’arbre deux cinquièmes de la hauteur tant que rien n’est réglé', () => {
    expect(treeHeight(null, 700)).toBe(280);
  });

  it('respecte la hauteur réglée par l’utilisateur', () => {
    expect(treeHeight(200, 700)).toBe(200);
  });

  it('ramène une hauteur réglée trop grande ou trop petite dans les bornes', () => {
    expect(treeHeight(900, 700)).toBe(700 - PREVIEW_MIN_HEIGHT);
    expect(treeHeight(10, 700)).toBe(TREE_MIN_HEIGHT);
  });

  it('garde sa hauteur minimale à l’arbre dans un atelier très bas', () => {
    expect(treeHeightBounds(200)).toEqual({ min: TREE_MIN_HEIGHT, max: TREE_MIN_HEIGHT });
    expect(treeHeight(null, 200)).toBe(TREE_MIN_HEIGHT);
  });
});

describe('largeur de l’arbre en colonne', () => {
  it('part de la largeur initiale', () => {
    expect(treeWidth(null, 960)).toBe(TREE_WIDTH.initial);
  });

  it('laisse toujours sa largeur minimale à l’aperçu', () => {
    expect(treeWidthBounds(640)).toEqual({ min: TREE_WIDTH.min, max: 640 - PREVIEW_MIN_WIDTH });
    expect(treeWidth(400, 640)).toBe(640 - PREVIEW_MIN_WIDTH);
  });

  it('ne dépasse jamais sa largeur maximale', () => {
    expect(treeWidthBounds(2000).max).toBe(TREE_WIDTH.max);
    expect(treeWidth(900, 2000)).toBe(TREE_WIDTH.max);
  });

  it('ne descend jamais sous sa largeur minimale', () => {
    expect(treeWidth(20, 960)).toBe(TREE_WIDTH.min);
  });
});
