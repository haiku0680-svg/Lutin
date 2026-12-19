/**
 * Sous-conversations lues à part. Le store des sessions ne charge que les conversations de
 * premier niveau : celles des sous-agents n'y entrent qu'au fil des événements. Pour que
 * chaque ligne affichée connaisse les siennes, ce module les demande au serveur, peu à la
 * fois, et les relit quand la conversation parente a changé depuis.
 */
import { create } from 'zustand';
import { ApiError, errorMessage } from '@/api/client';
import { api } from '@/api/endpoints';
import type { SessionID, SessionInfo } from '@/api/types';
import { useServerEvent } from '@/state/event-bus';

/**
 * Lectures simultanées : le navigateur ne tient que six connexions par serveur, flux
 * d'événements compris, et la discussion ou l'atelier doivent toujours en trouver une libre.
 */
const MAX_PARALLEL = 2;
/** Délai avant de retenter une lecture qui a échoué. */
export const RETRY_AFTER_MS = 30_000;

type Known = Readonly<Record<SessionID, SessionInfo>>;
type Stamps = Readonly<Record<SessionID, number>>;

/** Conversation dont on veut les sous-conversations, avec son `time.updated` du moment. */
export interface ParentStamp {
  id: SessionID;
  stamp: number;
}

const recentlyFailed = (failures: ReadonlyMap<SessionID, number>, id: SessionID, now: number): boolean => {
  const failedAt = failures.get(id);
  return failedAt !== undefined && now - failedAt < RETRY_AFTER_MS;
};

/**
 * Parents à (re)lire : jamais lus, ou modifiés depuis leur dernière lecture. Sont écartés
 * ceux déjà en cours de lecture et ceux dont la lecture vient d'échouer.
 */
export function parentsToLoad(
  candidates: readonly ParentStamp[],
  stamps: Stamps,
  pending: ReadonlySet<SessionID>,
  failures: ReadonlyMap<SessionID, number>,
  now: number,
): ParentStamp[] {
  return candidates.filter(
    ({ id, stamp }) => stamps[id] !== stamp && !pending.has(id) && !recentlyFailed(failures, id, now),
  );
}

/** Remplace les sous-conversations connues de `parentID` par celles que le serveur vient de rendre. */
export function replaceChildren(known: Known, parentID: SessionID, children: readonly SessionInfo[]): Known {
  const next: Record<SessionID, SessionInfo> = {};
  for (const [id, session] of Object.entries(known)) {
    // Celles que le serveur ne rend plus ont été supprimées ailleurs.
    if (session.parentID !== parentID) next[id] = session;
  }
  for (const child of children) next[child.id] = child;
  return next;
}

/** `id` et toutes ses sous-conversations connues, à tous les niveaux. */
export function branchIDs(known: Known, id: SessionID): Set<SessionID> {
  const branch = new Set<SessionID>([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const session of Object.values(known)) {
      if (session.parentID && branch.has(session.parentID) && !branch.has(session.id)) {
        branch.add(session.id);
        grew = true;
      }
    }
  }
  return branch;
}

/** Copie de `record` sans les clés `keys` ; le même objet si aucune n'y figurait. */
export function omitKeys<T>(record: Readonly<Record<string, T>>, keys: ReadonlySet<string>): Readonly<Record<string, T>> {
  if (!Object.keys(record).some((key) => keys.has(key))) return record;
  return Object.fromEntries(Object.entries(record).filter(([key]) => !keys.has(key)));
}

interface SubSessionState {
  /** Conversations lues à part du store : sous-conversations, et parents hors de la liste chargée. */
  known: Known;
  /** Par parent : le `time.updated` qu'il avait quand ses sous-conversations ont été lues. */
  stamps: Stamps;

  /** Demande les sous-conversations de ces parents, si elles ne sont pas à jour. */
  request: (parents: readonly ParentStamp[]) => void;
  /** Lit une conversation isolée (le parent, hors liste, de la conversation ouverte). */
  fetchOne: (id: SessionID) => void;
  rename: (id: SessionID, title: string) => void;
  /** Oublie une conversation supprimée ou archivée, avec ses sous-conversations. */
  forget: (id: SessionID) => void;
}

const queue: ParentStamp[] = [];
/** Parents en file ou en cours de lecture. */
const pending = new Set<SessionID>();
const failures = new Map<SessionID, number>();
/** Conversations isolées déjà demandées (en cours, lues ou introuvables). */
const asked = new Set<SessionID>();

export const useSubSessionStore = create<SubSessionState>()((set, get) => {
  const forget = (id: SessionID): void => {
    const branch = branchIDs(get().known, id);
    const known = omitKeys(get().known, branch);
    const stamps = omitKeys(get().stamps, branch);
    if (known !== get().known || stamps !== get().stamps) set({ known, stamps });
  };

  const pump = (): void => {
    let reading = pending.size - queue.length;
    while (reading < MAX_PARALLEL) {
      const next = queue.shift();
      if (!next) return;
      reading += 1;
      void load(next);
    }
  };

  const load = async ({ id, stamp }: ParentStamp): Promise<void> => {
    try {
      const page = await api.sessions.children(id);
      failures.delete(id);
      set({ known: replaceChildren(get().known, id, page.data), stamps: { ...get().stamps, [id]: stamp } });
    } catch (error) {
      if (error instanceof ApiError && error.isNotFound) {
        // Le parent a disparu entre-temps : plus rien à lire, ni à retenter.
        forget(id);
      } else {
        failures.set(id, Date.now());
        console.warn(`[conversations] sous-conversations de ${id} illisibles :`, errorMessage(error));
      }
    } finally {
      pending.delete(id);
      pump();
    }
  };

  return {
    known: {},
    stamps: {},

    request: (parents) => {
      const wanted = parentsToLoad(parents, get().stamps, pending, failures, Date.now());
      for (const parent of wanted) {
        pending.add(parent.id);
        queue.push(parent);
      }
      if (wanted.length > 0) pump();
    },

    fetchOne: (id) => {
      if (asked.has(id) || recentlyFailed(failures, id, Date.now())) return;
      asked.add(id);
      api.sessions.get(id).then(
        (session) => set({ known: { ...get().known, [session.id]: session } }),
        (error: unknown) => {
          // Introuvable : la question est réglée. Toute autre panne pourra se retenter.
          if (error instanceof ApiError && error.isNotFound) return;
          asked.delete(id);
          failures.set(id, Date.now());
          console.warn(`[conversations] lecture de ${id} impossible :`, errorMessage(error));
        },
      );
    },

    rename: (id, title) => {
      const session = get().known[id];
      if (session && session.title !== title) set({ known: { ...get().known, [id]: { ...session, title } } });
    },

    forget,
  };
});

const SYNC_EVENTS = ['session.renamed', 'session.deleted', 'session.archived'] as const;

/**
 * Tient les conversations lues à part au fil des événements du serveur : le store des
 * sessions ne le fait que pour celles qu'il connaît lui-même.
 */
export function useSubSessionSync(): void {
  useServerEvent(SYNC_EVENTS, (event) => {
    const { rename, forget } = useSubSessionStore.getState();
    if (event.type === 'session.renamed') rename(event.data.sessionID, event.data.title);
    else forget(event.data.sessionID);
  });
}
