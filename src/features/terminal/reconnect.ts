/**
 * Cadence des reconnexions d'un terminal dont la connexion est tombée alors que son
 * processus tourne encore. Mêmes bornes que le flux d'événements de l'app (`api/events.ts`).
 */

export const RECONNECT_MIN_MS = 500;
export const RECONNECT_MAX_MS = 8_000;

/** En deçà, une connexion rouverte puis reperdue compte comme un échec de plus. */
export const STABLE_CONNECTION_MS = 5_000;

/**
 * Attente avant la tentative n° `attempt` (la première porte le numéro 1) : 0,5 s, 1 s, 2 s,
 * 4 s, puis 8 s indéfiniment. Pas d'aléa : le serveur est local et ne sert que cette app,
 * il n'y a pas de foule de clients à désynchroniser.
 */
export function reconnectDelay(attempt: number): number {
  const rank = Number.isFinite(attempt) ? Math.max(1, Math.floor(attempt)) : 1;
  // Le plafond est atteint dès la cinquième tentative : inutile d'élever 2 à de grandes puissances.
  return Math.min(RECONNECT_MAX_MS, RECONNECT_MIN_MS * 2 ** Math.min(rank - 1, 16));
}

/**
 * Numéro de la prochaine tentative après une coupure. `openForMs` est la durée pendant
 * laquelle la dernière connexion est restée ouverte (`null` si elle ne s'est jamais ouverte).
 * On ne repart de la première tentative qu'après une connexion stable : un serveur qui
 * accepte puis referme aussitôt ne doit pas être martelé toutes les 500 ms.
 */
export function nextAttempt(previous: number, openForMs: number | null): number {
  if (openForMs !== null && openForMs >= STABLE_CONNECTION_MS) return 1;
  return Math.max(0, Math.floor(previous)) + 1;
}
