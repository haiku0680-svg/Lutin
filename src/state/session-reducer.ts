/**
 * Logique pure du fil de conversation : comment une page de messages ou un événement du
 * serveur transforme l'état d'un fil. Aucune E/S ici, pour que tout soit testable.
 *
 * Deux sources alimentent un fil :
 *   - l'API REST (`messages`), qui fait foi mais n'est interrogée qu'aux moments clés ;
 *   - le flux d'événements, qui donne le direct (texte lettre à lettre, outils en cours).
 * Le flux est volatil et peut être rejoint en plein milieu d'une réponse : chaque
 * transformation tolère donc un état incomplet, et la prochaine relecture REST corrige.
 */
import type {
  AssistantMessage,
  AssistantPart,
  InboxUserItem,
  MessageID,
  ModelRef,
  ServerEvent,
  SessionMessage,
  ToolInput,
  ToolPart,
} from '@/api/types';

export interface Thread {
  status: 'loading' | 'ready' | 'error';
  error?: string;
  /** Messages dans l'ordre chronologique. */
  messages: SessionMessage[];
  /** Curseur vers les messages plus anciens ; `null` quand tout l'historique est chargé. */
  olderCursor: string | null;
  loadingOlder: boolean;
  /** Messages envoyés mais pas encore remis à l'agent (en file ou en cours d'envoi). */
  pending: InboxUserItem[];
  /**
   * Routage des deltas de texte : `${messageID}:${genre}:${ordinal}` → index de la partie.
   * Le serveur numérote les blocs de texte et de réflexion par « ordinal » sans en garantir
   * la correspondance avec l'index dans `content` ; on la mémorise donc à l'ouverture du bloc.
   */
  partIndex: Record<string, number>;
}

/** Préfixe des messages fabriqués localement en attendant leur version serveur. */
export const LOCAL_PREFIX = 'local:';
const LOCAL_COMPACTION_ID = `${LOCAL_PREFIX}compaction`;

export function emptyThread(status: Thread['status'] = 'loading'): Thread {
  return { status, messages: [], olderCursor: null, loadingOlder: false, pending: [], partIndex: {} };
}

/* ── Pages REST ───────────────────────────────────────────────────────────────────────── */

/** Curseur de la suite, ou `null` si la page courte indique la fin de l'historique. */
function nextCursor(pageLength: number, limit: number, cursor: string | null | undefined): string | null {
  return pageLength >= limit ? (cursor ?? null) : null;
}

/** Construit un fil à partir de la première page (renvoyée du plus récent au plus ancien). */
export function threadFromPage(
  pageDesc: SessionMessage[],
  cursor: string | null | undefined,
  limit: number,
  previous?: Thread,
): Thread {
  return {
    status: 'ready',
    messages: [...pageDesc].reverse(),
    olderCursor: nextCursor(pageDesc.length, limit, cursor),
    loadingOlder: false,
    pending: previous?.pending ?? [],
    partIndex: {},
  };
}

/** Ajoute une page de messages plus anciens au début du fil. */
export function prependOlder(thread: Thread, pageDesc: SessionMessage[], cursor: string | null | undefined, limit: number): Thread {
  const known = new Set(thread.messages.map((message) => message.id));
  const older = [...pageDesc].reverse().filter((message) => !known.has(message.id));
  return {
    ...thread,
    messages: [...older, ...thread.messages],
    olderCursor: nextCursor(pageDesc.length, limit, cursor),
    loadingOlder: false,
  };
}

function contentWeight(message: AssistantMessage): number {
  let weight = 0;
  for (const part of message.content) {
    if (part.type === 'tool') weight += part.state.status === 'streaming' ? 1 : part.state.status === 'running' ? 2 : 3;
    else weight += 1 + part.text.length;
  }
  return weight;
}

/**
 * Entre la version locale (nourrie par le direct) et la version relue d'un même message,
 * garde la plus avancée : une relecture partie avant les derniers deltas ne doit pas
 * faire reculer le texte à l'écran.
 */
function pickNewer(local: SessionMessage, fetched: SessionMessage): SessionMessage {
  if (local.type !== 'assistant' || fetched.type !== 'assistant') return fetched;
  const finished = fetched.time.completed !== undefined || fetched.finish !== undefined || fetched.error !== undefined;
  if (finished) return fetched;
  return contentWeight(local) > contentWeight(fetched) ? local : fetched;
}

/**
 * Fusionne la page la plus récente (relue après un événement clé) dans le fil.
 * Les messages plus anciens déjà chargés sont conservés ; les messages locaux plus
 * récents que la page (créés par le direct pendant la relecture) aussi.
 */
export function mergeTail(thread: Thread, pageDesc: SessionMessage[], cursor: string | null | undefined, limit: number): Thread {
  const fetched = [...pageDesc].reverse();
  const local = thread.messages.filter((message) => !message.id.startsWith(LOCAL_PREFIX));
  if (fetched.length === 0) {
    return { ...thread, status: 'ready', error: undefined, messages: local };
  }

  const localByID = new Map(local.map((message) => [message.id, message]));
  const fetchedIDs = new Set(fetched.map((message) => message.id));
  const merged = fetched.map((message) => {
    const existing = localByID.get(message.id);
    return existing ? pickNewer(existing, message) : message;
  });

  let lastShared = -1;
  local.forEach((message, index) => {
    if (fetchedIDs.has(message.id)) lastShared = index;
  });
  const newerLocal = lastShared === -1 ? [] : local.slice(lastShared + 1).filter((message) => !fetchedIDs.has(message.id));

  const firstID = fetched[0]?.id;
  const firstShared = local.findIndex((message) => message.id === firstID);
  if (firstShared === -1) {
    // Pas de raccord avec ce qui était chargé (fil vide, ou plus d'une page de retard) :
    // la page relue devient le fil, et son curseur redonne accès à l'historique.
    const messages = [...merged, ...newerLocal];
    return {
      ...thread,
      status: 'ready',
      error: undefined,
      messages,
      pending: withoutDelivered(thread.pending, messages),
      olderCursor: nextCursor(pageDesc.length, limit, cursor),
      partIndex: withoutStaleParts(thread, messages),
    };
  }
  const messages = [...local.slice(0, firstShared), ...merged, ...newerLocal];
  return {
    ...thread,
    status: 'ready',
    error: undefined,
    messages,
    pending: withoutDelivered(thread.pending, messages),
    partIndex: withoutStaleParts(thread, messages),
  };
}

/**
 * Retire de la file les messages déjà présents dans le fil : si l'événement « remis » a
 * été manqué (coupure du flux), la relecture REST fait foi.
 */
function withoutDelivered(pending: InboxUserItem[], messages: SessionMessage[]): InboxUserItem[] {
  if (pending.length === 0) return pending;
  const delivered = new Set(messages.map((message) => message.id));
  return pending.some((item) => delivered.has(item.id)) ? pending.filter((item) => !delivered.has(item.id)) : pending;
}

/**
 * Routage des deltas après une relecture : il ne vaut encore que pour les messages dont la
 * version gardée a la disposition de celle où les index ont été relevés — la version locale
 * elle-même, ou une version relue aux mêmes blocs (à avancement égal, c'est elle qui
 * l'emporte : l'oublier alors dédoublerait tout bloc clos après l'ouverture du suivant).
 * Ailleurs, un index peut désigner un autre bloc du même genre, que le delta suivant
 * compléterait à tort ; sans entrée, `locateTextPart` retombe sur le dernier bloc du message.
 */
function withoutStaleParts(thread: Thread, messages: SessionMessage[]): Record<string, number> {
  const entries = Object.entries(thread.partIndex);
  if (entries.length === 0) return thread.partIndex;
  const before = new Map(thread.messages.map((message) => [message.id, message]));
  const aligned = new Set(messages.filter((message) => sameLayout(before.get(message.id), message)).map((message) => message.id));
  const kept = entries.filter(([key]) => aligned.has(partKeyMessage(key)));
  return kept.length === entries.length ? thread.partIndex : Object.fromEntries(kept);
}

/** Vrai si les deux versions d'un message ont les mêmes genres de blocs, dans le même ordre. */
function sameLayout(local: SessionMessage | undefined, merged: SessionMessage): boolean {
  if (local?.type !== 'assistant' || merged.type !== 'assistant') return false;
  const blocks = merged.content;
  return local.content.length === blocks.length && local.content.every((part, index) => part.type === blocks[index]?.type);
}

/* ── Événements du direct ─────────────────────────────────────────────────────────────── */

const UNKNOWN_MODEL: ModelRef = { id: '', providerID: '' };

function findAssistant(messages: SessionMessage[], id: MessageID): number {
  // Le message visé est presque toujours le dernier : on cherche depuis la fin.
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message?.id === id) return message.type === 'assistant' ? index : -1;
  }
  return -1;
}

/**
 * Applique `update` au message assistant `id`, en le créant s'il manque (événement reçu
 * sans avoir vu `session.step.started`, par exemple après une reconnexion).
 */
function withAssistant(
  thread: Thread,
  id: MessageID,
  created: number,
  update: (message: AssistantMessage) => AssistantMessage,
  seed?: { agent: string; model: ModelRef },
): Thread {
  const messages = [...thread.messages];
  const index = findAssistant(messages, id);
  const current: AssistantMessage =
    index === -1
      ? { id, type: 'assistant', time: { created }, agent: seed?.agent ?? '', model: seed?.model ?? UNKNOWN_MODEL, content: [] }
      : (messages[index] as AssistantMessage);
  const next = update(current);
  if (index === -1) messages.push(next);
  else if (next === current) return thread;
  else messages[index] = next;
  return { ...thread, messages };
}

type TextKind = 'text' | 'reasoning';

const partKey = (id: MessageID, kind: TextKind, ordinal: number): string => `${id}:${kind}:${ordinal}`;

/** Message d'une clé de `partIndex` : ni le genre ni l'ordinal ne contiennent de « : ». */
const partKeyMessage = (key: string): MessageID => key.split(':').slice(0, -2).join(':');

/**
 * Retrouve la partie de texte visée par un delta. Si son ouverture n'a pas été vue, on
 * adopte la dernière partie du message quand elle est du bon genre (cas d'un flux rejoint
 * en cours de phrase), sinon on en ouvre une nouvelle.
 */
function locateTextPart(thread: Thread, message: AssistantMessage, kind: TextKind, ordinal: number): number {
  const known = thread.partIndex[partKey(message.id, kind, ordinal)];
  if (known !== undefined && message.content[known]?.type === kind) return known;
  const last = message.content.length - 1;
  if (last >= 0 && message.content[last]?.type === kind) return last;
  return -1;
}

function writeText(
  thread: Thread,
  id: MessageID,
  kind: TextKind,
  ordinal: number,
  created: number,
  write: (previous: string) => string,
  options: { open?: boolean; close?: boolean } = {},
): Thread {
  let resolved = -1;
  const next = withAssistant(thread, id, created, (message) => {
    const content = [...message.content];
    // Une ouverture explicite crée toujours une nouvelle partie.
    let index = options.open ? -1 : locateTextPart(thread, message, kind, ordinal);
    if (index === -1) {
      content.push(kind === 'text' ? { type: 'text', text: '' } : { type: 'reasoning', text: '', time: { created } });
      index = content.length - 1;
    }
    const part = content[index] as Extract<AssistantPart, { type: TextKind }>;
    const text = write(part.text);
    if (part.type === 'reasoning') {
      const time = part.time ?? { created };
      content[index] = { ...part, text, time: options.close ? { ...time, completed: created } : time };
    } else {
      content[index] = { ...part, text };
    }
    resolved = index;
    return { ...message, content };
  });
  const key = partKey(id, kind, ordinal);
  if (resolved === -1 || next.partIndex[key] === resolved) return next;
  return { ...next, partIndex: { ...next.partIndex, [key]: resolved } };
}

function withTool(
  thread: Thread,
  id: MessageID,
  toolID: string,
  created: number,
  update: (part: ToolPart | undefined) => ToolPart,
): Thread {
  return withAssistant(thread, id, created, (message) => {
    const content = [...message.content];
    const index = content.findIndex((part) => part.type === 'tool' && part.id === toolID);
    if (index === -1) content.push(update(undefined));
    else {
      const current = content[index] as ToolPart;
      const next = update(current);
      // Événement ignoré (en retard ou en double) : on rend le message tel quel, pour que
      // le fil reste le même objet et que le store ne publie pas un état identique.
      if (next === current) return message;
      content[index] = next;
    }
    return { ...message, content };
  });
}

function toolInput(part: ToolPart | undefined): ToolInput {
  if (!part || part.state.status === 'streaming') return {};
  return part.state.input;
}

/** Nom affiché quand l'appel est vu sans son ouverture : la relecture REST le corrigera. */
const UNKNOWN_TOOL = 'outil';

/**
 * Applique un événement au fil de sa session. Renvoie le même objet si rien ne change.
 * `now` sert d'horodatage de repli quand l'événement n'en porte pas.
 */
export function applyThreadEvent(thread: Thread, event: ServerEvent, now: number): Thread {
  const at = event.created ?? now;
  switch (event.type) {
    case 'session.step.started': {
      const { assistantMessageID, agent, model, started } = event.data;
      return withAssistant(thread, assistantMessageID, started ?? at, (message) => message, { agent, model });
    }
    case 'session.step.first-token':
      return withAssistant(thread, event.data.assistantMessageID, at, (message) =>
        message.time.firstToken === undefined ? { ...message, time: { ...message.time, firstToken: at } } : message,
      );
    case 'session.step.ended': {
      const { assistantMessageID, finish, cost, tokens } = event.data;
      return withAssistant(thread, assistantMessageID, at, (message) => ({
        ...message,
        finish,
        cost,
        tokens,
        retry: undefined,
        time: { ...message.time, completed: at },
      }));
    }
    case 'session.step.failed': {
      const { assistantMessageID, error, cost, tokens } = event.data;
      return withAssistant(thread, assistantMessageID, at, (message) => ({
        ...message,
        error,
        finish: 'error',
        cost: cost ?? message.cost,
        tokens: tokens ?? message.tokens,
        time: { ...message.time, completed: at },
      }));
    }
    case 'session.retry.scheduled': {
      const { assistantMessageID, attempt, at: retryAt, error } = event.data;
      return withAssistant(thread, assistantMessageID, at, (message) => ({ ...message, retry: { attempt, at: retryAt, error } }));
    }

    case 'session.text.started':
      return writeText(thread, event.data.assistantMessageID, 'text', event.data.ordinal, at, (text) => text, { open: true });
    case 'session.text.delta': {
      const { assistantMessageID, ordinal, delta } = event.data;
      return writeText(thread, assistantMessageID, 'text', ordinal, at, (text) => text + delta);
    }
    case 'session.text.ended': {
      const { assistantMessageID, ordinal, text } = event.data;
      return writeText(thread, assistantMessageID, 'text', ordinal, at, () => text, { close: true });
    }
    case 'session.reasoning.started':
      return writeText(thread, event.data.assistantMessageID, 'reasoning', event.data.ordinal, at, (text) => text, { open: true });
    case 'session.reasoning.delta': {
      const { assistantMessageID, ordinal, delta } = event.data;
      return writeText(thread, assistantMessageID, 'reasoning', ordinal, at, (text) => text + delta);
    }
    case 'session.reasoning.ended': {
      const { assistantMessageID, ordinal, text } = event.data;
      return writeText(thread, assistantMessageID, 'reasoning', ordinal, at, () => text, { close: true });
    }

    case 'session.tool.input.started': {
      const { assistantMessageID, id, name } = event.data;
      return withTool(thread, assistantMessageID, id, at, (part) =>
        part ? { ...part, name } : { type: 'tool', id, name, state: { status: 'streaming', input: '' }, time: { created: at } },
      );
    }
    case 'session.tool.input.delta': {
      const { assistantMessageID, id, delta } = event.data;
      return withTool(thread, assistantMessageID, id, at, (part) => {
        if (!part) return { type: 'tool', id, name: UNKNOWN_TOOL, state: { status: 'streaming', input: delta }, time: { created: at } };
        if (part.state.status !== 'streaming') return part;
        return { ...part, state: { status: 'streaming', input: part.state.input + delta } };
      });
    }
    case 'session.tool.input.ended': {
      const { assistantMessageID, id, text } = event.data;
      return withTool(thread, assistantMessageID, id, at, (part) => {
        if (!part) return { type: 'tool', id, name: UNKNOWN_TOOL, state: { status: 'streaming', input: text }, time: { created: at } };
        if (part.state.status !== 'streaming') return part;
        return { ...part, state: { status: 'streaming', input: text } };
      });
    }
    case 'session.tool.called': {
      const { assistantMessageID, id, input, executed } = event.data;
      return withTool(thread, assistantMessageID, id, at, (part) => ({
        type: 'tool',
        id,
        name: part?.name ?? UNKNOWN_TOOL,
        executed,
        state: { status: 'running', input, metadata: {} },
        time: { created: part?.time.created ?? at, ran: at },
      }));
    }
    case 'session.tool.progress': {
      const { assistantMessageID, id, metadata } = event.data;
      return withTool(thread, assistantMessageID, id, at, (part) => {
        if (!part) {
          return { type: 'tool', id, name: UNKNOWN_TOOL, state: { status: 'running', input: {}, metadata }, time: { created: at, ran: at } };
        }
        if (part.state.status !== 'running') return part;
        return { ...part, state: { ...part.state, metadata } };
      });
    }
    case 'session.tool.success': {
      const { assistantMessageID, id, content, metadata, executed } = event.data;
      return withTool(thread, assistantMessageID, id, at, (part) => ({
        type: 'tool',
        id,
        name: part?.name ?? UNKNOWN_TOOL,
        executed,
        state: { status: 'completed', input: toolInput(part), content, metadata },
        time: { created: part?.time.created ?? at, ran: part?.time.ran, completed: at },
      }));
    }
    case 'session.tool.failed': {
      const { assistantMessageID, id, error, content, metadata, executed } = event.data;
      return withTool(thread, assistantMessageID, id, at, (part) => ({
        type: 'tool',
        id,
        name: part?.name ?? UNKNOWN_TOOL,
        executed,
        state: { status: 'error', input: toolInput(part), error, content, metadata },
        time: { created: part?.time.created ?? at, ran: part?.time.ran, completed: at },
      }));
    }

    case 'session.compaction.started': {
      if (thread.messages.some((message) => message.id === LOCAL_COMPACTION_ID)) return thread;
      return {
        ...thread,
        messages: [
          ...thread.messages,
          { id: LOCAL_COMPACTION_ID, type: 'compaction', time: { created: at }, status: 'running', reason: event.data.reason, summary: '' },
        ],
      };
    }
    case 'session.compaction.delta': {
      const index = thread.messages.findIndex((message) => message.id === LOCAL_COMPACTION_ID);
      const current = thread.messages[index];
      if (!current || current.type !== 'compaction') return thread;
      const messages = [...thread.messages];
      messages[index] = { ...current, summary: (current.summary ?? '') + event.data.text };
      return { ...thread, messages };
    }

    case 'session.inbox.enqueued': {
      const { sessionID, inboxID, item } = event.data;
      if (item.type !== 'user' || thread.pending.some((pending) => pending.id === inboxID)) return thread;
      const enqueued: InboxUserItem = {
        id: inboxID,
        sessionID,
        time: { created: at },
        type: 'user',
        payload: { text: item.payload?.text ?? '' },
        delivery: item.delivery,
      };
      return { ...thread, pending: [...thread.pending, enqueued] };
    }
    case 'session.inbox.delivered': {
      // Le message remis garde l'identifiant de son entrée en file : on le fait passer
      // tel quel dans le fil, la relecture REST le remplacera par sa version complète.
      const delivered = thread.pending.find((pending) => pending.id === event.data.inboxID);
      if (!delivered) return thread;
      const pending = thread.pending.filter((item) => item !== delivered);
      if (thread.messages.some((message) => message.id === delivered.id)) return { ...thread, pending };
      return {
        ...thread,
        pending,
        messages: [...thread.messages, { id: delivered.id, type: 'user', time: { created: at }, text: delivered.payload.text }],
      };
    }
    case 'session.inbox.cancelled': {
      if (!thread.pending.some((pending) => pending.id === event.data.inboxID)) return thread;
      return { ...thread, pending: thread.pending.filter((pending) => pending.id !== event.data.inboxID) };
    }

    default:
      return thread;
  }
}

/**
 * Événements après lesquels le fil doit être relu par l'API REST : ils créent ou
 * finalisent des messages que le direct ne décrit pas complètement.
 */
export function needsTailRefresh(event: ServerEvent): boolean {
  switch (event.type) {
    case 'session.step.ended':
    case 'session.step.failed':
    case 'session.execution.succeeded':
    case 'session.execution.failed':
    case 'session.execution.interrupted':
    case 'session.inbox.delivered':
    case 'session.shell.started':
    case 'session.shell.ended':
    case 'session.synthetic':
    case 'session.skill.activated':
    case 'session.compaction.ended':
    case 'session.compaction.failed':
    case 'session.agent.selected':
    case 'session.model.selected':
    case 'session.moved':
    case 'session.revert.staged':
    case 'session.revert.cleared':
    case 'session.revert.committed':
      return true;
    default:
      return false;
  }
}

/* ── Activité : ce que fait l'agent, pour le lutin et le scanner ──────────────────────── */

export type Mood = 'idle' | 'thinking' | 'writing' | 'working' | 'waiting' | 'error' | 'done' | 'sleeping';

export interface Activity {
  mood: Mood;
  /** Verbe à la 3ᵉ personne, sans majuscule : « réfléchit », « lit », « exécute ». */
  label: string;
  /** Complément éventuel : chemin, commande, motif de recherche… */
  detail?: string;
  /** Début de cette activité (ms). */
  since: number;
}

export const IDLE: Activity = { mood: 'idle', label: 'au repos', since: 0 };

/** Libellé pendant que le modèle rédige les arguments d'un outil (le détail porte son nom). */
const PREPARING = 'prépare';

function firstLine(text: string, max = 80): string {
  const line = text.trim().split('\n', 1)[0] ?? '';
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

function stringField(input: ToolInput, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const value = input[key];
    if (typeof value === 'string' && value.length > 0) return value;
  }
  return undefined;
}

/**
 * Décrit un appel d'outil en français : un verbe et sa cible. Sert au lutin (« lit
 * src/app.ts ») comme aux cartes d'outils du fil. Les noms sont ceux d'OpenCode v2.
 */
export function describeTool(name: string, input: ToolInput | string | undefined): { verb: string; target?: string } {
  const fields: ToolInput = input && typeof input === 'object' ? input : {};
  switch (name) {
    case 'shell':
      return { verb: 'exécute', target: firstLine(stringField(fields, 'command') ?? '') || undefined };
    case 'read':
      return { verb: 'lit', target: stringField(fields, 'path') };
    case 'edit':
      return { verb: 'modifie', target: stringField(fields, 'path') };
    case 'write':
      return { verb: 'écrit', target: stringField(fields, 'path') };
    case 'patch':
      return { verb: 'applique un correctif' };
    case 'grep':
      return { verb: 'cherche', target: stringField(fields, 'pattern') };
    case 'glob':
      return { verb: 'liste', target: stringField(fields, 'pattern') };
    case 'webfetch':
      return { verb: 'consulte', target: stringField(fields, 'url') };
    case 'websearch':
      return { verb: 'cherche sur le web', target: stringField(fields, 'query') };
    case 'execute':
      return { verb: 'exécute du code' };
    case 'skill':
      return { verb: 'charge la compétence', target: stringField(fields, 'id') };
    case 'subagent':
      return { verb: 'délègue', target: stringField(fields, 'description', 'agent') };
    case 'question':
      return { verb: 'pose une question' };
    default:
      return { verb: 'utilise', target: name };
  }
}

function activity(previous: Activity | undefined, mood: Mood, label: string, detail: string | undefined, now: number): Activity {
  // Tant que rien ne change, on garde le même objet : `since` reste le vrai début.
  if (previous && previous.mood === mood && previous.label === label && previous.detail === detail) return previous;
  return { mood, label, detail, since: now };
}

/**
 * Activité d'une session après un événement, ou `undefined` si l'événement ne la change
 * pas. `toolName` permet de nommer l'outil d'un `session.tool.called`, qui ne le porte pas.
 */
export function nextActivity(
  previous: Activity | undefined,
  event: ServerEvent,
  now: number,
  toolName?: (messageID: MessageID, toolID: string) => string | undefined,
): Activity | undefined {
  switch (event.type) {
    case 'session.execution.started':
    case 'session.step.started':
    case 'session.reasoning.started':
    case 'session.reasoning.delta':
    case 'session.tool.success':
    case 'session.tool.failed':
    case 'permission.replied':
    case 'form.replied':
    case 'form.cancelled':
      return activity(previous, 'thinking', 'réfléchit', undefined, now);
    case 'session.text.started':
    case 'session.text.delta':
      return activity(previous, 'writing', 'écrit', undefined, now);
    case 'session.tool.input.started':
      return activity(previous, 'working', PREPARING, event.data.name, now);
    case 'session.tool.called': {
      // Sans fil chargé (session en arrière-plan), le nom vient de l'activité précédente :
      // « prépare <outil> » précède presque toujours l'appel du même outil.
      const prepared = previous?.label === PREPARING ? previous.detail : undefined;
      const name = toolName?.(event.data.assistantMessageID, event.data.id) ?? prepared ?? UNKNOWN_TOOL;
      const { verb, target } = describeTool(name, event.data.input);
      return activity(previous, 'working', verb, target, now);
    }
    case 'session.shell.started':
      return activity(previous, 'working', 'exécute une commande', undefined, now);
    case 'session.compaction.started':
      return activity(previous, 'working', 'compacte le contexte', undefined, now);
    case 'session.retry.scheduled':
      return activity(previous, 'waiting', 'nouvelle tentative', `essai ${event.data.attempt}`, now);
    case 'permission.asked':
      return activity(previous, 'waiting', 'attend votre accord', event.data.action, now);
    case 'form.created':
      return activity(previous, 'waiting', 'attend votre réponse', undefined, now);
    case 'session.execution.succeeded':
      return activity(previous, 'done', 'a terminé', undefined, now);
    case 'session.execution.failed':
      return activity(previous, 'error', 'a rencontré une erreur', firstLine(event.data.error.message), now);
    case 'session.execution.interrupted':
      return activity(previous, 'idle', 'interrompu', undefined, now);
    default:
      return undefined;
  }
}
