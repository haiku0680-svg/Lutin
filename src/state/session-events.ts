/**
 * Application des événements du serveur à l'état des sessions. Logique pure, séparée du
 * store pour rester testable sans navigateur : les E/S à faire ensuite (relire un fil,
 * une session, le catalogue…) sont décrites par des « effets » que le store exécute.
 */
import type {
  FormInfo,
  PermissionRequest,
  ServerEvent,
  SessionID,
  SessionInfo,
} from '@/api/types';
import {
  applyThreadEvent,
  needsTailRefresh,
  nextActivity,
  type Activity,
  type Thread,
} from '@/state/session-reducer';

/** La part de l'état des sessions que les événements peuvent modifier. */
export interface SessionSlices {
  /** Toutes les sessions connues, sous-sessions comprises. */
  sessions: Record<SessionID, SessionInfo>;
  /** Sessions racines non archivées, de la plus récemment active à la plus ancienne. */
  order: SessionID[];
  activeID: SessionID | null;
  threads: Record<SessionID, Thread>;
  /** Sessions dont l'agent tourne en ce moment. */
  busy: Record<SessionID, true>;
  activity: Record<SessionID, Activity>;
  permissions: Record<SessionID, PermissionRequest[]>;
  forms: Record<SessionID, FormInfo[]>;
  /** Sessions terminées pendant qu'on regardait ailleurs. */
  unread: Record<SessionID, true>;
}

export type SessionEffect =
  | { kind: 'tail'; id: SessionID }
  | { kind: 'session'; id: SessionID }
  | { kind: 'catalog' }
  | { kind: 'projects' }
  | { kind: 'update-available'; version: string };

export function emptySlices(): SessionSlices {
  return { sessions: {}, order: [], activeID: null, threads: {}, busy: {}, activity: {}, permissions: {}, forms: {}, unread: {} };
}

/** Ordre d'affichage : sessions racines non archivées, dernière activité d'abord. */
export function sortOrder(sessions: Record<SessionID, SessionInfo>): SessionID[] {
  return Object.values(sessions)
    .filter((session) => !session.parentID && !session.time.archived)
    .sort((a, b) => b.time.updated - a.time.updated)
    .map((session) => session.id);
}

/** Copie de `record` sans `key` ; le même objet si la clé n'y était pas. */
export function without<T>(record: Record<string, T>, key: string): Record<string, T> {
  if (!(key in record)) return record;
  const next = { ...record };
  delete next[key];
  return next;
}

/** Session concernée par un événement, s'il y en a une. */
export function eventSessionID(event: ServerEvent): SessionID | undefined {
  if (event.type === 'form.created') return event.data.form.sessionID;
  const data = event.data as { sessionID?: unknown } | undefined;
  return data && typeof data.sessionID === 'string' ? data.sessionID : undefined;
}

/**
 * Oublie tout ce qui concerne une session (supprimée ou archivée). Renvoie le même objet
 * `state` s'il n'y avait rien à oublier.
 */
export function dropSession(state: SessionSlices, id: SessionID): SessionSlices {
  const sessions = without(state.sessions, id);
  const next: SessionSlices = {
    sessions,
    order: sessions === state.sessions ? state.order : sortOrder(sessions),
    activeID: state.activeID === id ? null : state.activeID,
    threads: without(state.threads, id),
    busy: without(state.busy, id),
    activity: without(state.activity, id),
    permissions: without(state.permissions, id),
    forms: without(state.forms, id),
    unread: without(state.unread, id),
  };
  // Cas courant : l'app retire elle-même la session, puis le serveur confirme sa disparition.
  // Rendre l'état tel quel évite alors de notifier tous les abonnés du store pour rien.
  const slices = Object.keys(next) as (keyof SessionSlices)[];
  return slices.every((slice) => next[slice] === state[slice]) ? state : next;
}

/**
 * Applique un lot d'événements à l'état. Renvoie le même objet `state` si rien ne change,
 * et la liste des effets (non dédoublonnée) à exécuter ensuite.
 */
export function applyEvents<S extends SessionSlices>(
  initial: S,
  events: readonly ServerEvent[],
  now: number,
): { state: S; effects: SessionEffect[] } {
  let state: S = initial;
  const effects: SessionEffect[] = [];
  let reorder = false;
  // Sessions supprimées ou archivées par ce lot.
  const dropped = new Set<SessionID>();

  const patchSession = (id: SessionID, patch: (session: SessionInfo) => SessionInfo): void => {
    const current = state.sessions[id];
    if (!current) return;
    state = { ...state, sessions: { ...state.sessions, [id]: patch(current) } };
  };

  for (const event of events) {
    const id = eventSessionID(event);

    // Une session supprimée ou archivée dans ce lot ne doit pas renaître de ses derniers
    // événements : ceux émis hors de son journal ordonné (deltas, permissions, formulaires)
    // peuvent arriver après l'annonce de sa disparition. Seul un désarchivage la ramène.
    if (id && dropped.has(id)) {
      if (event.type !== 'session.unarchived') continue;
      dropped.delete(id);
    }

    switch (event.type) {
      case 'session.created':
      case 'session.unarchived':
      case 'session.moved':
      case 'session.forked':
        effects.push({ kind: 'session', id: event.data.sessionID });
        break;
      case 'session.renamed':
        patchSession(event.data.sessionID, (session) => ({ ...session, title: event.data.title }));
        break;
      case 'session.deleted':
      case 'session.archived': {
        const next = dropSession(state, event.data.sessionID);
        if (next !== state) state = { ...state, ...next };
        dropped.add(event.data.sessionID);
        break;
      }
      case 'session.usage.updated':
        patchSession(event.data.sessionID, (session) => ({ ...session, cost: event.data.cost, tokens: event.data.tokens }));
        break;
      case 'session.agent.selected':
        patchSession(event.data.sessionID, (session) => ({ ...session, agent: event.data.agent }));
        break;
      case 'session.model.selected':
        patchSession(event.data.sessionID, (session) => ({ ...session, model: event.data.model }));
        break;
      case 'session.execution.started':
        state = { ...state, busy: { ...state.busy, [event.data.sessionID]: true } };
        // Une session qui démarre remonte en tête de liste sans attendre le serveur.
        patchSession(event.data.sessionID, (session) => ({ ...session, time: { ...session.time, updated: now, busy: now } }));
        reorder = true;
        break;
      case 'session.execution.succeeded':
      case 'session.execution.failed':
      case 'session.execution.interrupted': {
        const sessionID = event.data.sessionID;
        // Rien à retirer si la session n'était pas marquée occupée : l'état reste alors le même
        // objet, ce qui évite là aussi de notifier les abonnés du store pour rien.
        const busy = without(state.busy, sessionID);
        if (busy !== state.busy) state = { ...state, busy };
        const session = state.sessions[sessionID];
        // Seules les conversations de premier niveau se signalent : un sous-agent qui
        // termine n'appelle pas l'attention de l'utilisateur. Une session déjà signalée le
        // reste sans recopie, toujours pour rendre le même état quand rien ne change.
        if (sessionID !== state.activeID && session && !session.parentID && !state.unread[sessionID]) {
          state = { ...state, unread: { ...state.unread, [sessionID]: true } };
        }
        effects.push({ kind: 'session', id: sessionID });
        break;
      }
      case 'permission.asked': {
        const request = event.data;
        const list = state.permissions[request.sessionID] ?? [];
        if (!list.some((item) => item.id === request.id)) {
          state = { ...state, permissions: { ...state.permissions, [request.sessionID]: [...list, request] } };
        }
        break;
      }
      case 'permission.replied': {
        const list = state.permissions[event.data.sessionID];
        if (list?.some((item) => item.id === event.data.requestID)) {
          const next = list.filter((item) => item.id !== event.data.requestID);
          state = { ...state, permissions: { ...state.permissions, [event.data.sessionID]: next } };
        }
        break;
      }
      case 'form.created': {
        const form = event.data.form;
        const list = state.forms[form.sessionID] ?? [];
        if (!list.some((item) => item.id === form.id)) {
          state = { ...state, forms: { ...state.forms, [form.sessionID]: [...list, form] } };
        }
        break;
      }
      case 'form.replied':
      case 'form.cancelled': {
        const list = state.forms[event.data.sessionID];
        if (list?.some((item) => item.id === event.data.id)) {
          const next = list.filter((item) => item.id !== event.data.id);
          state = { ...state, forms: { ...state.forms, [event.data.sessionID]: next } };
        }
        break;
      }
      case 'model.updated':
      case 'provider.updated':
      case 'agent.updated':
      case 'command.updated':
      case 'config.updated':
        effects.push({ kind: 'catalog' });
        break;
      case 'project.updated':
        effects.push({ kind: 'projects' });
        break;
      case 'installation.update-available':
        effects.push({ kind: 'update-available', version: event.data.version });
        break;
      default:
        break;
    }

    // Ni fil ni activité sans session, ni pour celle que cet événement vient de faire disparaître.
    if (!id || dropped.has(id)) continue;

    const thread = state.threads[id];
    if (thread) {
      const next = applyThreadEvent(thread, event, now);
      if (next !== thread) state = { ...state, threads: { ...state.threads, [id]: next } };
      if (needsTailRefresh(event)) effects.push({ kind: 'tail', id });
    }

    const threadNow = state.threads[id];
    const activity = nextActivity(state.activity[id], event, now, (messageID, toolID) => {
      const message = threadNow?.messages.find((item) => item.id === messageID);
      if (message?.type !== 'assistant') return undefined;
      const part = message.content.find((item) => item.type === 'tool' && item.id === toolID);
      return part?.type === 'tool' ? part.name : undefined;
    });
    if (activity && activity !== state.activity[id]) {
      state = { ...state, activity: { ...state.activity, [id]: activity } };
    }
  }

  if (reorder) state = { ...state, order: sortOrder(state.sessions) };
  return { state, effects };
}
