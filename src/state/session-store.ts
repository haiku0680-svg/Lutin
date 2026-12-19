/**
 * État des conversations : liste des sessions, fils de messages, direct, permissions et
 * questions en attente. Les transformations pures sont dans `session-reducer.ts` (un fil)
 * et `session-events.ts` (l'ensemble) ; ce fichier orchestre les appels à l'API.
 *
 * Les actions qui échouent lèvent : c'est à l'appelant (le composant) de notifier
 * l'utilisateur, typiquement avec `useAppStore.getState().reportError(...)`.
 */
import { create } from 'zustand';
import { ApiError, errorMessage } from '@/api/client';
import { api } from '@/api/endpoints';
import type {
  Delivery,
  FormAnswer,
  InboxItem,
  InboxUserItem,
  MessageID,
  ModelRef,
  PermissionReply,
  PromptAttachments,
  ServerEvent,
  SessionID,
  SessionInfo,
} from '@/api/types';
import { isStringOrNull, loadPreference, savePreference } from '@/lib/storage';
import { useAppStore } from '@/state/app-store';
import {
  applyEvents,
  dropSession,
  emptySlices,
  sortOrder,
  without,
  type SessionEffect,
  type SessionSlices,
} from '@/state/session-events';
import {
  emptyThread,
  IDLE,
  LOCAL_PREFIX,
  mergeTail,
  prependOlder,
  threadFromPage,
  type Activity,
  type Thread,
} from '@/state/session-reducer';

const MESSAGES_PAGE = 60;
const SESSIONS_PAGE = 100;
/** Les événements sont appliqués par lots : un rendu par lot plutôt qu'un par delta. */
const EVENT_BATCH_MS = 24;
const TAIL_DEBOUNCE_MS = 150;

interface SessionState extends SessionSlices {
  status: 'idle' | 'loading' | 'ready' | 'error';
  error?: string;
  sessionsCursor: string | null;
  loadingMoreSessions: boolean;

  loadSessions: () => Promise<void>;
  loadMoreSessions: () => Promise<void>;
  /** Resynchronise tout après une (re)connexion du flux d'événements. */
  resync: () => Promise<void>;
  /** Ouvre une session (ou aucune avec `null` : écran « nouvelle conversation »). */
  select: (id: SessionID | null) => void;
  create: (directory: string, options?: { agent?: string | null; model?: ModelRef | null }) => Promise<SessionInfo>;
  rename: (id: SessionID, title: string) => Promise<void>;
  archive: (id: SessionID) => Promise<void>;
  remove: (id: SessionID) => Promise<void>;
  /** Crée une sous-session reprenant l'historique (jusqu'à `before` exclu) et l'ouvre. */
  fork: (id: SessionID, before?: MessageID) => Promise<SessionInfo>;

  loadThread: (id: SessionID, replace?: boolean) => Promise<void>;
  refreshSession: (id: SessionID) => Promise<void>;
  loadOlder: (id: SessionID) => Promise<void>;

  /** Envoie un message. `delivery` ne compte que si l'agent tourne déjà. */
  send: (id: SessionID, text: string, delivery?: Delivery, attachments?: PromptAttachments) => Promise<void>;
  /** Crée une session dans `directory`, l'ouvre et y envoie `text`. */
  sendToNew: (
    directory: string,
    text: string,
    options?: { agent?: string | null; model?: ModelRef | null; attachments?: PromptAttachments },
  ) => Promise<SessionInfo>;
  runCommand: (id: SessionID, name: string, text: string) => Promise<void>;
  runShell: (id: SessionID, command: string) => Promise<void>;
  compact: (id: SessionID) => Promise<void>;
  interrupt: (id: SessionID) => Promise<void>;
  cancelPending: (id: SessionID, inboxID: MessageID) => Promise<void>;
  switchModel: (id: SessionID, model: ModelRef, signal?: AbortSignal) => Promise<void>;
  switchAgent: (id: SessionID, agent: string) => Promise<void>;
  replyPermission: (id: SessionID, requestID: string, decision: PermissionReply, message?: string) => Promise<void>;
  replyForm: (id: SessionID, formID: string, answer: FormAnswer) => Promise<void>;
  cancelForm: (id: SessionID, formID: string, message?: string) => Promise<void>;

  /** Point d'entrée du flux d'événements. */
  handleEvent: (event: ServerEvent) => void;
}

const isUserInbox = (item: InboxItem): item is InboxUserItem => item.type === 'user';

const queue: ServerEvent[] = [];
let flushTimer: ReturnType<typeof setTimeout> | undefined;
const tailTimers = new Map<SessionID, ReturnType<typeof setTimeout>>();
const tailSequence = new Map<SessionID, number>();
let sendCounter = 0;

export const useSessionStore = create<SessionState>()((set, get) => {
  const upsert = (info: SessionInfo): void => {
    const sessions = { ...get().sessions, [info.id]: info };
    set({ sessions, order: sortOrder(sessions) });
  };

  const patchThread = (id: SessionID, patch: (thread: Thread) => Thread): void => {
    const thread = get().threads[id];
    if (!thread) return;
    const next = patch(thread);
    if (next !== thread) set({ threads: { ...get().threads, [id]: next } });
  };

  const fetchSession = async (id: SessionID): Promise<void> => {
    try {
      upsert(await api.sessions.get(id));
    } catch (error) {
      if (error instanceof ApiError && error.isNotFound) {
        set(dropSession(get(), id));
        return;
      }
      console.warn(`[sessions] relecture de ${id} impossible :`, errorMessage(error));
    }
  };

  const fetchTail = async (id: SessionID): Promise<void> => {
    const sequence = (tailSequence.get(id) ?? 0) + 1;
    tailSequence.set(id, sequence);
    try {
      const page = await api.sessions.messages(id, { limit: MESSAGES_PAGE });
      // Une relecture plus récente est partie entre-temps : celle-ci est périmée.
      if (tailSequence.get(id) !== sequence) return;
      patchThread(id, (thread) => mergeTail(thread, page.data, page.cursor.next, MESSAGES_PAGE));
    } catch (error) {
      console.warn(`[fil] relecture de ${id} impossible :`, errorMessage(error));
    }
  };

  const scheduleTail = (id: SessionID): void => {
    if (tailTimers.has(id)) return;
    tailTimers.set(
      id,
      setTimeout(() => {
        tailTimers.delete(id);
        void fetchTail(id);
      }, TAIL_DEBOUNCE_MS),
    );
  };

  const runEffects = (effects: SessionEffect[]): void => {
    const done = new Set<string>();
    for (const effect of effects) {
      const key = 'id' in effect ? `${effect.kind}:${effect.id}` : effect.kind;
      if (done.has(key)) continue;
      done.add(key);
      switch (effect.kind) {
        case 'tail':
          scheduleTail(effect.id);
          break;
        case 'session':
          void fetchSession(effect.id);
          break;
        case 'catalog':
          void useAppStore.getState().loadCatalog();
          break;
        case 'projects':
          void useAppStore.getState().loadProjects();
          break;
        case 'update-available':
          useAppStore
            .getState()
            .toast('info', `OpenCode ${effect.version} est disponible`, 'Mettez à jour depuis l’app officielle ou le CLI.');
          break;
      }
    }
  };

  const flush = (): void => {
    flushTimer = undefined;
    const events = queue.splice(0);
    if (events.length === 0) return;
    const { state, effects } = applyEvents(get(), events, Date.now());
    set(state);
    runEffects(effects);
  };

  const syncBusy = async (): Promise<void> => {
    try {
      const ids = await api.sessions.active();
      const busy: Record<SessionID, true> = {};
      for (const id of ids) busy[id] = true;
      // Une activité « en cours » sans agent qui tourne est un reliquat d'avant la coupure.
      const activity = { ...get().activity };
      for (const [id, current] of Object.entries(activity)) {
        if (!busy[id] && (current.mood === 'thinking' || current.mood === 'writing' || current.mood === 'working')) {
          activity[id] = IDLE;
        }
      }
      for (const id of ids) {
        const current = activity[id];
        if (!current || current.mood === 'idle' || current.mood === 'done') {
          activity[id] = { mood: 'thinking', label: 'réfléchit', since: Date.now() };
        }
      }
      set({ busy, activity });
    } catch (error) {
      console.warn('[sessions] état d’activité indisponible :', errorMessage(error));
    }
  };

  return {
    ...emptySlices(),
    status: 'idle',
    sessionsCursor: null,
    loadingMoreSessions: false,

    loadSessions: async () => {
      if (get().status !== 'ready') set({ status: 'loading', error: undefined });
      try {
        const page = await api.sessions.list({ limit: SESSIONS_PAGE });
        const fresh = new Map(page.data.map((session) => [session.id, session]));
        const oldest = page.data.reduce((min, session) => Math.min(min, session.time.updated), Number.POSITIVE_INFINITY);
        const sessions: Record<SessionID, SessionInfo> = {};
        for (const session of Object.values(get().sessions)) {
          // Une session racine qui devrait figurer dans cette page et n'y est plus a été
          // supprimée ou archivée ailleurs (app officielle, CLI).
          const expected = !session.parentID && session.time.updated >= oldest;
          if (expected && !fresh.has(session.id) && !get().busy[session.id] && session.id !== get().activeID) continue;
          sessions[session.id] = session;
        }
        for (const session of page.data) sessions[session.id] = session;
        const hadCursor = get().sessionsCursor;
        set({
          status: 'ready',
          error: undefined,
          sessions,
          order: sortOrder(sessions),
          // Ne pas perdre la pagination déjà engagée lors d'une simple resynchronisation.
          sessionsCursor: hadCursor ?? (page.data.length >= SESSIONS_PAGE ? (page.cursor.next ?? null) : null),
        });
      } catch (error) {
        if (get().status === 'ready') {
          console.warn('[sessions] resynchronisation impossible :', errorMessage(error));
          return;
        }
        set({ status: 'error', error: errorMessage(error) });
      }
    },

    loadMoreSessions: async () => {
      const cursor = get().sessionsCursor;
      if (!cursor || get().loadingMoreSessions) return;
      set({ loadingMoreSessions: true });
      try {
        const page = await api.sessions.list({ limit: SESSIONS_PAGE, cursor });
        const sessions = { ...get().sessions };
        for (const session of page.data) sessions[session.id] = session;
        set({
          sessions,
          order: sortOrder(sessions),
          sessionsCursor: page.data.length >= SESSIONS_PAGE ? (page.cursor.next ?? null) : null,
          loadingMoreSessions: false,
        });
      } catch (error) {
        set({ loadingMoreSessions: false });
        throw error;
      }
    },

    resync: async () => {
      await Promise.all([get().loadSessions(), syncBusy()]);
      const active = get().activeID;
      if (active) {
        // La session ouverte peut être plus ancienne que la première page de la liste.
        if (!get().sessions[active]) await fetchSession(active);
        await get().loadThread(active);
      }
    },

    select: (id) => {
      savePreference('session.active', id);
      if (id === null) {
        set({ activeID: null });
        return;
      }
      set({ activeID: id, unread: without(get().unread, id) });
      if (!get().sessions[id]) void fetchSession(id);
      if (!get().threads[id] || get().threads[id]?.status === 'error') void get().loadThread(id);
    },

    create: async (directory, options = {}) => {
      const info = await api.sessions.create({
        directory,
        agent: options.agent ?? undefined,
        model: options.model ?? undefined,
      });
      upsert(info);
      return info;
    },

    rename: async (id, title) => {
      await api.sessions.update(id, { title });
      const session = get().sessions[id];
      if (session) upsert({ ...session, title });
    },

    archive: async (id) => {
      await api.sessions.update(id, { archived: true });
      set(dropSession(get(), id));
    },

    remove: async (id) => {
      await api.sessions.remove(id);
      set(dropSession(get(), id));
    },

    fork: async (id, before) => {
      const info = await api.sessions.fork(id, before);
      upsert(info);
      get().select(info.id);
      return info;
    },

    refreshSession: async (id) => { upsert(await api.sessions.get(id)); },

    loadThread: async (id, replace = false) => {
      const existing = get().threads[id];
      if (!existing || existing.status === 'error') {
        set({ threads: { ...get().threads, [id]: { ...emptyThread('loading'), pending: existing?.pending ?? [] } } });
      }
      const optional = async <T>(label: string, call: Promise<T[]>): Promise<T[]> => {
        try {
          return await call;
        } catch (error) {
          console.warn(`[fil] ${label} indisponible pour ${id} :`, errorMessage(error));
          return [];
        }
      };
      try {
        const [page, inbox, permissions, forms] = await Promise.all([
          api.sessions.messages(id, { limit: MESSAGES_PAGE }),
          optional('boîte d’entrée', api.sessions.inbox(id)),
          optional('permissions', api.sessions.permissions(id)),
          optional('questions', api.sessions.forms(id)),
        ]);
        const current = get().threads[id];
        const base =
          !replace && current && current.status === 'ready'
            ? mergeTail(current, page.data, page.cursor.next, MESSAGES_PAGE)
            : threadFromPage(page.data, page.cursor.next, MESSAGES_PAGE, current);
        const delivered = new Set(base.messages.map((message) => message.id));
        const sending = base.pending.filter((item) => item.id.startsWith(LOCAL_PREFIX));
        const queued = inbox.filter(isUserInbox).filter((item) => !delivered.has(item.id));
        set({
          threads: { ...get().threads, [id]: { ...base, pending: [...queued, ...sending] } },
          permissions: { ...get().permissions, [id]: permissions },
          forms: { ...get().forms, [id]: forms },
        });
      } catch (error) {
        const current = get().threads[id];
        // Un fil déjà affiché reste à l'écran : l'échec d'une resynchronisation n'efface rien.
        if (current && current.status === 'ready') {
          console.warn(`[fil] resynchronisation de ${id} impossible :`, errorMessage(error));
          return;
        }
        set({
          threads: {
            ...get().threads,
            [id]: { ...emptyThread('error'), error: errorMessage(error), pending: current?.pending ?? [] },
          },
        });
      }
    },

    loadOlder: async (id) => {
      const thread = get().threads[id];
      if (!thread || !thread.olderCursor || thread.loadingOlder) return;
      patchThread(id, (current) => ({ ...current, loadingOlder: true }));
      try {
        const page = await api.sessions.messages(id, { limit: MESSAGES_PAGE, cursor: thread.olderCursor });
        patchThread(id, (current) => prependOlder(current, page.data, page.cursor.next, MESSAGES_PAGE));
      } catch (error) {
        patchThread(id, (current) => ({ ...current, loadingOlder: false }));
        throw error;
      }
    },

    send: async (id, text, delivery, attachments) => {
      // Écho immédiat : le message apparaît « en cours d'envoi » avant la réponse du serveur.
      sendCounter += 1;
      const localID = `${LOCAL_PREFIX}send:${sendCounter}`;
      const files = attachments?.files?.map((file) => ({ name: file.name, source: file.source, mention: file.mention }));
      const local: InboxUserItem = {
        id: localID,
        sessionID: id,
        time: { created: Date.now() },
        type: 'user',
        payload: files?.length ? { text, files } : { text },
        delivery: delivery ?? 'steer',
      };
      patchThread(id, (thread) => ({ ...thread, pending: [...thread.pending, local] }));
      try {
        const item = await api.sessions.prompt(id, { text, delivery, ...attachments });
        patchThread(id, (thread) => {
          const rest = thread.pending.filter((pending) => pending.id !== localID);
          // L'événement « mis en file » (voire « remis ») a pu arriver avant cette réponse.
          const known =
            rest.some((pending) => pending.id === item.id) || thread.messages.some((message) => message.id === item.id);
          return { ...thread, pending: known ? rest : [...rest, item] };
        });
      } catch (error) {
        patchThread(id, (thread) => ({ ...thread, pending: thread.pending.filter((pending) => pending.id !== localID) }));
        throw error;
      }
    },

    sendToNew: async (directory, text, options = {}) => {
      const info = await get().create(directory, options);
      // Session neuve : inutile d'interroger le serveur, son fil est vide.
      set({ threads: { ...get().threads, [info.id]: emptyThread('ready') } });
      get().select(info.id);
      await get().send(info.id, text, undefined, options.attachments);
      return info;
    },

    runCommand: (id, name, text) => api.sessions.command(id, { name, text }),
    runShell: (id, command) => api.sessions.shell(id, command),

    compact: async (id) => {
      await api.sessions.compact(id);
    },

    interrupt: async (id) => {
      await api.sessions.interrupt(id);
    },

    cancelPending: async (id, inboxID) => {
      await api.sessions.cancelInbox(id, inboxID);
      patchThread(id, (thread) => ({ ...thread, pending: thread.pending.filter((pending) => pending.id !== inboxID) }));
    },

    switchModel: async (id, model, signal) => {
      await api.sessions.switchModel(id, model, signal);
      const session = get().sessions[id];
      if (session) upsert({ ...session, model });
    },

    switchAgent: async (id, agent) => {
      await api.sessions.switchAgent(id, agent);
      const session = get().sessions[id];
      if (session) upsert({ ...session, agent });
    },

    replyPermission: async (id, requestID, decision, message) => {
      await api.sessions.replyPermission(id, requestID, decision, message);
      const list = get().permissions[id];
      if (list) set({ permissions: { ...get().permissions, [id]: list.filter((item) => item.id !== requestID) } });
    },

    replyForm: async (id, formID, answer) => {
      await api.sessions.replyForm(id, formID, answer);
      const list = get().forms[id];
      if (list) set({ forms: { ...get().forms, [id]: list.filter((item) => item.id !== formID) } });
    },

    cancelForm: async (id, formID, message) => {
      await api.sessions.cancelForm(id, formID, message);
      const list = get().forms[id];
      if (list) set({ forms: { ...get().forms, [id]: list.filter((item) => item.id !== formID) } });
    },

    handleEvent: (event) => {
      queue.push(event);
      // setTimeout plutôt que requestAnimationFrame : ce dernier s'arrête quand la fenêtre
      // est réduite, et la file d'événements grossirait sans fin.
      flushTimer ??= setTimeout(flush, EVENT_BATCH_MS);
    },
  };
});

/** Dernière session ouverte, mémorisée entre deux lancements. */
export function rememberedSessionID(): SessionID | null {
  return loadPreference('session.active', null, isStringOrNull);
}

/* ── Sélecteurs ───────────────────────────────────────────────────────────────────────── */

export function useActiveSession(): SessionInfo | undefined {
  return useSessionStore((state) => (state.activeID ? state.sessions[state.activeID] : undefined));
}

export function useSession(id: SessionID | null | undefined): SessionInfo | undefined {
  return useSessionStore((state) => (id ? state.sessions[id] : undefined));
}

export function useThread(id: SessionID | null | undefined): Thread | undefined {
  return useSessionStore((state) => (id ? state.threads[id] : undefined));
}

export function useIsBusy(id: SessionID | null | undefined): boolean {
  return useSessionStore((state) => (id ? state.busy[id] === true : false));
}

/** Activité d'une session ; « au repos » par défaut. */
export function useActivity(id: SessionID | null | undefined): Activity {
  return useSessionStore((state) => (id ? (state.activity[id] ?? IDLE) : IDLE));
}

/** Vrai si la session attend une réponse de l'utilisateur (permission ou question). */
export function useNeedsAttention(id: SessionID | null | undefined): boolean {
  return useSessionStore((state) =>
    id ? (state.permissions[id]?.length ?? 0) > 0 || (state.forms[id]?.length ?? 0) > 0 : false,
  );
}

/**
 * Dossier de travail effectif : celui de la session ouverte, sinon le dossier de projet
 * courant. C'est lui que l'atelier (diff, fichiers, terminal) doit utiliser.
 */
export function useWorkDirectory(): string | null {
  const sessionDirectory = useSessionStore((state) =>
    state.activeID ? (state.sessions[state.activeID]?.location.directory ?? null) : null,
  );
  const directory = useAppStore((state) => state.directory);
  return sessionDirectory ?? directory;
}
