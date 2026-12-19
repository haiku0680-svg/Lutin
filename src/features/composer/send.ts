/**
 * Envoi du brouillon : message, commande nommée ou commande shell, dans la conversation
 * ouverte ou dans une nouvelle. Pendant l'envoi le brouillon est marqué « en cours » ; il
 * n'est effacé qu'une fois l'envoi accepté, et reste en place (erreur notifiée) sinon.
 */
import type { Delivery, PromptAttachments, SessionID } from '@/api/types';
import { draftKey, EMPTY_DRAFT, useDraftStore, type ComposerDraft } from '@/features/composer/draft-store';
import { withBlenderPreviewInstruction } from '@/features/composer/blender-preview-prompt';
import { AUTO_MAX_OUTPUT_TOKENS, chooseAutoModel } from '@/features/composer/auto-model';
import { pathNote, toPromptFiles } from '@/features/composer/file-attachments';
import { promptAttachments } from '@/features/composer/mentions';
import { parseSubmission, type Submission } from '@/features/composer/submission';
import { stopSpeaking } from '@/features/voice/voice-store';
import { useAppStore } from '@/state/app-store';
import { useSessionStore } from '@/state/session-store';

export type ComposerDelivery = Delivery | 'interrupt';

export interface SendRequest {
  /** Conversation ouverte, ou `null` pour en créer une dans `directory`. */
  sessionID: SessionID | null;
  /** Dossier du projet courant : celui des nouvelles conversations. */
  directory: string | null;
  /** Remise choisie pour un message envoyé pendant que l'agent travaille. */
  delivery: ComposerDelivery;
}

type Sendable = Exclude<Submission, { kind: 'empty' }>;
/** Où part l'envoi : une conversation existante, ou une nouvelle dans ce dossier. */
type Target = { sessionID: SessionID } | { directory: string };

/**
 * Au-delà, l'envoi est tenu pour perdu. Le serveur répond d'ordinaire aussitôt (il accepte
 * le message puis travaille en arrière-plan) : une requête qui ne revient pas ne doit pas
 * figer le champ indéfiniment.
 */
const SEND_TIMEOUT_MS = 30_000;

class SendTimeoutError extends Error {}

/** Rejette si `promise` n'est pas réglée à temps ; sinon, se règle comme elle. */
function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () =>
        reject(
          new SendTimeoutError(
            'Le serveur OpenCode ne répond pas. Votre texte est conservé : vérifiez la conversation avant de le renvoyer.',
          ),
        ),
      ms,
    );
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

const FAILURE_TITLES: Record<Sendable['kind'], string> = {
  prompt: 'Envoi impossible',
  command: 'Lancement de la commande impossible',
  shell: 'Exécution de la commande impossible',
};

/**
 * Suit le brouillon d'une nouvelle conversation jusqu'à la conversation que l'envoi crée :
 * dès qu'elle s'ouvre, le texte et son état « en cours » s'y rattachent. Sans cela, un
 * envoi refusé après la création laisserait l'utilisateur devant un champ vide, son texte
 * resté sur l'écran d'accueil. Renvoie de quoi connaître la clé finale et arrêter le suivi.
 */
function followCreatedSession(fromKey: string): { key: () => string; stop: () => void } {
  const known = new Set(Object.keys(useSessionStore.getState().sessions));
  let key = fromKey;
  const stop = useSessionStore.subscribe((state) => {
    const id = state.activeID;
    // Seule une conversation née pendant l'envoi nous intéresse, et une seule fois.
    if (id === null || known.has(id) || key !== fromKey) return;
    key = draftKey(id, null);
    useDraftStore.getState().move(fromKey, key);
  });
  return { key: () => key, stop };
}

/** Ajoute aux `@fichier` mentionnés les fichiers glissés, collés ou choisis du brouillon. */
function withLooseFiles(attachments: PromptAttachments | undefined, draft: ComposerDraft): PromptAttachments | undefined {
  if (draft.files.length === 0) return attachments;
  const mentioned = attachments?.files ?? [];
  const known = new Set(mentioned.map((file) => file.uri));
  const loose = toPromptFiles(draft.files.filter((file) => !known.has(file.uri)));
  return { ...attachments, files: [...mentioned, ...loose] };
}

async function deliver(submission: Sendable, target: Target, draft: ComposerDraft, delivery: ComposerDelivery): Promise<void> {
  const app = useAppStore.getState();
  const sessions = useSessionStore.getState();
  const origin = { agent: app.draft.agent, model: app.draft.model };

  if (submission.kind === 'prompt') {
    const attachments = withLooseFiles(promptAttachments(submission.text, draft.attachments), draft);
    // Ajouté après le texte : les positions des mentions `@fichier`, calculées sur le texte tapé, restent justes.
    const text = withBlenderPreviewInstruction(submission.text) + pathNote(draft.files);
    if ('directory' in target) {
      await sessions.sendToNew(target.directory, text, { ...origin, attachments });
      return;
    }
    // La remise n'a de sens que si l'agent tourne ; sinon le serveur choisit.
    const busy = sessions.busy[target.sessionID] === true;
    if (delivery === 'interrupt') {
      if (busy) await withTimeout(sessions.interrupt(target.sessionID), SEND_TIMEOUT_MS);
      await sessions.send(target.sessionID, text, undefined, attachments);
      return;
    }
    await sessions.send(target.sessionID, text, busy ? delivery : undefined, attachments);
    return;
  }

  let id: SessionID;
  if ('directory' in target) {
    // Une commande a besoin d'une conversation où s'exécuter : on la crée et on l'ouvre.
    id = (await sessions.create(target.directory, origin)).id;
    sessions.select(id);
  } else {
    id = target.sessionID;
  }
  if (submission.kind === 'command') await sessions.runCommand(id, submission.name, submission.text);
  else await sessions.runShell(id, submission.command);
}

/**
 * Envoie le brouillon courant. Ne lève jamais : un échec est notifié et le texte conservé.
 * Renvoie `true` si l'envoi a été accepté.
 */
export async function sendDraft(request: SendRequest): Promise<boolean> {
  const { sessionID, directory } = request;
  const target: Target | null = sessionID !== null ? { sessionID } : directory !== null ? { directory } : null;
  if (target === null) return false;

  const startKey = draftKey(sessionID, directory);
  const drafts = useDraftStore.getState();
  if (drafts.sending[startKey]) return false;
  const draft = drafts.drafts[startKey] ?? EMPTY_DRAFT;
  const submission = parseSubmission(draft.text, useAppStore.getState().catalog.commands);
  if (submission.kind === 'empty') return false;
  if (submission.kind !== 'shell' && useAppStore.getState().autoModelEnabled) {
    const app = useAppStore.getState();
    const routingText = submission.kind === 'command' ? `${submission.name} ${submission.text}` : submission.text;
    const model = chooseAutoModel(
      app.catalog.models,
      routingText,
      {
        hasImage: draft.files.some((file) => file.kind === 'image'),
        requiresTools: draft.files.some((file) => file.kind === 'directory' || file.byPath === true),
      },
    );
    if (!model) {
      app.toast('warn', 'Aucun modèle gratuit adapté', `Aucun modèle actif à tarif nul ne prend en charge cette demande. Actualisez le catalogue.`);
      return false;
    }
    const next = { id: model.id, providerID: model.providerID };
    const current = sessionID ? useSessionStore.getState().sessions[sessionID]?.model : app.draft.model;
    if (current?.id !== next.id || current.providerID !== next.providerID) {
      if (sessionID) {
        drafts.setSending(startKey, true);
        const controller = new AbortController();
        try {
          await withTimeout(useSessionStore.getState().switchModel(sessionID, next, controller.signal), SEND_TIMEOUT_MS);
        } catch (error) {
          controller.abort();
          app.reportError('Changement de modèle impossible', error);
          return false;
        } finally {
          drafts.setSending(startKey, false);
        }
      } else app.setDraft({ model: next });
    }
    const output = model.providerID === 'openrouter' ? Math.min(AUTO_MAX_OUTPUT_TOKENS, model.limit.output) : model.limit.output;
    app.toast('info', `Auto · ${model.name}`, `0 € selon le catalogue · sortie max ${output.toLocaleString('fr-FR')} · contexte ${model.limit.context.toLocaleString('fr-FR')} · ${model.capabilities.tools ? 'outils' : 'sans outils'}`);
  }
  // Parler à l'agent pendant qu'il vous lit sa réponse précédente : on veut la suite, pas la fin.
  stopSpeaking();

  const follow = sessionID === null ? followCreatedSession(startKey) : null;
  const currentKey = (): string => follow?.key() ?? startKey;
  drafts.setSending(startKey, true);
  const delivering = deliver(submission, target, draft, request.delivery);
  try {
    await withTimeout(delivering, SEND_TIMEOUT_MS);
    useDraftStore.getState().clear(currentKey());
    return true;
  } catch (error) {
    useAppStore.getState().reportError(FAILURE_TITLES[submission.kind], error);
    if (error instanceof SendTimeoutError) {
      // La requête court toujours : si elle finit par aboutir, le texte resté dans le champ
      // ferait envoyer le même message deux fois. On le retire, sauf s'il a été retouché.
      const key = currentKey();
      delivering.then(
        () => {
          const drafts = useDraftStore.getState();
          if ((drafts.drafts[key] ?? EMPTY_DRAFT).text === draft.text) drafts.clear(key);
        },
        // L'utilisateur a déjà été prévenu par le délai dépassé : un second avis serait du bruit.
        (late: unknown) => console.warn('[compositeur] envoi échoué après le délai d’attente :', late),
      );
    }
    return false;
  } finally {
    follow?.stop();
    useDraftStore.getState().setSending(currentKey(), false);
  }
}
