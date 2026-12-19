/**
 * Coupe des longs textes et des longues listes du fil : une sortie de dix mille lignes ne
 * doit ni noyer la conversation ni coûter son rendu tant qu'on ne demande pas à la voir.
 */

/**
 * Marge au-delà de la limite en deçà de laquelle on montre tout : cacher trois lignes
 * derrière un bouton agace plus que cela n'aide.
 */
const SLACK = 4;

export interface ClampedText {
  /** Texte à afficher. */
  text: string;
  /** Vrai si une partie du texte est masquée. */
  clamped: boolean;
  /** Lignes entièrement masquées (0 quand la coupe tombe au milieu d'une très longue ligne). */
  hiddenLines: number;
}

/**
 * Garde au plus `maxLines` lignes et `maxChars` caractères de `text`. La coupe se fait en
 * fin de ligne quand c'est possible ; une ligne unique démesurée (JSON minifié) est coupée
 * net et terminée par « … ».
 */
export function clampText(text: string, maxLines: number, maxChars = maxLines * 240): ClampedText {
  const lines = text.split('\n');
  if (lines.length <= maxLines + SLACK && text.length <= maxChars) return { text, clamped: false, hiddenLines: 0 };

  const kept: string[] = [];
  let length = 0;
  for (const line of lines) {
    if (kept.length >= maxLines || length + line.length > maxChars) break;
    kept.push(line);
    length += line.length + 1;
  }
  if (kept.length === 0) {
    // La première ligne dépasse à elle seule la limite.
    const first = lines[0] ?? '';
    return { text: `${first.slice(0, maxChars)}…`, clamped: true, hiddenLines: lines.length - 1 };
  }
  return { text: kept.join('\n'), clamped: true, hiddenLines: lines.length - kept.length };
}

export interface ClampedList<T> {
  shown: T[];
  /** Nombre d'éléments masqués. */
  hidden: number;
}

/** Garde les `max` premiers éléments, sauf si la liste ne dépasse la limite que de peu. */
export function clampList<T>(items: readonly T[], max: number): ClampedList<T> {
  if (items.length <= max + SLACK) return { shown: [...items], hidden: 0 };
  return { shown: items.slice(0, max), hidden: items.length - max };
}

/**
 * Coupe une liste de groupes (des fichiers et leurs lignes trouvées) pour ne garder que
 * `max` éléments au total : les premiers groupes entiers, puis le début du suivant.
 */
export function clampGroups<G extends { matches: readonly unknown[] }>(groups: readonly G[], max: number): ClampedList<G> {
  const total = groups.reduce((sum, group) => sum + group.matches.length, 0);
  if (total <= max + SLACK) return { shown: [...groups], hidden: 0 };
  const shown: G[] = [];
  let left = max;
  for (const group of groups) {
    if (left <= 0) break;
    shown.push(group.matches.length <= left ? group : { ...group, matches: group.matches.slice(0, left) });
    left -= group.matches.length;
  }
  return { shown, hidden: total - max };
}
