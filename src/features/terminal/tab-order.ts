/** Parcours de la barre d'onglets des terminaux : touches de déplacement et voisin d'un onglet fermé. */

/**
 * Onglet visé par une touche de déplacement depuis l'onglet `current` (-1 si aucun n'a le
 * focus), ou `null` si la touche n'en est pas une. Le parcours boucle, comme les autres
 * barres d'onglets de l'app.
 */
export function tabIndexForKey(key: string, current: number, count: number): number | null {
  if (count <= 0) return null;
  switch (key) {
    case 'ArrowRight':
    case 'ArrowDown':
      return (current + 1) % count;
    case 'ArrowLeft':
    case 'ArrowUp':
      return current <= 0 ? count - 1 : current - 1;
    case 'Home':
      return 0;
    case 'End':
      return count - 1;
    default:
      return null;
  }
}

/**
 * Onglet à activer quand on ferme `closed` : celui qui prend sa place (son voisin de
 * droite), à défaut son voisin de gauche. `null` s'il était le dernier.
 */
export function neighbourAfterClose(keys: readonly string[], closed: string): string | null {
  const index = keys.indexOf(closed);
  if (index === -1) return null;
  return keys[index + 1] ?? keys[index - 1] ?? null;
}
