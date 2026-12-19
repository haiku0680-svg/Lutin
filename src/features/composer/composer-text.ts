/**
 * Textes du champ de saisie qui dépendent du contexte : ce que le champ invite à écrire,
 * comment il se nomme pour un lecteur d'écran, et ce que fait le bouton d'envoi.
 */
import type { ComposerDelivery } from '@/features/composer/send';
import type { InputMode } from '@/features/composer/submission';

export interface PlaceholderContext {
  /** Une conversation est ouverte ; sinon le message en commencera une. */
  open: boolean;
  /** La conversation ouverte a déjà des messages. */
  started: boolean;
  /** L'agent travaille. */
  busy: boolean;
  /** Une permission ou une question attend une réponse au-dessus du champ. */
  awaiting: boolean;
  delivery: ComposerDelivery;
}

/** Invite affichée dans le champ vide : elle dit ce qu'un message fera maintenant. */
export function placeholderText(context: PlaceholderContext): string {
  if (!context.open) return 'Décrivez ce que vous voulez faire…';
  if (context.awaiting) return 'L’agent attend votre réponse ci-dessus…';
  if (context.busy) {
    if (context.delivery === 'interrupt') return 'Envoyez un message pour interrompre le tour en cours…';
    return context.delivery === 'steer'
      ? 'Guidez l’agent : il vous lira à sa prochaine étape…'
      : 'Écrivez la suite : l’agent la lira à la fin du tour…';
  }
  return context.started ? 'Répondez à l’agent…' : 'Écrivez votre message…';
}

type ModeKind = InputMode['kind'];

/** Nom accessible du champ, selon ce que son contenu sera à l'envoi. */
export const FIELD_LABELS: Record<ModeKind, string> = {
  prompt: 'Message pour l’agent',
  command: 'Commande et ses arguments',
  shell: 'Commande shell',
};

/** Libellé du bouton d'envoi. */
export const SEND_LABELS: Record<ModeKind, string> = {
  prompt: 'Envoyer',
  command: 'Lancer',
  shell: 'Exécuter',
};

/** Étiquette posée sur le cadre quand le champ ne contient pas un message ordinaire. */
export const MODE_LABELS: Record<ModeKind, string | null> = {
  prompt: null,
  command: 'Commande',
  shell: 'Shell',
};
