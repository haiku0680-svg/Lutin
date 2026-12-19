/** Place disponible dans le panneau, que l'utilisateur élargit ou resserre à sa guise. */
export type Density = 'narrow' | 'regular' | 'wide';

/**
 * Seuils mesurés sur les contenus de l'en-tête : sous 240 px le choix « Ce projet / Tous »
 * ne tient plus en toutes lettres à côté du titre ; sous 280 px le raccourci du bouton
 * « Nouvelle conversation » tronquerait son libellé.
 */
export function densityFor(width: number): Density {
  if (width < 240) return 'narrow';
  return width < 280 ? 'regular' : 'wide';
}
