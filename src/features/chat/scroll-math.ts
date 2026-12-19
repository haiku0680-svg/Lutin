/**
 * Décisions de défilement du fil, séparées du DOM pour être testables : rester collé en
 * bas pendant que l'agent écrit, lâcher prise dès que l'utilisateur remonte, proposer de
 * redescendre, charger l'historique en approchant du haut.
 */

export interface ScrollMetrics {
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
}

/** En deçà de cette distance du bas, on considère que l'utilisateur suit la fin du fil. */
export const STICK_THRESHOLD = 48;
/** Au-delà, le bouton « Aller en bas » se montre même sans nouveauté. */
export const JUMP_THRESHOLD = 320;
/** En deçà de cette distance du haut, on charge les messages plus anciens. */
export const OLDER_THRESHOLD = 480;

export function distanceFromBottom(metrics: ScrollMetrics): number {
  return Math.max(0, metrics.scrollHeight - metrics.clientHeight - metrics.scrollTop);
}

/**
 * Le fil reste-t-il collé en bas après un défilement ? Revenir près du bas recolle ; remonter
 * décolle. Entre les deux (le contenu a grandi sous une vue immobile) l'état ne change pas :
 * c'est justement le cas où l'on veut suivre, ou ne pas déranger.
 */
export function nextStuck(stuck: boolean, previousTop: number, metrics: ScrollMetrics): boolean {
  if (distanceFromBottom(metrics) <= STICK_THRESHOLD) return true;
  // Tolérance d'un pixel : les positions fractionnaires s'arrondissent d'une lecture à l'autre.
  if (metrics.scrollTop < previousTop - 1) return false;
  return stuck;
}

/** Faut-il proposer de redescendre ? Jamais tant que le fil suit la fin. */
export function shouldOfferJump(stuck: boolean, hasNews: boolean, metrics: ScrollMetrics): boolean {
  if (stuck) return false;
  return hasNews || distanceFromBottom(metrics) > JUMP_THRESHOLD;
}

export function isNearTop(metrics: ScrollMetrics): boolean {
  return metrics.scrollTop <= OLDER_THRESHOLD;
}

/**
 * Position de défilement qui garde un repère au même endroit de l'écran après une
 * insertion au-dessus de lui : on compense exactement son déplacement.
 */
export function anchoredScrollTop(scrollTop: number, offsetBefore: number, offsetAfter: number): number {
  return Math.max(0, scrollTop + (offsetAfter - offsetBefore));
}
