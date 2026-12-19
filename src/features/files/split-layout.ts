/**
 * Partage de la place entre l'arbre et l'aperçu. Dans un atelier étroit ils s'empilent
 * (l'arbre au-dessus) ; dès qu'il est assez large, l'arbre passe en colonne à gauche et
 * l'aperçu gagne toute la hauteur. Logique pure.
 */

export type SplitMode = 'stacked' | 'side';

/** Largeur de l'onglet à partir de laquelle l'arbre passe à gauche de l'aperçu. */
export const SIDE_MIN_WIDTH = 640;

/** Hauteur minimale de l'arbre empilé : sa barre d'outils et trois lignes. */
export const TREE_MIN_HEIGHT = 108;
/** Hauteur minimale de l'aperçu empilé : ses barres et quelques lignes de code. */
export const PREVIEW_MIN_HEIGHT = 168;
/** Part de la hauteur donnée à l'arbre tant que l'utilisateur n'a rien réglé. */
const TREE_HEIGHT_RATIO = 0.4;

export const TREE_WIDTH = { min: 180, max: 440, initial: 248 } as const;
/** Largeur minimale de l'aperçu à côté de l'arbre. */
export const PREVIEW_MIN_WIDTH = 360;

export interface Bounds {
  min: number;
  max: number;
}

const clamp = (value: number, bounds: Bounds): number => Math.min(bounds.max, Math.max(bounds.min, Math.round(value)));

export function splitMode(width: number): SplitMode {
  return width >= SIDE_MIN_WIDTH ? 'side' : 'stacked';
}

/** Hauteurs possibles de l'arbre empilé dans un onglet haut de `available` pixels. */
export function treeHeightBounds(available: number): Bounds {
  const max = Math.max(TREE_MIN_HEIGHT, Math.floor(available - PREVIEW_MIN_HEIGHT));
  return { min: TREE_MIN_HEIGHT, max };
}

/** Hauteur de l'arbre empilé : celle que l'utilisateur a réglée (`null` s'il n'a rien réglé), ramenée au possible. */
export function treeHeight(wanted: number | null, available: number): number {
  return clamp(wanted ?? available * TREE_HEIGHT_RATIO, treeHeightBounds(available));
}

/** Largeurs possibles de l'arbre en colonne dans un onglet large de `available` pixels. */
export function treeWidthBounds(available: number): Bounds {
  const max = Math.min(TREE_WIDTH.max, Math.max(TREE_WIDTH.min, Math.floor(available - PREVIEW_MIN_WIDTH)));
  return { min: TREE_WIDTH.min, max };
}

export function treeWidth(wanted: number | null, available: number): number {
  return clamp(wanted ?? TREE_WIDTH.initial, treeWidthBounds(available));
}
