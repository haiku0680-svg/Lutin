/** Navigation au clavier dans un groupe de boutons radio disposés en grille. */

/**
 * Nombre de colonnes d'une grille, déduit de la position verticale de ses cases prises dans
 * l'ordre de lecture : la première rangée s'arrête à la première case placée plus bas.
 */
export function countColumns(tops: readonly number[]): number {
  const first = tops[0];
  if (first === undefined) return 0;
  let columns = 0;
  for (const top of tops) {
    // Un pixel de tolérance : les positions mesurées peuvent être fractionnaires.
    if (Math.abs(top - first) > 1) break;
    columns += 1;
  }
  return columns;
}

/**
 * Case à rejoindre depuis `index` dans une grille de `count` cases sur `columns` colonnes,
 * ou `null` si la touche ne concerne pas la grille.
 *
 * Gauche et droite parcourent toutes les cases dans l'ordre de lecture, en boucle : c'est
 * le comportement attendu d'un groupe de boutons radio. Haut et bas changent de rangée sans
 * boucler ; sur une seule rangée ou une seule colonne, ils reviennent à ce parcours linéaire.
 */
export function gridTarget(key: string, index: number, count: number, columns: number): number | null {
  if (count <= 0) return null;
  const current = index < 0 || index >= count ? 0 : index;
  // Une mesure inexploitable (aucune case, valeur non finie) ramène à une simple liste.
  const width = Number.isFinite(columns) ? Math.min(Math.max(1, Math.floor(columns)), count) : 1;
  const linear = width === 1 || width >= count;
  const next = (current + 1) % count;
  const previous = (current - 1 + count) % count;

  switch (key) {
    case 'ArrowRight':
      return next;
    case 'ArrowLeft':
      return previous;
    case 'ArrowDown': {
      if (linear) return next;
      const below = current + width;
      if (below < count) return below;
      // Rangée suivante incomplète : on descend sur sa dernière case plutôt que de rester bloqué.
      const lastRowStart = Math.floor((count - 1) / width) * width;
      return current < lastRowStart ? count - 1 : current;
    }
    case 'ArrowUp': {
      if (linear) return previous;
      const above = current - width;
      return above >= 0 ? above : current;
    }
    case 'Home':
      return 0;
    case 'End':
      return count - 1;
    default:
      return null;
  }
}
