/** Mots et teintes de l'état d'un terminal, tels que les montrent ses onglets et ses bandeaux. */
import type { ConnectionPhase } from '@/features/terminal/pty-connection';

/** Ce que l'onglet d'un terminal doit en dire, sans plus. */
export interface TabSnapshot {
  id: string;
  title: string;
  phase: ConnectionPhase;
  exitCode: number | null;
  error: string | null;
  /** Numéro de la tentative de reconnexion en cours ; 0 hors reconnexion. */
  attempt: number;
  /** La connexion s'est déjà ouverte au moins une fois pour ce processus. */
  connected: boolean;
}

export type StatusTone = 'ok' | 'warn' | 'err' | 'mute';

/** « Processus terminé (code 0) », ou sans code quand le serveur ne l'a pas donné. */
export function exitText(code: number | null): string {
  return code === null ? 'Processus terminé' : `Processus terminé (code ${code})`;
}

/** Teinte du petit pixel d'état d'un onglet. */
export function phaseTone(phase: ConnectionPhase): StatusTone {
  switch (phase) {
    case 'open':
      return 'ok';
    case 'creating':
    case 'connecting':
    case 'reconnecting':
      return 'warn';
    case 'exited':
      return 'mute';
    case 'lost':
    case 'failed':
      return 'err';
  }
}

/** État en toutes lettres, pour l'infobulle et les lecteurs d'écran. */
export function phaseText(tab: Pick<TabSnapshot, 'phase' | 'exitCode' | 'connected'>): string {
  if (isOpening(tab)) return 'Ouverture…';
  switch (tab.phase) {
    case 'creating':
    case 'connecting':
      return 'Ouverture…';
    case 'open':
      return 'En cours';
    case 'reconnecting':
      return 'Reconnexion…';
    case 'exited':
      return exitText(tab.exitCode);
    case 'lost':
      return 'Terminal introuvable';
    case 'failed':
      return 'Échec du lancement';
  }
}

/** Phrase du bandeau de reconnexion : la première tentative ne mérite pas de numéro. */
export function reconnectText(attempt: number): string {
  return attempt > 1 ? `Connexion perdue, nouvelle tentative (essai ${attempt})…` : 'Connexion perdue, reconnexion…';
}

/**
 * Vrai tant que le terminal n'a encore rien affiché : on montre alors l'écran d'ouverture.
 * Une première connexion qui échoue passe en reconnexion, mais il n'y a encore rien de
 * « perdu » à signaler : l'ouverture continue simplement.
 */
export function isOpening(tab: Pick<TabSnapshot, 'phase' | 'connected'>): boolean {
  return tab.phase === 'creating' || tab.phase === 'connecting' || (tab.phase === 'reconnecting' && !tab.connected);
}
