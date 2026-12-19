/**
 * Quand le panneau du terminal apparaît, faut-il y placer le focus ? En général oui : qui
 * ouvre le terminal veut y écrire. Mais pas au point de dérouter l'utilisateur.
 */

export interface RevealContext {
  /** Le panneau était déjà visible à son montage (l'app démarre sur l'onglet Terminal). */
  initial: boolean;
  /**
   * L'utilisateur vient d'agir (clic, touche), d'après `navigator.userActivation`.
   * `null` quand le navigateur ne sait pas le dire.
   */
  userActive: boolean | null;
  /** Le focus clavier est posé sur un onglet : l'utilisateur parcourt une barre aux flèches. */
  keyboardOnTab: boolean;
  /** Un dialogue modal est ouvert par-dessus l'atelier. */
  modalOpen: boolean;
}

export function shouldFocusOnReveal(context: RevealContext): boolean {
  // Le focus appartient au dialogue tant qu'il est ouvert.
  if (context.modalOpen) return false;
  // Aux flèches, chaque onglet traversé s'affiche : s'emparer du focus arrêterait le
  // parcours sur « Terminal », d'où les flèches ne font plus sortir.
  if (context.keyboardOnTab) return false;
  // Sans geste de l'utilisateur, le panneau n'est visible que parce que l'app vient de
  // démarrer dessus : la frappe ne doit pas partir dans un shell à son insu.
  if (context.userActive === null) return !context.initial;
  return context.userActive;
}
