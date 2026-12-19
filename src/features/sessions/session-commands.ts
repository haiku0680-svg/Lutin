/**
 * Actions de la liste sur une conversation. Chacune prévient elle-même l'utilisateur en
 * cas d'échec et dit si elle a réussi : l'appelant n'a plus qu'à ajuster l'affichage.
 */
import { ApiError } from '@/api/client';
import { api } from '@/api/endpoints';
import type { SessionID, SessionInfo } from '@/api/types';
import { useSubSessionStore } from '@/features/sessions/sub-sessions';
import { useAppStore } from '@/state/app-store';
import { useSessionStore } from '@/state/session-store';

const app = () => useAppStore.getState();
const sessions = () => useSessionStore.getState();
const subSessions = () => useSubSessionStore.getState();

/** Ouvre une conversation dans la vue de discussion. */
export function openSession(id: SessionID): void {
  sessions().select(id);
  app().setView('chat');
}

export async function renameSession(id: SessionID, title: string): Promise<boolean> {
  try {
    await sessions().rename(id, title);
    // Le store ne retient le titre que des conversations qu'il connaît.
    subSessions().rename(id, title);
    return true;
  } catch (error) {
    app().reportError('Impossible de renommer la conversation', error);
    return false;
  }
}

/** Duplique une conversation et ouvre la copie. Renvoie la copie, ou `null` en cas d'échec. */
export async function duplicateSession(id: SessionID): Promise<SessionInfo | null> {
  try {
    const copy = await sessions().fork(id);
    app().setView('chat');
    return copy;
  } catch (error) {
    // Le serveur refuse de dupliquer une conversation sans message : ce n'est pas une panne.
    if (error instanceof ApiError && error.status === 400 && /empty session/i.test(error.message)) {
      app().toast('info', 'Rien à dupliquer', 'Cette conversation ne contient encore aucun message.');
    } else {
      app().reportError('Impossible de dupliquer la conversation', error);
    }
    return null;
  }
}

export async function archiveSession(id: SessionID): Promise<boolean> {
  try {
    await sessions().archive(id);
    subSessions().forget(id);
    return true;
  } catch (error) {
    app().reportError('Impossible d’archiver la conversation', error);
    return false;
  }
}

/** Annule un archivage : la conversation revient dans la liste. */
export async function restoreSession(id: SessionID): Promise<boolean> {
  try {
    await api.sessions.update(id, { archived: false });
    // Le serveur annonce le retour de la conversation ; relire la liste couvre une coupure du direct.
    void sessions().loadSessions();
    return true;
  } catch (error) {
    app().reportError('Impossible de rétablir la conversation', error);
    return false;
  }
}

export async function deleteSession(id: SessionID): Promise<boolean> {
  try {
    await sessions().remove(id);
    subSessions().forget(id);
    return true;
  } catch (error) {
    app().reportError('Impossible de supprimer la conversation', error);
    return false;
  }
}

export function copySessionID(id: SessionID): void {
  navigator.clipboard.writeText(id).then(
    () => app().toast('ok', 'Identifiant copié', id),
    (error: unknown) => app().reportError('Impossible de copier l’identifiant', error),
  );
}

export async function loadMoreSessions(): Promise<void> {
  try {
    await sessions().loadMoreSessions();
  } catch (error) {
    app().reportError('Impossible de charger la suite des conversations', error);
  }
}
