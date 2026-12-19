/**
 * Ce que la voix fait d'elle-même, branché une fois pour toute l'app : la lecture
 * automatique à la fin d'un tour, et la touche Échap qui coupe la lecture.
 */
import { useEffect } from 'react';
import { errorMessage } from '@/api/client';
import { api } from '@/api/endpoints';
import type { SessionID, SessionMessage } from '@/api/types';
import { concernsOpenConversation, finalAnswer, type TurnAnswer } from '@/features/voice/turn-answer';
import { stopSpeaking, useVoiceStore } from '@/features/voice/voice-store';
import { useSessionStore } from '@/state/session-store';
import { onServerEvent } from '@/state/event-bus';

const TURN_SUCCEEDED = ['session.execution.succeeded'] as const;
/**
 * Le message de fin de tour n'arrive qu'avec la relecture du fil qui suit l'événement (lot
 * d'événements, anti-rebond, requête) : on le guette un moment avant de lire quand même.
 */
const POLL_MS = 250;
const MAX_WAIT_MS = 3_000;
const SUB_PAGE = 20;

/** Dernier tour lu automatiquement : un événement rejoué après une reconnexion ne le relit pas. */
let lastAutoRead: string | null = null;

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function messagesOf(sessionID: SessionID): Promise<readonly SessionMessage[] | null> {
  const thread = useSessionStore.getState().threads[sessionID];
  if (thread?.status === 'ready') return thread.messages;
  // Sous-conversation jamais ouverte : son fil n'est pas en mémoire, on lit sa fin au serveur.
  try {
    const page = await api.sessions.messages(sessionID, { limit: SUB_PAGE });
    return [...page.data].reverse();
  } catch (error) {
    console.warn(`[voix] fin du tour de ${sessionID} illisible :`, errorMessage(error));
    return null;
  }
}

async function settledAnswer(sessionID: SessionID): Promise<TurnAnswer | null> {
  let answer: TurnAnswer | null = null;
  for (let waited = 0; waited <= MAX_WAIT_MS; waited += POLL_MS) {
    await wait(POLL_MS);
    // Un nouveau tour est parti entre-temps : la réponse attendue n'est plus la dernière.
    if (useSessionStore.getState().busy[sessionID]) return null;
    const live = useSessionStore.getState().threads[sessionID]?.status === 'ready';
    const messages = await messagesOf(sessionID);
    if (messages === null) return null;
    answer = finalAnswer(messages);
    // Lu au serveur, le fil est déjà complet : inutile d'y revenir.
    if (answer?.ended || !live) return answer;
  }
  return answer;
}

async function readFinishedTurn(sessionID: SessionID): Promise<void> {
  const stillWanted = (): boolean => {
    const voice = useVoiceStore.getState();
    const sessions = useSessionStore.getState();
    return (
      voice.prefs.autoRead &&
      voice.support === 'ready' &&
      concernsOpenConversation(sessionID, sessions.activeID, sessions.sessions, voice.prefs.includeSubConversations)
    );
  };
  if (!stillWanted()) return;
  const answer = await settledAnswer(sessionID);
  // La conversation a pu changer, ou la lecture être désactivée, pendant l'attente.
  if (!answer || !stillWanted() || lastAutoRead === answer.key) return;
  lastAutoRead = answer.key;
  const sessions = useSessionStore.getState();
  const title = sessions.sessions[sessionID]?.title;
  const own = sessionID === sessions.activeID;
  useVoiceStore.getState().speak(answer.text, {
    key: answer.key,
    title: own ? 'Lecture de la réponse' : `Lecture de la sous-conversation${title ? ` « ${title} »` : ''}`,
  });
}

/** Monte la voix : détection des voix, lecture automatique, Échap. À appeler une fois, à la racine. */
export function useVoiceRuntime(): void {
  useEffect(() => {
    useVoiceStore.getState().init();
  }, []);

  useEffect(
    () =>
      onServerEvent(TURN_SUCCEEDED, (event) => {
        const { prefs, support } = useVoiceStore.getState();
        if (!prefs.autoRead || support !== 'ready') return;
        void readFinishedTurn(event.data.sessionID);
      }),
    [],
  );

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || event.isComposing) return;
      if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
      if (useVoiceStore.getState().reading === null) return;
      // Dans le terminal, Échap appartient au shell.
      if (event.target instanceof Element && event.target.closest('[data-hotkeys="off"]') !== null) return;
      // Pas de preventDefault : Échap garde aussi son sens ailleurs (arrêter l'agent, replier
      // un bloc). Les surfaces flottantes, elles, l'interceptent avant qu'il n'arrive ici.
      stopSpeaking();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
}
