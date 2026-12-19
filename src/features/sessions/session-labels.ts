/** Textes d'une ligne de la liste : moment de la dernière activité, projet, état de l'agent. */
import type { Project, SessionInfo } from '@/api/types';
import { scannerForMood, type ScannerMode, type ScannerTone } from '@/features/lutin/scanner';
import { dayBucket, formatRelativeDay, formatTime, plural } from '@/lib/format';
import { basename } from '@/lib/path';
import type { Activity } from '@/state/session-reducer';

export type DayBucket = ReturnType<typeof dayBucket>;

/**
 * Moment de la dernière activité. Sous l'intitulé « Hier », répéter « hier » sur chaque
 * ligne n'apprend rien : on y donne l'heure, comme sous « Aujourd'hui ».
 */
export function activityTimeLabel(timestamp: number, group: DayBucket, now: number): string {
  const bucket = dayBucket(timestamp, now);
  if (group === 'yesterday' && bucket === 'yesterday') return formatTime(timestamp);
  const label = formatRelativeDay(timestamp, now);
  // « 24 sept. » sans année se lit comme le 24 septembre dernier : une date d'une autre année le dit.
  const year = new Date(timestamp).getFullYear();
  return bucket === 'older' && year !== new Date(now).getFullYear() ? `${label} ${year}` : label;
}

/** Nom du projet d'une conversation : celui que l'utilisateur lui a donné, sinon son dossier. */
export function projectLabel(session: SessionInfo, projects: readonly Project[]): string {
  const name = projects.find((project) => project.id === session.projectID)?.name?.trim();
  return name ? name : basename(session.location.directory);
}

/** Ce qu'une conversation attend de l'utilisateur, s'il y a lieu. */
export type WaitingKind = 'permission' | 'form';

export const WAITING_LABELS: Readonly<Record<WaitingKind, string>> = {
  permission: 'attend votre accord',
  form: 'attend votre réponse',
};

/**
 * Indicateur d'une conversation dont l'agent tourne : l'allure du scanner et le verbe
 * d'activité. Sans activité parlante (l'app vient de se reconnecter), un verbe neutre.
 */
export function busyIndicator(activity: Activity): { mode: ScannerMode; tone: ScannerTone; label: string } {
  const look = scannerForMood(activity.mood);
  if (look.mode === 'off' || look.mode === 'still') return { mode: 'scan', tone: 'accent', label: 'travaille' };
  return { ...look, label: activity.label };
}

/** Longueur au-delà de laquelle un titre est abrégé dans une phrase. */
const QUOTED_TITLE_MAX = 80;

/** Titre entre guillemets pour une phrase ; abrégé s'il est très long, sans couper un caractère en deux. */
export function quotedTitle(title: string): string {
  const chars = [...title];
  const shown = chars.length > QUOTED_TITLE_MAX ? `${chars.slice(0, QUOTED_TITLE_MAX - 1).join('').trimEnd()}…` : title;
  return `«\u00a0${shown}\u00a0»`;
}

/** Ce qu'une suppression emporte, et qu'elle est sans retour. */
export function deletionWarning(title: string, subCount: number): string {
  const extent =
    subCount === 0 ? '' : subCount === 1 ? ', avec sa sous-conversation' : `, avec ses ${plural(subCount, 'sous-conversation')}`;
  return `${quotedTitle(title)} sera supprimée définitivement${extent}. Cette action est irréversible.`;
}

/** L'état qui l'emporte à l'affichage : une question en suspens, puis le travail, puis la nouveauté. */
export type RowState = 'waiting' | 'busy' | 'unread' | 'idle';

export function rowState(flags: { waiting: boolean; busy: boolean; unread: boolean }): RowState {
  if (flags.waiting) return 'waiting';
  if (flags.busy) return 'busy';
  if (flags.unread) return 'unread';
  return 'idle';
}
