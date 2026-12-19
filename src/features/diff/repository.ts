/** Ce que le panneau a besoin de savoir du dépôt git du dossier ouvert. */

export interface Repository {
  /** Le dossier est-il suivi par git ? `null` tant qu'on l'ignore (chargement, erreur). */
  known: boolean | null;
  /** Branche courante ; `null` hors dépôt ou sur un commit détaché. */
  current: string | null;
  /** Branche de base, à laquelle les vues « Branche » et « Commits » se comparent. */
  base: string | null;
}

export const UNKNOWN_REPOSITORY: Repository = { known: null, current: null, base: null };

const nonEmpty = (value: unknown): string | null => (typeof value === 'string' && value.length > 0 ? value : null);

/**
 * Relit la réponse de `/api/vcs`. Hors dépôt, le serveur ne signale pas d'erreur : il
 * renvoie une forme vide (`{ branch: {} }`), sans fournisseur ni branche.
 */
export function readRepository(value: unknown): Repository {
  if (typeof value !== 'object' || value === null) return UNKNOWN_REPOSITORY;
  const info = value as { provider?: unknown; branch?: unknown };
  const branch = typeof info.branch === 'object' && info.branch !== null ? (info.branch as Record<string, unknown>) : {};
  const current = nonEmpty(branch.current);
  return { known: nonEmpty(info.provider) !== null || current !== null, current, base: nonEmpty(branch.default) };
}
