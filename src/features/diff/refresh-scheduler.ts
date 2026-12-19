/**
 * Regroupe les demandes de rechargement des modifications.
 *
 * Pendant qu'un agent travaille, les événements arrivent en rafale (chaque fichier écrit,
 * chaque fin d'étape). Recharger à chacun ferait trembler l'affichage et saturerait le
 * serveur : on attend une accalmie, sans jamais attendre trop longtemps, et jamais deux
 * chargements à la fois.
 */

export interface RefreshSchedulerOptions {
  /** Lance le rechargement. L'appelant signale ensuite son déroulement avec `setBusy`. */
  run: () => void;
  /** Accalmie attendue après la dernière demande, en millisecondes. */
  delay: number;
  /** Attente maximale depuis la première demande, même si les demandes continuent. */
  maxWait: number;
}

export interface RefreshScheduler {
  /** Demande un rechargement, regroupé avec les demandes voisines. */
  request: () => void;
  /** Signale qu'un chargement est en cours (`true`) ou vient de finir (`false`). */
  setBusy: (busy: boolean) => void;
  /** Panneau visible ou non : masqué, les demandes sont retenues jusqu'à son retour. */
  setActive: (active: boolean) => void;
  /** Annule tout ce qui est en attente. */
  dispose: () => void;
}

export function createRefreshScheduler({ run, delay, maxWait }: RefreshSchedulerOptions): RefreshScheduler {
  let pending = false;
  let busy = false;
  let active = true;
  let firstRequest = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const clear = (): void => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };

  const fire = (): void => {
    timer = null;
    // Occupé ou masqué : la demande reste en attente, `setBusy` ou `setActive` la reprendra.
    if (!pending || busy || !active) return;
    pending = false;
    run();
  };

  const schedule = (wait: number): void => {
    clear();
    timer = setTimeout(fire, Math.max(0, wait));
  };

  return {
    request() {
      const now = Date.now();
      if (!pending) {
        pending = true;
        firstRequest = now;
      }
      if (!active || busy) return;
      schedule(Math.min(delay, firstRequest + maxWait - now));
    },
    setBusy(next) {
      if (busy === next) return;
      busy = next;
      // Ce qui a changé pendant le chargement n'y figure peut-être pas : on repart pour un tour.
      if (!busy && pending && active) {
        firstRequest = Date.now();
        schedule(delay);
      }
    },
    setActive(next) {
      if (active === next) return;
      active = next;
      if (!active) clear();
      // De retour à l'écran avec du retard : inutile de faire patienter davantage.
      else if (pending && !busy) schedule(0);
    },
    dispose() {
      clear();
      pending = false;
    },
  };
}
