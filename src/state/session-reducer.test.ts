/**
 * Tests de `session-reducer.ts` : ce qu'une page de messages ou un événement du serveur
 * fait à un fil de conversation, et l'activité de l'agent qu'on en déduit.
 *
 * Les fils, pages et événements donnés aux fonctions testées sont gelés en profondeur : en
 * mode strict, toute écriture sur un objet gelé lève, si bien qu'une mutation accidentelle
 * d'une entrée fait échouer le test qui la provoque. Tous les horodatages sont fixes.
 */
import { describe, expect, it, vi } from 'vitest';
import type {
  AssistantMessage,
  AssistantPart,
  CompactionMessage,
  Delivery,
  EventOf,
  FormInfo,
  InboxUserItem,
  MessageID,
  ModelRef,
  PermissionRequest,
  ReasoningPart,
  ServerEvent,
  ServerEventType,
  SessionID,
  SessionMessage,
  StructuredError,
  TextPart,
  TokenUsage,
  ToolContent,
  ToolInput,
  ToolPart,
  ToolState,
  UserMessage,
} from '@/api/types';
import {
  applyThreadEvent,
  describeTool,
  emptyThread,
  IDLE,
  LOCAL_PREFIX,
  mergeTail,
  needsTailRefresh,
  nextActivity,
  prependOlder,
  threadFromPage,
  type Activity,
  type Thread,
} from '@/state/session-reducer';

/* ── Données et fabriques ─────────────────────────────────────────────────────────────── */

const SESSION: SessionID = 'ses_test';

/** « Maintenant » fixe passé aux fonctions testées : aucune assertion ne dépend de l'heure réelle. */
const NOW = 1_750_000_000_000;

/** Taille de page des scénarios courants : une page plus courte marque la fin de l'historique. */
const LIMIT = 60;

const MODEL: ModelRef = { id: 'modele-test', providerID: 'fournisseur-test' };
const TOKENS: TokenUsage = { input: 1_200, output: 340, reasoning: 56, cache: { read: 7, write: 8 } };
const FAILURE: StructuredError = { type: 'provider', message: 'Service indisponible', status: 503 };
const OUTPUT: ToolContent = { type: 'text', text: 'contenu du fichier' };

/** Nom provisoire d'un outil dont l'ouverture n'a pas été vue ; la relecture REST le corrige. */
const PLACEHOLDER_TOOL = 'outil';

type AssistantFields = Partial<Omit<AssistantMessage, 'id' | 'type'>>;

function user(id: MessageID, created: number, text = `message ${id}`): UserMessage {
  return { id, type: 'user', time: { created }, text };
}

function assistant(id: MessageID, created: number, fields: AssistantFields = {}): AssistantMessage {
  return { id, type: 'assistant', time: { created }, agent: 'build', model: MODEL, content: [], ...fields };
}

function textPart(text: string): TextPart {
  return { type: 'text', text };
}

function reasoningPart(text: string): ReasoningPart {
  return { type: 'reasoning', text };
}

function toolPart(id: string, state: ToolState, name = 'read'): ToolPart {
  return { type: 'tool', id, name, state, time: { created: 1 } };
}

const STREAMING: ToolState = { status: 'streaming', input: '{"path":' };
const RUNNING: ToolState = { status: 'running', input: { path: 'src/app.ts' }, metadata: {} };
const COMPLETED: ToolState = { status: 'completed', input: { path: 'src/app.ts' }, content: [OUTPUT] };

/** Message envoyé mais pas encore remis à l'agent. */
function queued(id: MessageID, text = `en attente ${id}`, delivery: Delivery = 'steer'): InboxUserItem {
  return { id, sessionID: SESSION, time: { created: 1 }, type: 'user', payload: { text }, delivery };
}

/** Gèle `value` et tout ce qu'il contient, pour qu'une mutation de l'entrée lève. */
function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

/** Fil prêt, gelé en profondeur. */
function threadOf(messages: SessionMessage[] = [], fields: Partial<Thread> = {}): Thread {
  return deepFreeze({ ...emptyThread('ready'), messages, ...fields });
}

/**
 * Page gelée telle que l'API la renvoie, du plus récent au plus ancien. Les messages sont
 * donnés dans l'ordre chronologique, plus lisible dans un scénario.
 */
function pageOf(...chronological: SessionMessage[]): SessionMessage[] {
  return deepFreeze([...chronological].reverse());
}

const ids = (thread: Thread): MessageID[] => thread.messages.map((message) => message.id);

function assistantOf(thread: Thread, id: MessageID): AssistantMessage {
  const message = thread.messages.find((item) => item.id === id);
  if (message?.type !== 'assistant') throw new Error(`message assistant « ${id} » absent du fil`);
  return message;
}

function toolOf(thread: Thread, messageID: MessageID, toolID: string): ToolPart {
  const part = assistantOf(thread, messageID).content.find((item) => item.type === 'tool' && item.id === toolID);
  if (part?.type !== 'tool') throw new Error(`outil « ${toolID} » absent du message « ${messageID} »`);
  return part;
}

function compactionOf(thread: Thread): CompactionMessage {
  const message = thread.messages.find((item) => item.type === 'compaction');
  if (message?.type !== 'compaction') throw new Error('aucune compaction dans le fil');
  return message;
}

const sketch = (part: AssistantPart): string =>
  part.type === 'tool' ? `tool:${part.id}:${part.state.status}` : `${part.type}:${part.text}`;

/** Contenu d'un message assistant en abrégé : `text:Bonjour`, `reasoning:Voyons`, `tool:t1:running`. */
function outline(thread: Thread, id: MessageID): string[] {
  return assistantOf(thread, id).content.map(sketch);
}

/* ── Fabriques d'événements ───────────────────────────────────────────────────────────── */

/** Chaque variante de `ServerEvent` sans son enveloppe : l'union reste discriminée par `type`. */
type EventInit<E = ServerEvent> = E extends unknown ? Omit<E, 'id' | 'created'> : never;

/** Événement typé ; comme sur le réseau, `created` n'apparaît que s'il est fourni. */
function event(init: EventInit, created?: number): ServerEvent {
  return created === undefined ? { id: 'evt_test', ...init } : { id: 'evt_test', created, ...init };
}

/**
 * Événement tel que le réseau peut le livrer : `parseServerEvent` ne valide que `type`, si
 * bien qu'un champ peut manquer ou que le type peut être inconnu du client.
 */
function looseEvent(type: string, data: unknown, created?: number): ServerEvent {
  const loose = created === undefined ? { id: 'evt_test', type, data } : { id: 'evt_test', type, created, data };
  return loose as ServerEvent;
}

const inStep = (assistantMessageID: MessageID): { sessionID: SessionID; assistantMessageID: MessageID } => ({
  sessionID: SESSION,
  assistantMessageID,
});

const stepStarted = (id: MessageID, started = 1_000, created?: number): ServerEvent =>
  event({ type: 'session.step.started', data: { ...inStep(id), agent: 'build', model: MODEL, started } }, created);
const firstToken = (id: MessageID, created?: number): ServerEvent =>
  event({ type: 'session.step.first-token', data: inStep(id) }, created);
const stepEnded = (id: MessageID, created?: number): ServerEvent =>
  event({ type: 'session.step.ended', data: { ...inStep(id), finish: 'stop', cost: 0.0125, tokens: TOKENS } }, created);
const stepFailed = (id: MessageID, created?: number, usage: { cost?: number; tokens?: TokenUsage } = {}): ServerEvent =>
  event({ type: 'session.step.failed', data: { ...inStep(id), error: FAILURE, ...usage } }, created);
const retryScheduled = (id: MessageID, attempt: number, at: number, created?: number): ServerEvent =>
  event({ type: 'session.retry.scheduled', data: { ...inStep(id), attempt, at, error: FAILURE } }, created);

const textStarted = (id: MessageID, ordinal: number, created?: number): ServerEvent =>
  event({ type: 'session.text.started', data: { ...inStep(id), ordinal } }, created);
const textDelta = (id: MessageID, ordinal: number, delta: string, created?: number): ServerEvent =>
  event({ type: 'session.text.delta', data: { ...inStep(id), ordinal, delta } }, created);
const textEnded = (id: MessageID, ordinal: number, text: string, created?: number): ServerEvent =>
  event({ type: 'session.text.ended', data: { ...inStep(id), ordinal, text } }, created);

const reasoningStarted = (id: MessageID, ordinal: number, created?: number): ServerEvent =>
  event({ type: 'session.reasoning.started', data: { ...inStep(id), ordinal } }, created);
const reasoningDelta = (id: MessageID, ordinal: number, delta: string, created?: number): ServerEvent =>
  event({ type: 'session.reasoning.delta', data: { ...inStep(id), ordinal, delta } }, created);
const reasoningEnded = (id: MessageID, ordinal: number, text: string, created?: number): ServerEvent =>
  event({ type: 'session.reasoning.ended', data: { ...inStep(id), ordinal, text } }, created);

const toolInputStarted = (id: MessageID, toolID: string, name: string, created?: number): ServerEvent =>
  event({ type: 'session.tool.input.started', data: { ...inStep(id), id: toolID, name } }, created);
const toolInputDelta = (id: MessageID, toolID: string, delta: string, created?: number): ServerEvent =>
  event({ type: 'session.tool.input.delta', data: { ...inStep(id), id: toolID, delta } }, created);
const toolInputEnded = (id: MessageID, toolID: string, text: string, created?: number): ServerEvent =>
  event({ type: 'session.tool.input.ended', data: { ...inStep(id), id: toolID, text } }, created);
const toolCalled = (id: MessageID, toolID: string, input: ToolInput, created?: number): ServerEvent =>
  event({ type: 'session.tool.called', data: { ...inStep(id), id: toolID, input, executed: false } }, created);
const toolProgress = (id: MessageID, toolID: string, metadata: Record<string, unknown>, created?: number): ServerEvent =>
  event({ type: 'session.tool.progress', data: { ...inStep(id), id: toolID, metadata } }, created);
const toolSuccess = (id: MessageID, toolID: string, created?: number): ServerEvent =>
  event(
    { type: 'session.tool.success', data: { ...inStep(id), id: toolID, content: [OUTPUT], metadata: { lines: 42 }, executed: true } },
    created,
  );
const toolFailed = (
  id: MessageID,
  toolID: string,
  created?: number,
  output: { content?: ToolContent[]; metadata?: Record<string, unknown> } = {},
): ServerEvent =>
  event({ type: 'session.tool.failed', data: { ...inStep(id), id: toolID, error: FAILURE, ...output, executed: true } }, created);

const compactionStarted = (reason: 'auto' | 'manual' = 'auto', created?: number): ServerEvent =>
  event({ type: 'session.compaction.started', data: { sessionID: SESSION, reason } }, created);
const compactionDelta = (text: string): ServerEvent =>
  event({ type: 'session.compaction.delta', data: { sessionID: SESSION, text } });

type InboxEntry = EventOf<'session.inbox.enqueued'>['data']['item'];

const USER_ENTRY: InboxEntry = { type: 'user', payload: { text: 'Et ensuite ?' }, delivery: 'queue' };

const enqueued = (inboxID: MessageID, item: InboxEntry = USER_ENTRY, created?: number): ServerEvent =>
  event({ type: 'session.inbox.enqueued', data: { sessionID: SESSION, inboxID, item } }, created);
const delivered = (inboxID: MessageID, created?: number): ServerEvent =>
  event({ type: 'session.inbox.delivered', data: { sessionID: SESSION, inboxID } }, created);
const cancelled = (inboxID: MessageID): ServerEvent =>
  event({ type: 'session.inbox.cancelled', data: { sessionID: SESSION, inboxID } });

const executionFailed = (message: string): ServerEvent =>
  event({ type: 'session.execution.failed', data: { sessionID: SESSION, error: { type: 'provider', message } } });

const PERMISSION: PermissionRequest = { id: 'per_1', sessionID: SESSION, action: 'shell', resources: ['npm test'] };
const FORM: FormInfo = { id: 'frm_1', sessionID: SESSION, title: 'Une question', fields: [] };

/** Un événement de chaque type du protocole, pour les tables de vérité. */
const SAMPLES: ServerEvent[] = [
  event({ type: 'server.connected', data: {} }),
  event({ type: 'session.created', data: { sessionID: SESSION, projectID: 'prj_test', location: { directory: '/travail/projet' } } }),
  event({ type: 'session.renamed', data: { sessionID: SESSION, title: 'Titre revu' } }),
  event({ type: 'session.deleted', data: { sessionID: SESSION } }),
  event({ type: 'session.archived', data: { sessionID: SESSION } }),
  event({ type: 'session.unarchived', data: { sessionID: SESSION } }),
  event({ type: 'session.moved', data: { sessionID: SESSION, location: { directory: '/travail/ailleurs' }, projectID: 'prj_autre' } }),
  event({ type: 'session.forked', data: { sessionID: SESSION, parentID: 'ses_parent' } }),
  event({ type: 'session.agent.selected', data: { sessionID: SESSION, agent: 'plan', previous: 'build' } }),
  event({ type: 'session.model.selected', data: { sessionID: SESSION, model: MODEL } }),
  event({ type: 'session.usage.updated', data: { sessionID: SESSION, cost: 0.75, tokens: TOKENS } }),
  enqueued('u9'),
  delivered('u9'),
  cancelled('u9'),
  event({ type: 'session.execution.started', data: { sessionID: SESSION } }),
  event({ type: 'session.execution.succeeded', data: { sessionID: SESSION } }),
  executionFailed('Quota dépassé'),
  event({ type: 'session.execution.interrupted', data: { sessionID: SESSION, reason: 'user' } }),
  stepStarted('a9'),
  firstToken('a9'),
  stepEnded('a9'),
  stepFailed('a9'),
  retryScheduled('a9', 3, 12_000),
  textStarted('a9', 0),
  textDelta('a9', 0, 'Bon'),
  textEnded('a9', 0, 'Bonjour'),
  reasoningStarted('a9', 0),
  reasoningDelta('a9', 0, 'Voyons'),
  reasoningEnded('a9', 0, 'Voyons voir.'),
  toolInputStarted('a9', 't9', 'grep'),
  toolInputDelta('a9', 't9', '{"pattern":'),
  toolInputEnded('a9', 't9', '{"pattern":"TODO"}'),
  toolCalled('a9', 't9', { pattern: 'TODO' }),
  toolProgress('a9', 't9', { matches: 3 }),
  toolSuccess('a9', 't9'),
  toolFailed('a9', 't9'),
  event({ type: 'session.shell.started', data: { sessionID: SESSION } }),
  event({ type: 'session.shell.ended', data: { sessionID: SESSION } }),
  event({ type: 'session.synthetic', data: { sessionID: SESSION } }),
  event({ type: 'session.skill.activated', data: { sessionID: SESSION } }),
  compactionStarted(),
  compactionDelta('Résumé'),
  event({ type: 'session.compaction.ended', data: { sessionID: SESSION, reason: 'auto', text: 'Résumé complet.' } }),
  event({ type: 'session.compaction.failed', data: { sessionID: SESSION } }),
  event({ type: 'session.revert.staged', data: { sessionID: SESSION } }),
  event({ type: 'session.revert.cleared', data: { sessionID: SESSION } }),
  event({ type: 'session.revert.committed', data: { sessionID: SESSION } }),
  event({ type: 'permission.asked', data: PERMISSION }),
  event({ type: 'permission.replied', data: { sessionID: SESSION, requestID: 'per_1', reply: 'once' } }),
  event({ type: 'form.created', data: { form: FORM } }),
  event({ type: 'form.replied', data: { id: 'frm_1', sessionID: SESSION, answer: { choix: 'oui' } } }),
  event({ type: 'form.cancelled', data: { id: 'frm_1', sessionID: SESSION } }),
  event({ type: 'filesystem.changed', data: { file: 'src/app.ts', event: 'change' } }),
  event({ type: 'vcs.branch.updated', data: { branch: 'main' } }),
  event({
    type: 'project.updated',
    data: { id: 'prj_test', canonical: '/travail/projet', time: { created: 1, updated: 2, active: 3 }, sandboxes: [] },
  }),
  event({ type: 'mcp.status.changed', data: { server: 'docs' } }),
  event({ type: 'installation.update-available', data: { version: '2.5.0' } }),
  event({ type: 'model.updated', data: {} }),
  event({ type: 'provider.updated', data: {} }),
  event({ type: 'agent.updated', data: {} }),
  event({ type: 'command.updated', data: {} }),
  event({ type: 'config.updated', data: {} }),
];

function sampleOf(type: ServerEventType): ServerEvent {
  const sample = SAMPLES.find((item) => item.type === type);
  if (!sample) throw new Error(`aucun exemple d'événement « ${type} » dans SAMPLES`);
  return sample;
}

const byType = (events: ServerEvent[]): [ServerEventType, ServerEvent][] => events.map((item) => [item.type, item]);

/** Applique les événements dans l'ordre, en gelant le fil et l'événement à chaque pas. */
function play(thread: Thread, ...events: ServerEvent[]): Thread {
  return events.reduce((current, item) => applyThreadEvent(deepFreeze(current), deepFreeze(item), NOW), thread);
}

/* ── emptyThread ──────────────────────────────────────────────────────────────────────── */

describe('emptyThread', () => {
  it('donne par défaut un fil vide en cours de chargement', () => {
    expect(emptyThread()).toEqual({
      status: 'loading',
      messages: [],
      olderCursor: null,
      loadingOlder: false,
      pending: [],
      partIndex: {},
    });
  });

  it('accepte un autre statut de départ', () => {
    expect(emptyThread('ready').status).toBe('ready');
    expect(emptyThread('error').status).toBe('error');
  });

  it('ne partage aucune liste entre deux fils', () => {
    const first = emptyThread();
    const second = emptyThread();
    expect(first.messages).not.toBe(second.messages);
    expect(first.pending).not.toBe(second.pending);
    expect(first.partIndex).not.toBe(second.partIndex);
  });
});

/* ── threadFromPage ───────────────────────────────────────────────────────────────────── */

describe('threadFromPage', () => {
  const m1 = user('m1', 10);
  const m2 = assistant('m2', 20);
  const m3 = user('m3', 30);

  it('remet dans l’ordre chronologique une page reçue du plus récent au plus ancien', () => {
    const thread = threadFromPage(deepFreeze([m3, m2, m1]), null, LIMIT);
    expect(ids(thread)).toEqual(['m1', 'm2', 'm3']);
  });

  it('rend un fil prêt : ni erreur, ni chargement en cours, ni message en attente', () => {
    expect(threadFromPage(pageOf(m1, m2, m3), null, LIMIT)).toEqual({
      status: 'ready',
      messages: [m1, m2, m3],
      olderCursor: null,
      loadingOlder: false,
      pending: [],
      partIndex: {},
    });
  });

  it('garde le curseur quand la page est pleine', () => {
    expect(threadFromPage(pageOf(m1, m2, m3), 'suite', 3).olderCursor).toBe('suite');
    expect(threadFromPage(pageOf(m1, m2, m3), 'suite', 2).olderCursor).toBe('suite');
  });

  it('met le curseur à null quand la page est plus courte que la limite', () => {
    expect(threadFromPage(pageOf(m1, m2, m3), 'suite', 4).olderCursor).toBeNull();
  });

  it.each([[null], [undefined]])('met le curseur à null quand une page pleine arrive sans curseur (%s)', (cursor) => {
    expect(threadFromPage(pageOf(m1, m2, m3), cursor, 3).olderCursor).toBeNull();
  });

  it('accepte une page vide', () => {
    const thread = threadFromPage([], 'suite', LIMIT);
    expect(thread.status).toBe('ready');
    expect(thread.messages).toEqual([]);
    expect(thread.olderCursor).toBeNull();
  });

  it('reprend les messages en attente du fil précédent', () => {
    const waiting = [queued('u8'), queued('u9')];
    const previous = threadOf([], { status: 'loading', pending: waiting });
    expect(threadFromPage(pageOf(m1), null, LIMIT, previous).pending).toEqual(waiting);
  });

  it('ne reprend rien d’autre du fil précédent', () => {
    const previous = threadOf([user('ancien', 1)], {
      status: 'error',
      error: 'hors ligne',
      olderCursor: 'vieux-curseur',
      loadingOlder: true,
      partIndex: { 'm2:text:0': 0 },
    });
    expect(threadFromPage(pageOf(m1, m2), 'suite', LIMIT, previous)).toEqual({
      status: 'ready',
      messages: [m1, m2],
      olderCursor: null,
      loadingOlder: false,
      pending: [],
      partIndex: {},
    });
  });

  it('ne modifie ni la page reçue ni le fil précédent', () => {
    const page = deepFreeze([m3, m2, m1]);
    const previous = threadOf([user('ancien', 1)], { pending: [queued('u9')] });
    const before = structuredClone(previous);
    threadFromPage(page, 'suite', 3, previous);
    expect(page.map((message) => message.id)).toEqual(['m3', 'm2', 'm1']);
    expect(previous).toEqual(before);
  });
});

/* ── prependOlder ─────────────────────────────────────────────────────────────────────── */

describe('prependOlder', () => {
  const m1 = user('m1', 10);
  const m2 = assistant('m2', 20);
  const m3 = user('m3', 30);
  const m4 = assistant('m4', 40);

  it('place les messages plus anciens avant ceux déjà chargés, dans l’ordre chronologique', () => {
    const next = prependOlder(threadOf([m3, m4]), deepFreeze([m2, m1]), null, LIMIT);
    expect(ids(next)).toEqual(['m1', 'm2', 'm3', 'm4']);
  });

  it('écarte les messages de la page que le fil contient déjà', () => {
    const duplicate = user('m3', 30, 'même message, relu');
    const next = prependOlder(threadOf([m3, m4]), pageOf(m1, m2, duplicate), null, LIMIT);
    expect(ids(next)).toEqual(['m1', 'm2', 'm3', 'm4']);
    expect(next.messages[2]).toBe(m3);
  });

  it('garde le curseur d’une page pleine', () => {
    expect(prependOlder(threadOf([m3, m4], { olderCursor: 'c1' }), pageOf(m1, m2), 'c0', 2).olderCursor).toBe('c0');
  });

  it('met le curseur à null quand la page est plus courte que la limite', () => {
    expect(prependOlder(threadOf([m3, m4], { olderCursor: 'c1' }), pageOf(m1, m2), 'c0', 3).olderCursor).toBeNull();
  });

  it('met le curseur à null quand une page pleine arrive sans curseur', () => {
    expect(prependOlder(threadOf([m3, m4], { olderCursor: 'c1' }), pageOf(m1, m2), undefined, 2).olderCursor).toBeNull();
  });

  it('juge la page pleine sur ce que le serveur a renvoyé, doublons compris', () => {
    const next = prependOlder(threadOf([m3, m4], { olderCursor: 'c1' }), pageOf(m2, m3), 'c0', 2);
    expect(ids(next)).toEqual(['m2', 'm3', 'm4']);
    expect(next.olderCursor).toBe('c0');
  });

  it('remet loadingOlder à false', () => {
    expect(prependOlder(threadOf([m3], { loadingOlder: true }), pageOf(m1, m2), null, LIMIT).loadingOlder).toBe(false);
  });

  it('laisse intacts le statut, les messages en attente et l’index des parties', () => {
    const thread = threadOf([m3], { pending: [queued('u9')], partIndex: { 'm4:text:0': 0 }, loadingOlder: true });
    const next = prependOlder(thread, pageOf(m1, m2), null, LIMIT);
    expect(next.status).toBe('ready');
    expect(next.pending).toBe(thread.pending);
    expect(next.partIndex).toBe(thread.partIndex);
  });

  it('avec une page vide, ne change que le curseur et le chargement en cours', () => {
    const thread = threadOf([m3, m4], { olderCursor: 'c1', loadingOlder: true });
    expect(prependOlder(thread, [], 'c0', LIMIT)).toEqual({ ...thread, olderCursor: null, loadingOlder: false });
  });

  it('ne modifie ni le fil ni la page', () => {
    const thread = threadOf([m3, m4], { olderCursor: 'c1', loadingOlder: true, pending: [queued('u9')] });
    const page = pageOf(m1, m2, m3);
    const threadBefore = structuredClone(thread);
    const pageBefore = structuredClone(page);
    prependOlder(thread, page, 'c0', 3);
    expect(thread).toEqual(threadBefore);
    expect(page).toEqual(pageBefore);
  });
});

/* ── mergeTail ────────────────────────────────────────────────────────────────────────── */

describe('mergeTail', () => {
  const u1 = user('u1', 10);
  const a1 = assistant('a1', 20, { content: [textPart('Bonjour.')], finish: 'stop', time: { created: 20, completed: 25 } });
  const u2 = user('u2', 30);
  const a2 = assistant('a2', 40, { content: [textPart('Voici.')], finish: 'stop', time: { created: 40, completed: 45 } });

  describe('sur un fil vide', () => {
    it('la page devient le fil, dans l’ordre chronologique', () => {
      const next = mergeTail(deepFreeze(emptyThread('loading')), deepFreeze([a1, u1]), null, LIMIT);
      expect(ids(next)).toEqual(['u1', 'a1']);
      expect(next.status).toBe('ready');
    });

    it('prend le curseur d’une page pleine', () => {
      expect(mergeTail(threadOf(), pageOf(u1, a1), 'suite', 2).olderCursor).toBe('suite');
    });

    it('met le curseur à null pour une page courte ou sans curseur', () => {
      expect(mergeTail(threadOf(), pageOf(u1, a1), 'suite', 3).olderCursor).toBeNull();
      expect(mergeTail(threadOf(), pageOf(u1, a1), undefined, 2).olderCursor).toBeNull();
    });
  });

  describe('quand la page se raccorde au fil', () => {
    it('garde les messages plus anciens déjà chargés et remplace la zone relue', () => {
      const freshU2 = user('u2', 30, 'texte relu');
      const freshA2 = assistant('a2', 40, {
        content: [textPart('Voici, relu.')],
        finish: 'stop',
        time: { created: 40, completed: 46 },
      });
      const next = mergeTail(threadOf([u1, a1, u2, a2]), pageOf(freshU2, freshA2), 'curseur-de-page', 2);
      expect(ids(next)).toEqual(['u1', 'a1', 'u2', 'a2']);
      expect(next.messages[0]).toBe(u1);
      expect(next.messages[1]).toBe(a1);
      expect(next.messages[2]).toBe(freshU2);
      expect(next.messages[3]).toBe(freshA2);
    });

    it('ajoute à la suite les messages que le fil ne connaissait pas', () => {
      const next = mergeTail(threadOf([u1, a1]), pageOf(a1, u2, a2), null, LIMIT);
      expect(ids(next)).toEqual(['u1', 'a1', 'u2', 'a2']);
    });

    it('laisse tel quel le curseur vers les messages plus anciens', () => {
      const partial = threadOf([u1, a1, u2, a2], { olderCursor: 'plus-ancien' });
      expect(mergeTail(partial, pageOf(u2, a2), 'curseur-de-page', 2).olderCursor).toBe('plus-ancien');
      // Tout l'historique est déjà chargé : le curseur de la page ne doit pas le rouvrir.
      const complete = threadOf([u1, a1, u2, a2], { olderCursor: null });
      expect(mergeTail(complete, pageOf(u2, a2), 'curseur-de-page', 2).olderCursor).toBeNull();
    });

    it('retire de la zone relue un message que le serveur ne renvoie plus', () => {
      const next = mergeTail(threadOf([u1, a1, u2, a2]), pageOf(u1, a1, a2), null, LIMIT);
      expect(ids(next)).toEqual(['u1', 'a1', 'a2']);
    });
  });

  describe('quand la page ne se raccorde à rien', () => {
    const u8 = user('u8', 80);
    const a8 = assistant('a8', 90);

    it('la page devient le fil', () => {
      const next = mergeTail(threadOf([u1, a1], { olderCursor: 'plus-ancien' }), pageOf(u8, a8), 'suite', 2);
      expect(ids(next)).toEqual(['u8', 'a8']);
    });

    it('recalcule le curseur à partir de la page', () => {
      const thread = threadOf([u1, a1], { olderCursor: 'plus-ancien' });
      expect(mergeTail(thread, pageOf(u8, a8), 'suite', 2).olderCursor).toBe('suite');
      expect(mergeTail(thread, pageOf(u8, a8), 'suite', 3).olderCursor).toBeNull();
    });
  });

  describe('messages créés par le direct pendant la relecture', () => {
    const live = assistant('a3', 50, { content: [textPart('En cours')] });

    it('garde après la page les messages locaux plus récents qu’elle', () => {
      const next = mergeTail(threadOf([u1, a1, u2, live]), pageOf(u1, a1, u2), null, LIMIT);
      expect(ids(next)).toEqual(['u1', 'a1', 'u2', 'a3']);
      expect(next.messages[3]).toBe(live);
    });

    it('les garde aussi quand le début de la page était inconnu du fil', () => {
      const next = mergeTail(threadOf([u2, live], { olderCursor: 'vieux' }), pageOf(u1, a1, u2), 'suite', 3);
      expect(ids(next)).toEqual(['u1', 'a1', 'u2', 'a3']);
      expect(next.olderCursor).toBe('suite');
    });
  });

  describe('messages fabriqués localement', () => {
    const serverCompaction: CompactionMessage = {
      id: 'cmp_1',
      type: 'compaction',
      time: { created: 50 },
      status: 'completed',
      reason: 'auto',
      summary: 'Résumé complet.',
    };

    it('remplace un message à préfixe « local: » par la version du serveur', () => {
      const thread = play(threadOf([u1, a1]), compactionStarted('auto', 50), compactionDelta('Résu'));
      expect(thread.messages.at(-1)?.id.startsWith(LOCAL_PREFIX)).toBe(true);

      const next = mergeTail(thread, pageOf(u1, a1, serverCompaction), null, LIMIT);
      expect(ids(next)).toEqual(['u1', 'a1', 'cmp_1']);
    });

    it('le retire aussi quand la page ne se raccorde à rien', () => {
      const thread = play(threadOf([u1, a1]), compactionStarted('manual', 50));
      const next = mergeTail(thread, pageOf(user('u8', 80), serverCompaction), null, LIMIT);
      expect(ids(next)).toEqual(['u8', 'cmp_1']);
    });
  });

  describe('version locale contre version relue d’un même message', () => {
    /** Fusionne `fetched` dans un fil qui contient `local`, et rend la version retenue. */
    const keptVersion = (local: SessionMessage, fetched: SessionMessage): SessionMessage | undefined =>
      mergeTail(threadOf([u1, local]), pageOf(u1, fetched), null, LIMIT).messages[1];

    it('garde le message assistant local plus avancé que sa version relue non terminée', () => {
      const local = assistant('a1', 20, { content: [textPart('Bonjour tout le monde')] });
      const fetched = assistant('a1', 20, { content: [textPart('Bonjour')] });
      expect(keptVersion(local, fetched)).toBe(local);
    });

    it('prend la version relue quand c’est elle la plus avancée', () => {
      const local = assistant('a1', 20, { content: [textPart('Bonjour')] });
      const fetched = assistant('a1', 20, { content: [textPart('Bonjour tout le monde')] });
      expect(keptVersion(local, fetched)).toBe(fetched);
    });

    it('prend la version relue à avancement égal', () => {
      const local = assistant('a1', 20, { agent: '', content: [textPart('Bonjour')] });
      const fetched = assistant('a1', 20, { agent: 'build', content: [textPart('Bonjour')] });
      expect(keptVersion(local, fetched)).toBe(fetched);
    });

    it('compte comme une avance un bloc que le direct vient d’ouvrir, encore vide', () => {
      const local = assistant('a1', 20, { content: [reasoningPart('Voyons.'), textPart('')] });
      const fetched = assistant('a1', 20, { content: [reasoningPart('Voyons.')] });
      expect(keptVersion(local, fetched)).toBe(local);
    });

    it.each<[string, AssistantFields]>([
      ['une date de fin', { time: { created: 20, completed: 60 } }],
      ['un motif de fin', { finish: 'stop' }],
      ['une erreur', { error: FAILURE }],
    ])('la version relue terminée (%s) gagne toujours', (_label, ending) => {
      const local = assistant('a1', 20, { content: [textPart('Un très long texte reçu en direct')] });
      const fetched = assistant('a1', 20, { content: [textPart('Court')], ...ending });
      expect(keptVersion(local, fetched)).toBe(fetched);
    });

    it('ne fait pas reculer un outil plus avancé dans le direct', () => {
      const streaming = assistant('a1', 20, { content: [toolPart('t1', STREAMING)] });
      const running = assistant('a1', 20, { content: [toolPart('t1', RUNNING)] });
      const completed = assistant('a1', 20, { content: [toolPart('t1', COMPLETED)] });
      expect(keptVersion(completed, running)).toBe(completed);
      expect(keptVersion(running, streaming)).toBe(running);
    });

    it('prend la version relue quand son outil est plus avancé', () => {
      const streaming = assistant('a1', 20, { content: [toolPart('t1', STREAMING)] });
      const running = assistant('a1', 20, { content: [toolPart('t1', RUNNING)] });
      const completed = assistant('a1', 20, { content: [toolPart('t1', COMPLETED)] });
      expect(keptVersion(streaming, running)).toBe(running);
      expect(keptVersion(running, completed)).toBe(completed);
    });

    it('remplace toujours un message non assistant par sa version relue', () => {
      const local = user('u2', 30, 'texte du direct, bien plus long que la version relue');
      const fetched = user('u2', 30, 'relu');
      expect(keptVersion(local, fetched)).toBe(fetched);
    });
  });

  describe('messages en attente', () => {
    it('retire de la file ceux que la page montre déjà dans le fil', () => {
      const thread = threadOf([u1, a1], { pending: [queued('u2'), queued('u3')] });
      const next = mergeTail(thread, pageOf(u1, a1, u2), null, LIMIT);
      expect(next.pending.map((item) => item.id)).toEqual(['u3']);
    });

    it('fait de même quand la page ne se raccorde à rien', () => {
      const thread = threadOf([], { pending: [queued('u2'), queued('u3')] });
      const next = mergeTail(thread, pageOf(u1, a1, u2), null, LIMIT);
      expect(next.pending.map((item) => item.id)).toEqual(['u3']);
    });

    it('garde la même liste quand aucun n’a été remis', () => {
      const thread = threadOf([u1, a1], { pending: [queued('u3')] });
      expect(mergeTail(thread, pageOf(u1, a1), null, LIMIT).pending).toBe(thread.pending);
    });
  });

  describe('avec une page vide', () => {
    it('garde les messages chargés et les messages en attente', () => {
      const thread = threadOf([u1, a1], { pending: [queued('u2')] });
      const next = mergeTail(thread, [], null, LIMIT);
      expect(next.messages).toEqual([u1, a1]);
      expect(next.pending).toEqual([queued('u2')]);
    });

    it('rend le fil prêt et efface l’erreur', () => {
      const next = mergeTail(threadOf([], { status: 'error', error: 'hors ligne' }), [], null, LIMIT);
      expect(next.status).toBe('ready');
      expect(next.error).toBeUndefined();
      expect(next.messages).toEqual([]);
    });
  });

  it.each<[string, SessionMessage[]]>([
    ['raccordée', [a1, u1]],
    ['sans raccord', [assistant('a8', 90), user('u8', 80)]],
  ])('rend le fil prêt et efface l’erreur (page %s)', (_label, page) => {
    const thread = threadOf([u1, a1], { status: 'error', error: 'hors ligne' });
    const next = mergeTail(thread, deepFreeze(page), null, LIMIT);
    expect(next.status).toBe('ready');
    expect(next.error).toBeUndefined();
  });

  it('ne modifie ni le fil ni la page', () => {
    const local = assistant('a2', 40, { content: [textPart('version locale, plus avancée')] });
    const thread = threadOf([u1, a1, u2, local, assistant('a3', 50)], { pending: [queued('u2'), queued('u9')] });
    const page = pageOf(a1, u2, assistant('a2', 40, { content: [textPart('relu')] }));
    const threadBefore = structuredClone(thread);
    const pageBefore = structuredClone(page);
    mergeTail(thread, page, 'suite', 3);
    expect(thread).toEqual(threadBefore);
    expect(page).toEqual(pageBefore);
  });
});

/* ── applyThreadEvent ─────────────────────────────────────────────────────────────────── */

describe('applyThreadEvent', () => {
  describe('étapes du modèle', () => {
    it('session.step.started ajoute en fin de fil un message assistant vide', () => {
      const next = play(threadOf([user('u1', 10)]), stepStarted('a1', 5_000, 6_000));
      expect(ids(next)).toEqual(['u1', 'a1']);
      expect(next.messages[1]).toEqual({
        id: 'a1',
        type: 'assistant',
        time: { created: 5_000 },
        agent: 'build',
        model: MODEL,
        content: [],
      });
    });

    it('session.step.started ne touche pas à un message déjà là', () => {
      const thread = threadOf([assistant('a1', 5_000, { content: [textPart('déjà là')] })]);
      expect(play(thread, stepStarted('a1', 7_000))).toBe(thread);
    });

    it('session.step.started sans date de début se rabat sur celle de l’événement, puis sur « now »', () => {
      const data = { ...inStep('a1'), agent: 'build', model: MODEL };
      const dated = play(threadOf(), looseEvent('session.step.started', data, 6_000));
      expect(assistantOf(dated, 'a1').time.created).toBe(6_000);
      const undated = play(threadOf(), looseEvent('session.step.started', data));
      expect(assistantOf(undated, 'a1').time.created).toBe(NOW);
    });

    it('session.step.first-token note l’instant du premier jeton', () => {
      const thread = play(threadOf(), stepStarted('a1'), firstToken('a1', 7_000));
      expect(assistantOf(thread, 'a1').time).toEqual({ created: 1_000, firstToken: 7_000 });
    });

    it('session.step.first-token ne remplace pas un premier jeton déjà noté', () => {
      const thread = play(threadOf(), stepStarted('a1'), firstToken('a1', 7_000));
      expect(play(thread, firstToken('a1', 8_000))).toBe(thread);
    });

    it('session.step.ended clôt le message : motif de fin, coût, jetons, date', () => {
      const thread = play(
        threadOf(),
        stepStarted('a1'),
        textStarted('a1', 0),
        textDelta('a1', 0, 'Fini.'),
        stepEnded('a1', 9_000),
      );
      expect(assistantOf(thread, 'a1')).toEqual({
        id: 'a1',
        type: 'assistant',
        time: { created: 1_000, completed: 9_000 },
        agent: 'build',
        model: MODEL,
        content: [{ type: 'text', text: 'Fini.' }],
        finish: 'stop',
        cost: 0.0125,
        tokens: TOKENS,
      });
    });

    it('session.step.ended efface la nouvelle tentative annoncée', () => {
      const waiting = play(threadOf(), stepStarted('a1'), retryScheduled('a1', 2, 12_000));
      expect(assistantOf(waiting, 'a1').retry).toBeDefined();
      expect(assistantOf(play(waiting, stepEnded('a1', 13_000)), 'a1').retry).toBeUndefined();
    });

    it('session.step.failed enregistre l’erreur et clôt le message', () => {
      const thread = play(threadOf(), stepStarted('a1'), textDelta('a1', 0, 'Je commen'), stepFailed('a1', 9_000));
      expect(assistantOf(thread, 'a1')).toMatchObject({
        error: FAILURE,
        finish: 'error',
        time: { created: 1_000, completed: 9_000 },
        content: [{ type: 'text', text: 'Je commen' }],
      });
    });

    it('session.step.failed garde le coût et les jetons déjà connus quand l’événement n’en porte pas', () => {
      const thread = threadOf([assistant('a1', 1_000, { cost: 0.5, tokens: TOKENS })]);
      expect(assistantOf(play(thread, stepFailed('a1', 9_000)), 'a1')).toMatchObject({ cost: 0.5, tokens: TOKENS });
    });

    it('session.step.failed prend le coût et les jetons de l’événement quand il en porte', () => {
      const spent: TokenUsage = { input: 5, output: 6, reasoning: 0, cache: { read: 0, write: 0 } };
      const thread = threadOf([assistant('a1', 1_000, { cost: 0.5, tokens: TOKENS })]);
      const next = play(thread, stepFailed('a1', 9_000, { cost: 0.75, tokens: spent }));
      expect(assistantOf(next, 'a1')).toMatchObject({ cost: 0.75, tokens: spent });
    });

    it('session.retry.scheduled annonce la prochaine tentative', () => {
      const thread = play(threadOf(), stepStarted('a1'), retryScheduled('a1', 2, 12_000));
      expect(assistantOf(thread, 'a1').retry).toEqual({ attempt: 2, at: 12_000, error: FAILURE });
    });
  });

  describe('texte', () => {
    it('ouvre un bloc, y ajoute les deltas dans l’ordre, puis le clôt', () => {
      let thread = play(threadOf(), stepStarted('a1'), textStarted('a1', 0));
      expect(outline(thread, 'a1')).toEqual(['text:']);

      thread = play(thread, textDelta('a1', 0, 'Bon'), textDelta('a1', 0, 'jour'));
      expect(outline(thread, 'a1')).toEqual(['text:Bonjour']);

      thread = play(thread, textEnded('a1', 0, 'Bonjour'));
      expect(assistantOf(thread, 'a1').content).toEqual([{ type: 'text', text: 'Bonjour' }]);
    });

    it('le texte final du bloc fait foi quand des deltas ont manqué', () => {
      const thread = play(
        threadOf(),
        stepStarted('a1'),
        textStarted('a1', 0),
        textDelta('a1', 0, 'Bonj'),
        textEnded('a1', 0, 'Bonjour à tous.'),
      );
      expect(outline(thread, 'a1')).toEqual(['text:Bonjour à tous.']);
    });

    it('garde séparés deux blocs successifs d’ordinals différents', () => {
      const thread = play(
        threadOf(),
        stepStarted('a1'),
        textStarted('a1', 0),
        textDelta('a1', 0, 'Premier'),
        textEnded('a1', 0, 'Premier'),
        textStarted('a1', 1),
        textDelta('a1', 1, 'Sec'),
        textDelta('a1', 1, 'ond'),
      );
      expect(outline(thread, 'a1')).toEqual(['text:Premier', 'text:Second']);
    });

    it('route chaque événement vers le bloc de son ordinal, même une fois le bloc suivant ouvert', () => {
      let thread = play(
        threadOf(),
        stepStarted('a1'),
        textStarted('a1', 0),
        textDelta('a1', 0, 'Un'),
        textStarted('a1', 1),
        textDelta('a1', 1, 'Deux'),
        textDelta('a1', 0, 'e'),
      );
      expect(outline(thread, 'a1')).toEqual(['text:Une', 'text:Deux']);

      thread = play(thread, textEnded('a1', 0, 'Une fois.'), textDelta('a1', 1, ' fois.'));
      expect(outline(thread, 'a1')).toEqual(['text:Une fois.', 'text:Deux fois.']);
    });

    it('ne confond pas l’ordinal d’un bloc avec sa position dans le message', () => {
      const thread = play(
        threadOf(),
        stepStarted('a1'),
        reasoningStarted('a1', 0),
        reasoningDelta('a1', 0, 'Voyons'),
        textStarted('a1', 5),
        textDelta('a1', 5, 'Réponse'),
        textEnded('a1', 5, 'Réponse.'),
      );
      expect(outline(thread, 'a1')).toEqual(['reasoning:Voyons', 'text:Réponse.']);
    });

    it('alterne texte, outil et texte sans mélanger les blocs', () => {
      const thread = play(
        threadOf(),
        stepStarted('a1'),
        textStarted('a1', 0),
        textDelta('a1', 0, 'Je regarde.'),
        textEnded('a1', 0, 'Je regarde.'),
        toolInputStarted('a1', 't1', 'read'),
        toolCalled('a1', 't1', { path: 'src/app.ts' }),
        toolSuccess('a1', 't1'),
        textStarted('a1', 1),
        textDelta('a1', 1, 'Voilà.'),
        textEnded('a1', 1, 'Voilà.'),
      );
      expect(outline(thread, 'a1')).toEqual(['text:Je regarde.', 'tool:t1:completed', 'text:Voilà.']);
    });

    it('écrit dans le message visé, pas dans le dernier du fil', () => {
      const first = assistant('a1', 20, { content: [textPart('Un')] });
      const second = assistant('a2', 30, { content: [textPart('Deux')] });
      const next = play(threadOf([first, second]), textDelta('a1', 0, ' !'));
      expect(outline(next, 'a1')).toEqual(['text:Un !']);
      expect(next.messages[1]).toBe(second);
    });
  });

  describe('réflexion', () => {
    it('ouvre un bloc daté, accumule les deltas, puis le clôt avec le texte final', () => {
      let thread = play(threadOf(), stepStarted('a1'), reasoningStarted('a1', 0, 2_000));
      expect(assistantOf(thread, 'a1').content).toEqual([{ type: 'reasoning', text: '', time: { created: 2_000 } }]);

      thread = play(thread, reasoningDelta('a1', 0, 'Je ', 2_100), reasoningDelta('a1', 0, 'pèse', 2_200));
      expect(assistantOf(thread, 'a1').content).toEqual([{ type: 'reasoning', text: 'Je pèse', time: { created: 2_000 } }]);

      thread = play(thread, reasoningEnded('a1', 0, 'Je pèse le pour et le contre.', 2_500));
      expect(assistantOf(thread, 'a1').content).toEqual([
        { type: 'reasoning', text: 'Je pèse le pour et le contre.', time: { created: 2_000, completed: 2_500 } },
      ]);
    });

    it('ne mélange pas réflexion et texte de même ordinal', () => {
      const thread = play(
        threadOf(),
        stepStarted('a1'),
        reasoningStarted('a1', 0),
        reasoningDelta('a1', 0, 'Pensée'),
        textStarted('a1', 0),
        textDelta('a1', 0, 'Réponse'),
        reasoningDelta('a1', 0, ' suivie'),
        textDelta('a1', 0, ' suivie'),
      );
      expect(outline(thread, 'a1')).toEqual(['reasoning:Pensée suivie', 'text:Réponse suivie']);
    });

    it('garde séparés deux blocs de réflexion qui encadrent du texte', () => {
      const thread = play(
        threadOf(),
        stepStarted('a1'),
        reasoningStarted('a1', 0),
        reasoningDelta('a1', 0, 'Avant'),
        reasoningEnded('a1', 0, 'Avant'),
        textStarted('a1', 0),
        textDelta('a1', 0, 'Texte'),
        reasoningStarted('a1', 1),
        reasoningDelta('a1', 1, 'Après'),
      );
      expect(outline(thread, 'a1')).toEqual(['reasoning:Avant', 'text:Texte', 'reasoning:Après']);
    });
  });

  describe('outils', () => {
    it('session.tool.input.started ouvre un appel en cours de rédaction', () => {
      const thread = play(threadOf(), stepStarted('a1'), toolInputStarted('a1', 't1', 'read', 3_000));
      expect(toolOf(thread, 'a1', 't1')).toEqual({
        type: 'tool',
        id: 't1',
        name: 'read',
        state: { status: 'streaming', input: '' },
        time: { created: 3_000 },
      });
    });

    it('session.tool.input.delta accumule le JSON partiel des arguments', () => {
      const thread = play(
        threadOf(),
        stepStarted('a1'),
        toolInputStarted('a1', 't1', 'read'),
        toolInputDelta('a1', 't1', '{"path":'),
        toolInputDelta('a1', 't1', '"src/app.ts"}'),
      );
      expect(toolOf(thread, 'a1', 't1').state).toEqual({ status: 'streaming', input: '{"path":"src/app.ts"}' });
    });

    it('session.tool.input.ended fixe le JSON complet sans lancer l’outil', () => {
      const thread = play(
        threadOf(),
        stepStarted('a1'),
        toolInputStarted('a1', 't1', 'read'),
        toolInputDelta('a1', 't1', '{"pa'),
        toolInputEnded('a1', 't1', '{"path":"src/app.ts"}'),
      );
      expect(toolOf(thread, 'a1', 't1').state).toEqual({ status: 'streaming', input: '{"path":"src/app.ts"}' });
    });

    it('session.tool.called passe l’outil en cours d’exécution, arguments décodés', () => {
      const thread = play(
        threadOf(),
        stepStarted('a1'),
        toolInputStarted('a1', 't1', 'read', 3_000),
        toolInputEnded('a1', 't1', '{"path":"src/app.ts"}', 3_400),
        toolCalled('a1', 't1', { path: 'src/app.ts' }, 3_500),
      );
      expect(toolOf(thread, 'a1', 't1')).toEqual({
        type: 'tool',
        id: 't1',
        name: 'read',
        executed: false,
        state: { status: 'running', input: { path: 'src/app.ts' }, metadata: {} },
        time: { created: 3_000, ran: 3_500 },
      });
    });

    it('session.tool.progress met à jour les métadonnées de l’outil en cours', () => {
      const running = play(
        threadOf(),
        stepStarted('a1'),
        toolInputStarted('a1', 't1', 'shell'),
        toolCalled('a1', 't1', { command: 'npm test' }),
      );
      const first = play(running, toolProgress('a1', 't1', { output: 'ligne 1' }));
      expect(toolOf(first, 'a1', 't1').state).toEqual({
        status: 'running',
        input: { command: 'npm test' },
        metadata: { output: 'ligne 1' },
      });
      const second = play(first, toolProgress('a1', 't1', { output: 'ligne 1\nligne 2' }));
      expect(toolOf(second, 'a1', 't1').state).toMatchObject({ metadata: { output: 'ligne 1\nligne 2' } });
    });

    it('session.tool.success termine l’outil avec son résultat', () => {
      const thread = play(
        threadOf(),
        stepStarted('a1'),
        toolInputStarted('a1', 't1', 'read', 3_000),
        toolCalled('a1', 't1', { path: 'src/app.ts' }, 3_500),
        toolProgress('a1', 't1', { lines: 10 }, 3_700),
        toolSuccess('a1', 't1', 4_000),
      );
      expect(toolOf(thread, 'a1', 't1')).toEqual({
        type: 'tool',
        id: 't1',
        name: 'read',
        executed: true,
        state: { status: 'completed', input: { path: 'src/app.ts' }, content: [OUTPUT], metadata: { lines: 42 } },
        time: { created: 3_000, ran: 3_500, completed: 4_000 },
      });
    });

    it('session.tool.failed termine l’outil en erreur en gardant ses arguments', () => {
      const thread = play(
        threadOf(),
        stepStarted('a1'),
        toolInputStarted('a1', 't1', 'read', 3_000),
        toolCalled('a1', 't1', { path: 'absent.ts' }, 3_500),
        toolFailed('a1', 't1', 4_000),
      );
      expect(toolOf(thread, 'a1', 't1')).toEqual({
        type: 'tool',
        id: 't1',
        name: 'read',
        executed: true,
        state: { status: 'error', input: { path: 'absent.ts' }, error: FAILURE },
        time: { created: 3_000, ran: 3_500, completed: 4_000 },
      });
    });

    it('session.tool.failed garde la sortie partielle et les métadonnées quand l’événement en porte', () => {
      const thread = play(
        threadOf(),
        stepStarted('a1'),
        toolCalled('a1', 't1', { command: 'npm test' }),
        toolFailed('a1', 't1', 4_000, { content: [OUTPUT], metadata: { exit: 1 } }),
      );
      expect(toolOf(thread, 'a1', 't1').state).toEqual({
        status: 'error',
        input: { command: 'npm test' },
        error: FAILURE,
        content: [OUTPUT],
        metadata: { exit: 1 },
      });
    });

    it('suit deux outils du même message indépendamment', () => {
      const thread = play(
        threadOf(),
        stepStarted('a1'),
        toolInputStarted('a1', 't1', 'read'),
        toolInputStarted('a1', 't2', 'grep'),
        toolInputDelta('a1', 't2', '{"pattern":'),
        toolInputDelta('a1', 't1', '{"path":'),
        toolCalled('a1', 't2', { pattern: 'TODO' }),
        toolCalled('a1', 't1', { path: 'src/app.ts' }),
        toolSuccess('a1', 't1'),
      );
      expect(outline(thread, 'a1')).toEqual(['tool:t1:completed', 'tool:t2:running']);
      expect(toolOf(thread, 'a1', 't1')).toMatchObject({ name: 'read', state: { input: { path: 'src/app.ts' } } });
      expect(toolOf(thread, 'a1', 't2')).toMatchObject({ name: 'grep', state: { input: { pattern: 'TODO' } } });
    });
  });

  describe('flux rejoint en cours de route', () => {
    it('un delta de texte sans ouverture prolonge le dernier bloc quand c’est du texte', () => {
      const thread = threadOf([assistant('a1', 1_000, { content: [reasoningPart('Voyons.'), textPart('Bonj')] })]);
      const next = play(thread, textDelta('a1', 0, 'our'), textDelta('a1', 0, ' !'));
      expect(outline(next, 'a1')).toEqual(['reasoning:Voyons.', 'text:Bonjour !']);
    });

    it('un delta de texte sans ouverture ouvre un nouveau bloc après un outil', () => {
      const thread = threadOf([assistant('a1', 1_000, { content: [textPart('Avant.'), toolPart('t1', COMPLETED)] })]);
      const next = play(thread, textDelta('a1', 1, 'Apr'), textDelta('a1', 1, 'ès.'));
      expect(outline(next, 'a1')).toEqual(['text:Avant.', 'tool:t1:completed', 'text:Après.']);
    });

    it('un delta de réflexion sans ouverture ouvre un bloc daté après du texte', () => {
      const thread = threadOf([assistant('a1', 1_000, { content: [textPart('Texte.')] })]);
      const next = play(thread, reasoningDelta('a1', 1, 'Hmm', 2_000), reasoningDelta('a1', 1, '…', 2_100));
      expect(assistantOf(next, 'a1').content).toEqual([
        { type: 'text', text: 'Texte.' },
        { type: 'reasoning', text: 'Hmm…', time: { created: 2_000 } },
      ]);
    });

    it('une fin de bloc sans ouverture ni delta apporte le texte complet', () => {
      const thread = threadOf([assistant('a1', 1_000)]);
      const next = play(thread, reasoningEnded('a1', 0, 'Toute la réflexion.', 2_500), textEnded('a1', 0, 'Tout le texte.'));
      expect(assistantOf(next, 'a1').content).toEqual([
        { type: 'reasoning', text: 'Toute la réflexion.', time: { created: 2_500, completed: 2_500 } },
        { type: 'text', text: 'Tout le texte.' },
      ]);
    });

    it('une réflexion relue sans date en reçoit une quand le direct la clôt', () => {
      const thread = threadOf([assistant('a1', 1_000, { content: [reasoningPart('Voy')] })]);
      const next = play(thread, reasoningEnded('a1', 0, 'Voyons.', 2_500));
      expect(assistantOf(next, 'a1').content).toEqual([
        { type: 'reasoning', text: 'Voyons.', time: { created: 2_500, completed: 2_500 } },
      ]);
    });

    it('session.tool.input.delta sans ouverture crée l’appel sous un nom provisoire', () => {
      const next = play(threadOf([assistant('a1', 1_000)]), toolInputDelta('a1', 't1', '{"path":', 3_000));
      expect(toolOf(next, 'a1', 't1')).toEqual({
        type: 'tool',
        id: 't1',
        name: PLACEHOLDER_TOOL,
        state: { status: 'streaming', input: '{"path":' },
        time: { created: 3_000 },
      });
    });

    it('session.tool.input.ended sans ouverture crée l’appel avec ses arguments complets', () => {
      const next = play(threadOf([assistant('a1', 1_000)]), toolInputEnded('a1', 't1', '{"path":"src/app.ts"}', 3_000));
      expect(toolOf(next, 'a1', 't1')).toEqual({
        type: 'tool',
        id: 't1',
        name: PLACEHOLDER_TOOL,
        state: { status: 'streaming', input: '{"path":"src/app.ts"}' },
        time: { created: 3_000 },
      });
    });

    it('session.tool.called sans session.tool.input.started crée l’outil en cours d’exécution', () => {
      const next = play(threadOf([assistant('a1', 1_000)]), toolCalled('a1', 't1', { path: 'src/app.ts' }, 3_500));
      expect(toolOf(next, 'a1', 't1')).toEqual({
        type: 'tool',
        id: 't1',
        name: PLACEHOLDER_TOOL,
        executed: false,
        state: { status: 'running', input: { path: 'src/app.ts' }, metadata: {} },
        time: { created: 3_500, ran: 3_500 },
      });
    });

    it('session.tool.progress sans appel crée l’outil en cours d’exécution, sans arguments', () => {
      const next = play(threadOf([assistant('a1', 1_000)]), toolProgress('a1', 't1', { output: 'ligne 1' }, 3_700));
      expect(toolOf(next, 'a1', 't1')).toEqual({
        type: 'tool',
        id: 't1',
        name: PLACEHOLDER_TOOL,
        state: { status: 'running', input: {}, metadata: { output: 'ligne 1' } },
        time: { created: 3_700, ran: 3_700 },
      });
    });

    it('session.tool.success sans appel crée l’outil terminé, sans arguments', () => {
      const next = play(threadOf([assistant('a1', 1_000)]), toolSuccess('a1', 't1', 4_000));
      expect(toolOf(next, 'a1', 't1')).toEqual({
        type: 'tool',
        id: 't1',
        name: PLACEHOLDER_TOOL,
        executed: true,
        state: { status: 'completed', input: {}, content: [OUTPUT], metadata: { lines: 42 } },
        time: { created: 4_000, completed: 4_000 },
      });
    });

    it('session.tool.success juste après la rédaction ne prend pas le JSON partiel pour arguments', () => {
      const next = play(
        threadOf([assistant('a1', 1_000)]),
        toolInputStarted('a1', 't1', 'read', 3_000),
        toolInputDelta('a1', 't1', '{"path":'),
        toolSuccess('a1', 't1', 4_000),
      );
      // `toEqual` et non `toMatchObject` : face à ce dernier, `input: {}` accepte n'importe quoi.
      expect(toolOf(next, 'a1', 't1')).toEqual({
        type: 'tool',
        id: 't1',
        name: 'read',
        executed: true,
        state: { status: 'completed', input: {}, content: [OUTPUT], metadata: { lines: 42 } },
        time: { created: 3_000, completed: 4_000 },
      });
    });

    it('session.tool.failed sans appel crée l’outil en erreur, sans arguments', () => {
      const next = play(threadOf([assistant('a1', 1_000)]), toolFailed('a1', 't1', 4_000));
      expect(toolOf(next, 'a1', 't1')).toEqual({
        type: 'tool',
        id: 't1',
        name: PLACEHOLDER_TOOL,
        executed: true,
        state: { status: 'error', input: {}, error: FAILURE },
        time: { created: 4_000, completed: 4_000 },
      });
    });

    const orphans: ServerEvent[] = [
      firstToken('a9', 4_242),
      stepEnded('a9', 4_242),
      stepFailed('a9', 4_242),
      retryScheduled('a9', 2, 12_000, 4_242),
      textStarted('a9', 0, 4_242),
      textDelta('a9', 0, 'Bon', 4_242),
      textEnded('a9', 0, 'Bonjour', 4_242),
      reasoningStarted('a9', 0, 4_242),
      reasoningDelta('a9', 0, 'Voyons', 4_242),
      reasoningEnded('a9', 0, 'Voyons voir.', 4_242),
      toolInputStarted('a9', 't9', 'grep', 4_242),
      toolInputDelta('a9', 't9', '{"pattern":', 4_242),
      toolInputEnded('a9', 't9', '{"pattern":"TODO"}', 4_242),
      toolCalled('a9', 't9', { pattern: 'TODO' }, 4_242),
      toolProgress('a9', 't9', { matches: 3 }, 4_242),
      toolSuccess('a9', 't9', 4_242),
      toolFailed('a9', 't9', 4_242),
    ];

    it.each(byType(orphans))('%s crée à la volée, en fin de fil, le message assistant inconnu qu’il vise', (_type, orphan) => {
      const thread = threadOf([user('u1', 10), assistant('a1', 20)]);
      const next = play(thread, orphan);
      expect(ids(next)).toEqual(['u1', 'a1', 'a9']);
      // Ni l'agent ni le modèle ne sont connus : la relecture REST les apportera.
      expect(assistantOf(next, 'a9')).toMatchObject({
        type: 'assistant',
        agent: '',
        model: { id: '', providerID: '' },
        time: { created: 4_242 },
      });
      expect(next.messages[0]).toBe(thread.messages[0]);
      expect(next.messages[1]).toBe(thread.messages[1]);
    });

    it('un message créé à la volée reçoit ensuite son contenu comme les autres', () => {
      const next = play(
        threadOf([user('u1', 10)]),
        textDelta('a9', 0, 'Bon', 4_242),
        textDelta('a9', 0, 'jour', 4_300),
        toolCalled('a9', 't9', { pattern: 'TODO' }, 4_400),
        stepEnded('a9', 4_500),
      );
      expect(ids(next)).toEqual(['u1', 'a9']);
      expect(outline(next, 'a9')).toEqual(['text:Bonjour', 'tool:t9:running']);
      expect(assistantOf(next, 'a9')).toMatchObject({ finish: 'stop', time: { created: 4_242, completed: 4_500 } });
    });
  });

  describe('événements en double, en retard ou étrangers au fil', () => {
    const settled = threadOf([user('u1', 10), assistant('a1', 20, { content: [textPart('Bonjour')] })], {
      pending: [queued('u2')],
    });

    it('renvoie le même fil pour tout événement qui ne décrit pas son contenu', () => {
      const handled = new Set<ServerEventType>(THREAD_EVENT_TYPES);
      const foreign = SAMPLES.filter((sample) => !handled.has(sample.type));
      expect(foreign.length).toBeGreaterThan(0);
      for (const sample of foreign) {
        expect(applyThreadEvent(settled, deepFreeze(sample), NOW), sample.type).toBe(settled);
      }
    });

    it('renvoie le même fil pour un type d’événement inconnu du client', () => {
      const unknown = looseEvent('session.futur.inconnu', { ...inStep('a1'), ordinal: 0, delta: 'x' }, 5_000);
      expect(applyThreadEvent(settled, unknown, NOW)).toBe(settled);
    });

    it('un delta d’arguments arrivé avant l’ouverture n’est pas perdu quand le nom arrive', () => {
      const thread = play(
        threadOf([assistant('a1', 1_000)]),
        toolInputDelta('a1', 't1', '{"path":', 3_000),
        toolInputStarted('a1', 't1', 'read', 3_100),
      );
      expect(toolOf(thread, 'a1', 't1')).toEqual({
        type: 'tool',
        id: 't1',
        name: 'read',
        state: { status: 'streaming', input: '{"path":' },
        time: { created: 3_000 },
      });
    });

    // Contrat de `applyThreadEvent` : « renvoie le même objet si rien ne change ». Le store
    // s'en sert pour ne pas publier un nouvel état (et un rendu) quand l'événement est ignoré.
    // `toBe` prouve à la fois que rien n'a bougé dans le fil et qu'il n'a pas été recréé.
    it('renvoie le même fil quand un événement d’outil est ignoré', () => {
      const running = play(
        threadOf(),
        stepStarted('a1'),
        toolInputStarted('a1', 't1', 'read'),
        toolCalled('a1', 't1', { path: 'src/app.ts' }),
      );
      const done = play(running, toolSuccess('a1', 't1', 4_000));
      // Les arguments décodés par l'appel font foi : le JSON arrivé après coup n'y touche pas.
      expect.soft(play(running, toolInputDelta('a1', 't1', '{"pa')), 'delta d’arguments après l’appel').toBe(running);
      expect
        .soft(play(running, toolInputEnded('a1', 't1', '{"path":"autre.ts"}')), 'fin des arguments après l’appel')
        .toBe(running);
      // Un outil terminé ne repasse pas en cours d'exécution.
      expect.soft(play(done, toolProgress('a1', 't1', { output: 'en retard' })), 'progression après la fin').toBe(done);
    });
  });

  describe('compaction', () => {
    it('session.compaction.started ajoute en fin de fil une compaction locale en cours', () => {
      const next = play(threadOf([user('u1', 10)]), compactionStarted('manual', 500));
      expect(next.messages).toHaveLength(2);
      const compaction = compactionOf(next);
      expect(next.messages[1]).toBe(compaction);
      expect(compaction).toMatchObject({
        type: 'compaction',
        time: { created: 500 },
        status: 'running',
        reason: 'manual',
        summary: '',
      });
      expect(compaction.id.startsWith(LOCAL_PREFIX)).toBe(true);
    });

    it('session.compaction.delta accumule le résumé', () => {
      const next = play(threadOf([user('u1', 10)]), compactionStarted(), compactionDelta('Résumé '), compactionDelta('en cours'));
      expect(compactionOf(next).summary).toBe('Résumé en cours');
      expect(next.messages).toHaveLength(2);
    });

    it('une seconde ouverture ne duplique pas la compaction locale', () => {
      const thread = play(threadOf([user('u1', 10)]), compactionStarted(), compactionDelta('Résumé'));
      expect(play(thread, compactionStarted('manual'))).toBe(thread);
    });

    it('session.compaction.delta sans ouverture est ignoré', () => {
      const thread = threadOf([user('u1', 10)]);
      expect(play(thread, compactionDelta('Résumé'))).toBe(thread);
    });
  });

  describe('boîte d’entrée', () => {
    it('session.inbox.enqueued met le message en attente sans toucher au fil', () => {
      const thread = threadOf([user('u1', 10)]);
      const next = play(thread, enqueued('u2', USER_ENTRY, 600));
      expect(next.pending).toEqual([
        {
          id: 'u2',
          sessionID: SESSION,
          time: { created: 600 },
          type: 'user',
          payload: { text: 'Et ensuite ?' },
          delivery: 'queue',
        },
      ]);
      expect(next.messages).toBe(thread.messages);
    });

    it('session.inbox.enqueued ajoute à la suite de la file', () => {
      const next = play(threadOf([], { pending: [queued('u2')] }), enqueued('u3'));
      expect(next.pending.map((item) => item.id)).toEqual(['u2', 'u3']);
    });

    it('session.inbox.enqueued sans texte met en attente un message vide', () => {
      const next = play(threadOf(), enqueued('u2', { type: 'user', delivery: 'steer' }));
      expect(next.pending).toMatchObject([{ id: 'u2', payload: { text: '' }, delivery: 'steer' }]);
    });

    it.each(['synthetic', 'compaction', 'move'] as const)('session.inbox.enqueued ignore une entrée « %s »', (type) => {
      const thread = threadOf([user('u1', 10)]);
      expect(play(thread, enqueued('x1', { type, delivery: 'steer' }))).toBe(thread);
    });

    it('session.inbox.enqueued ignore un doublon', () => {
      const thread = threadOf([], { pending: [queued('u2')] });
      expect(play(thread, enqueued('u2'))).toBe(thread);
    });

    it('session.inbox.delivered fait passer le message de la file au fil', () => {
      const thread = threadOf([user('u1', 10), assistant('a1', 20)], {
        pending: [queued('u2', 'Et ensuite ?'), queued('u3')],
      });
      const next = play(thread, delivered('u2', 700));
      expect(next.pending.map((item) => item.id)).toEqual(['u3']);
      expect(ids(next)).toEqual(['u1', 'a1', 'u2']);
      expect(next.messages[2]).toEqual({ id: 'u2', type: 'user', time: { created: 700 }, text: 'Et ensuite ?' });
    });

    it('session.inbox.delivered ne duplique pas un message que le fil contient déjà', () => {
      const thread = threadOf([user('u1', 10), user('u2', 30, 'Et ensuite ?')], { pending: [queued('u2', 'Et ensuite ?')] });
      const next = play(thread, delivered('u2', 700));
      expect(next.pending).toEqual([]);
      expect(next.messages).toBe(thread.messages);
    });

    it('session.inbox.delivered ignore une entrée absente de la file', () => {
      const thread = threadOf([user('u1', 10)], { pending: [queued('u2')] });
      expect(play(thread, delivered('u7', 700))).toBe(thread);
    });

    it('session.inbox.cancelled retire le message de la file sans toucher au fil', () => {
      const thread = threadOf([user('u1', 10)], { pending: [queued('u2'), queued('u3')] });
      const next = play(thread, cancelled('u2'));
      expect(next.pending.map((item) => item.id)).toEqual(['u3']);
      expect(next.messages).toBe(thread.messages);
    });

    it('session.inbox.cancelled ignore une entrée absente de la file', () => {
      const thread = threadOf([user('u1', 10)], { pending: [queued('u2')] });
      expect(play(thread, cancelled('u7'))).toBe(thread);
    });

    it('enchaîne mise en file, remise et réponse de l’agent', () => {
      const next = play(
        threadOf([user('u1', 10), assistant('a1', 20)]),
        enqueued('u2', USER_ENTRY, 600),
        delivered('u2', 700),
        stepStarted('a2', 800),
        textDelta('a2', 0, 'Ensuite…'),
      );
      expect(next.pending).toEqual([]);
      expect(ids(next)).toEqual(['u1', 'a1', 'u2', 'a2']);
      expect(outline(next, 'a2')).toEqual(['text:Ensuite…']);
    });
  });

  describe('horodatage', () => {
    it('se rabat sur « now » quand l’événement n’est pas daté', () => {
      const now = 123_456;
      const undated = [
        firstToken('a1'),
        reasoningStarted('a1', 0),
        reasoningEnded('a1', 0, 'Vu.'),
        toolInputStarted('a1', 't1', 'read'),
        toolCalled('a1', 't1', { path: 'src/app.ts' }),
        toolSuccess('a1', 't1'),
        compactionStarted(),
        enqueued('u2'),
        delivered('u2'),
      ];
      const thread = undated.reduce((current, item) => applyThreadEvent(current, item, now), threadOf());

      expect(assistantOf(thread, 'a1').time).toEqual({ created: now, firstToken: now });
      expect(assistantOf(thread, 'a1').content[0]).toMatchObject({ time: { created: now, completed: now } });
      expect(toolOf(thread, 'a1', 't1').time).toEqual({ created: now, ran: now, completed: now });
      expect(compactionOf(thread).time.created).toBe(now);
      expect(thread.messages.at(-1)).toMatchObject({ id: 'u2', type: 'user', time: { created: now } });
    });

    it('préfère la date de l’événement à « now »', () => {
      const thread = play(threadOf(), firstToken('a1', 7_000), toolInputStarted('a1', 't1', 'read', 7_500));
      expect(assistantOf(thread, 'a1').time).toEqual({ created: 7_000, firstToken: 7_000 });
      expect(toolOf(thread, 'a1', 't1').time.created).toBe(7_500);
    });
  });

  describe('invariants', () => {
    it('ne modifie jamais le fil reçu', () => {
      const thread = threadOf(
        [
          user('u1', 10),
          assistant('a1', 20, { content: [reasoningPart('Voyons.'), textPart('Bon'), toolPart('t1', RUNNING)] }),
        ],
        { pending: [queued('u2'), queued('u3')] },
      );
      const before = structuredClone(thread);
      play(
        thread,
        firstToken('a1', 7_000),
        textDelta('a1', 0, 'jour'),
        toolProgress('a1', 't1', { output: 'ligne 1' }),
        toolSuccess('a1', 't1', 8_000),
        retryScheduled('a1', 2, 12_000),
        stepEnded('a1', 9_000),
        compactionStarted(),
        compactionDelta('Résumé'),
        delivered('u2', 9_500),
        cancelled('u3'),
        enqueued('u4'),
        stepStarted('a2', 10_000),
        reasoningStarted('a2', 0),
        reasoningDelta('a2', 0, 'Encore'),
        stepFailed('a2', 11_000),
      );
      expect(thread).toEqual(before);
    });

    it('ne recrée que ce que l’événement touche', () => {
      const thread = threadOf([user('u1', 10), assistant('a1', 20), assistant('a2', 30, { content: [textPart('Bon')] })], {
        pending: [queued('u3')],
      });
      const next = play(thread, textDelta('a2', 0, 'jour'));
      expect(next).not.toBe(thread);
      expect(next.messages[0]).toBe(thread.messages[0]);
      expect(next.messages[1]).toBe(thread.messages[1]);
      expect(next.messages[2]).not.toBe(thread.messages[2]);
      expect(next.pending).toBe(thread.pending);
    });
  });
});

/** Types d'événements qui décrivent le contenu d'un fil : tous les autres le laissent intact. */
const THREAD_EVENT_TYPES: ServerEventType[] = [
  'session.step.started',
  'session.step.first-token',
  'session.step.ended',
  'session.step.failed',
  'session.retry.scheduled',
  'session.text.started',
  'session.text.delta',
  'session.text.ended',
  'session.reasoning.started',
  'session.reasoning.delta',
  'session.reasoning.ended',
  'session.tool.input.started',
  'session.tool.input.delta',
  'session.tool.input.ended',
  'session.tool.called',
  'session.tool.progress',
  'session.tool.success',
  'session.tool.failed',
  'session.compaction.started',
  'session.compaction.delta',
  'session.inbox.enqueued',
  'session.inbox.delivered',
  'session.inbox.cancelled',
];

/* ── Direct et relecture entremêlés ───────────────────────────────────────────────────── */

describe('direct et relecture entremêlés', () => {
  const u1 = user('u1', 10);

  it('le direct continue au même endroit quand la version locale est gardée', () => {
    let thread = play(threadOf([u1]), stepStarted('a1'), textStarted('a1', 0), textDelta('a1', 0, 'Bonjour tout le monde'));
    // La relecture est partie avant les derniers deltas : elle ne connaît qu'un bloc vide.
    thread = mergeTail(thread, pageOf(u1, assistant('a1', 1_000, { content: [textPart('')] })), null, LIMIT);
    thread = play(thread, textDelta('a1', 0, ' !'));
    expect(outline(thread, 'a1')).toEqual(['text:Bonjour tout le monde !']);
  });

  it('le direct continue au même endroit quand la version relue, de même disposition, l’emporte', () => {
    let thread = play(
      threadOf([u1]),
      stepStarted('a1'),
      reasoningStarted('a1', 0),
      reasoningDelta('a1', 0, 'Voyons'),
      textStarted('a1', 0),
      textDelta('a1', 0, 'Bon'),
    );
    const fetched = assistant('a1', 1_000, { content: [reasoningPart('Voyons voir.'), textPart('Bonjour à')] });
    thread = mergeTail(thread, pageOf(u1, fetched), null, LIMIT);
    thread = play(thread, textDelta('a1', 0, ' tous'));
    expect(outline(thread, 'a1')).toEqual(['reasoning:Voyons voir.', 'text:Bonjour à tous']);
  });

  it('garde le routage par ordinal quand la version relue, de même disposition, l’emporte', () => {
    // Certains fournisseurs ne closent réflexion et texte qu'en fin d'étape, l'outil déjà ouvert.
    let thread = play(
      threadOf([u1]),
      stepStarted('a1'),
      reasoningStarted('a1', 0, 1_100),
      reasoningDelta('a1', 0, 'Voyons'),
      textStarted('a1', 0),
      textDelta('a1', 0, 'Je regar'),
      toolInputStarted('a1', 't1', 'read'),
    );
    const fetched = assistant('a1', 1_000, {
      content: [reasoningPart('Voyons voir'), textPart('Je regarde'), toolPart('t1', STREAMING)],
    });
    thread = mergeTail(thread, pageOf(u1, fetched), null, LIMIT);
    expect(thread.messages[1]).toBe(fetched);

    // Aucun des deux blocs n'est le dernier : sans routage, chaque clôture en ouvrirait un autre
    // après l'outil, et le message afficherait deux fois sa réflexion et son texte.
    thread = play(thread, reasoningEnded('a1', 0, 'Voyons voir.', 4_000), textEnded('a1', 0, 'Je regarde.'));
    expect(outline(thread, 'a1')).toEqual(['reasoning:Voyons voir.', 'text:Je regarde.', 'tool:t1:streaming']);
  });

  it('oublie le routage quand la version relue a autant de blocs mais pas la même disposition', () => {
    // Flux rejoint pendant le deuxième texte (ordinal 1), puis une réflexion s'ouvre : deux blocs.
    let thread = play(threadOf([u1]), textDelta('a1', 1, 'wor'), reasoningDelta('a1', 1, 'Hmm'));
    expect(outline(thread, 'a1')).toEqual(['text:wor', 'reasoning:Hmm']);

    // La page, partie plus tôt mais plus lourde, en a deux aussi : le premier texte et l'outil.
    const fetched = assistant('a1', 1_000, { content: [textPart('Bonjour'), toolPart('t1', COMPLETED)] });
    thread = mergeTail(thread, pageOf(u1, fetched), null, LIMIT);
    expect(thread.messages[1]).toBe(fetched);

    // L'index relevé pour l'ordinal 1 y désigne le premier texte, qui ne doit plus bouger.
    thread = play(thread, textDelta('a1', 1, 'ld'));
    expect(outline(thread, 'a1')).toEqual(['text:Bonjour', 'tool:t1:completed', 'text:ld']);
    thread = play(thread, textEnded('a1', 1, 'world'));
    expect(outline(thread, 'a1')).toEqual(['text:Bonjour', 'tool:t1:completed', 'text:world']);
  });

  it('la version relue terminée clôt le message nourri par le direct', () => {
    let thread = play(threadOf([u1]), stepStarted('a1'), textStarted('a1', 0), textDelta('a1', 0, 'Bonjour à tous, voici'));
    const finished = assistant('a1', 1_000, {
      content: [textPart('Bonjour.')],
      finish: 'stop',
      time: { created: 1_000, completed: 2_000 },
    });
    thread = mergeTail(thread, pageOf(u1, finished), null, LIMIT);
    expect(thread.messages[1]).toBe(finished);
  });

  // Les deux chemins de `mergeTail` remplacent le message : celui où la page se raccorde au
  // fil (u1 déjà chargé) et celui où elle ne se raccorde à rien (fil prêt mais encore vide).
  it.each<[string, SessionMessage[]]>([
    ['raccordée', [u1]],
    ['sans raccord', []],
  ])('ne réécrit pas un bloc antérieur quand la relecture a remplacé un message créé à la volée (page %s)', (_label, loaded) => {
    // Flux rejoint pendant le deuxième bloc de texte (ordinal 1) d'un message encore
    // inconnu : le direct le crée à la volée avec ce seul bloc.
    let thread = play(threadOf(loaded), textDelta('a1', 1, 'wor'));
    expect(outline(thread, 'a1')).toEqual(['text:wor']);

    // La relecture REST apporte le message entier, pas encore terminé : texte, outil, texte.
    const fetched = assistant('a1', 1_000, { content: [textPart('Bonjour'), toolPart('t1', COMPLETED), textPart('wo')] });
    thread = mergeTail(thread, pageOf(u1, fetched), null, LIMIT);
    expect(ids(thread)).toEqual(['u1', 'a1']);
    expect(outline(thread, 'a1')).toEqual(['text:Bonjour', 'tool:t1:completed', 'text:wo']);

    // Le direct continue sur le même bloc : le premier, complet, ne doit plus bouger.
    thread = play(thread, textDelta('a1', 1, 'ld'));
    expect(outline(thread, 'a1')[0]).toBe('text:Bonjour');

    // La fin du bloc apporte son texte complet au bloc en cours, sans en ouvrir un de plus.
    thread = play(thread, textEnded('a1', 1, 'world'));
    expect(outline(thread, 'a1')).toEqual(['text:Bonjour', 'tool:t1:completed', 'text:world']);
  });

  it('continue de router par ordinal dans le message dont la version locale est gardée', () => {
    // Relecture typique en fin d'étape : a1 revient terminé et remplace sa version locale,
    // pendant que a2, que le direct nourrit déjà, écrit son texte sans avoir clos sa réflexion.
    let thread = play(
      threadOf([u1]),
      stepStarted('a1'),
      textStarted('a1', 0),
      textDelta('a1', 0, 'Fini.'),
      stepEnded('a1', 2_000),
      stepStarted('a2', 3_000),
      reasoningStarted('a2', 0, 3_100),
      reasoningDelta('a2', 0, 'Voyons'),
      textStarted('a2', 0),
      textDelta('a2', 0, 'Bon'),
    );
    const finished = assistant('a1', 1_000, {
      content: [textPart('Fini.')],
      finish: 'stop',
      time: { created: 1_000, completed: 2_000 },
    });
    // La page est partie avant les derniers deltas de a2 : sa version locale, plus avancée, reste.
    const behind = assistant('a2', 3_000, { content: [reasoningPart('Voy')] });
    thread = mergeTail(thread, pageOf(u1, finished, behind), null, LIMIT);
    expect(thread.messages[1]).toBe(finished);
    expect(outline(thread, 'a2')).toEqual(['reasoning:Voyons', 'text:Bon']);

    // La réflexion se clôt après coup : sans le routage mémorisé avant la relecture, son texte
    // final ouvrirait un troisième bloc au lieu de compléter le premier.
    thread = play(thread, reasoningEnded('a2', 0, 'Voyons voir.', 4_000), textDelta('a2', 0, 'jour'));
    expect(assistantOf(thread, 'a2').content).toEqual([
      { type: 'reasoning', text: 'Voyons voir.', time: { created: 3_100, completed: 4_000 } },
      { type: 'text', text: 'Bonjour' },
    ]);
  });
});

/* ── needsTailRefresh ─────────────────────────────────────────────────────────────────── */

describe('needsTailRefresh', () => {
  /** Événements qui créent ou finalisent des messages que le direct ne décrit pas en entier. */
  const refreshing: ServerEventType[] = [
    'session.step.ended',
    'session.step.failed',
    'session.execution.succeeded',
    'session.execution.failed',
    'session.execution.interrupted',
    'session.inbox.delivered',
    'session.shell.started',
    'session.shell.ended',
    'session.synthetic',
    'session.skill.activated',
    'session.compaction.ended',
    'session.compaction.failed',
    'session.agent.selected',
    'session.model.selected',
    'session.moved',
    'session.revert.staged',
    'session.revert.cleared',
    'session.revert.committed',
  ];

  it.each(refreshing)('demande une relecture du fil après %s', (type) => {
    expect(needsTailRefresh(sampleOf(type))).toBe(true);
  });

  it('n’en demande pas pour les autres événements', () => {
    const wanted = new Set(refreshing);
    const others = SAMPLES.filter((sample) => !wanted.has(sample.type));
    expect(others.length).toBeGreaterThan(0);
    for (const sample of others) expect(needsTailRefresh(sample), sample.type).toBe(false);
  });

  it('n’en demande pas pour un type d’événement inconnu du client', () => {
    expect(needsTailRefresh(looseEvent('session.futur.inconnu', { sessionID: SESSION }))).toBe(false);
  });
});

/* ── describeTool ─────────────────────────────────────────────────────────────────────── */

describe('describeTool', () => {
  it.each<[name: string, input: ToolInput, verb: string, target: string | undefined]>([
    ['shell', { command: 'npm test' }, 'exécute', 'npm test'],
    ['read', { path: 'src/app.ts' }, 'lit', 'src/app.ts'],
    ['edit', { path: 'src/app.ts', oldText: 'a', newText: 'b' }, 'modifie', 'src/app.ts'],
    ['write', { path: 'notes.md', content: 'Bonjour' }, 'écrit', 'notes.md'],
    ['patch', { patch: '*** Begin Patch' }, 'applique un correctif', undefined],
    ['grep', { pattern: 'TODO', path: 'src' }, 'cherche', 'TODO'],
    ['glob', { pattern: '**/*.ts' }, 'liste', '**/*.ts'],
    ['webfetch', { url: 'https://example.com/doc' }, 'consulte', 'https://example.com/doc'],
    ['websearch', { query: 'minuteurs simulés' }, 'cherche sur le web', 'minuteurs simulés'],
    ['execute', { code: '1 + 1' }, 'exécute du code', undefined],
    ['skill', { id: 'pdf' }, 'charge la compétence', 'pdf'],
    ['subagent', { description: 'Explorer le dépôt', agent: 'explore' }, 'délègue', 'Explorer le dépôt'],
    ['question', { title: 'Continuer ?' }, 'pose une question', undefined],
  ])('décrit l’outil « %s »', (name, input, verb, target) => {
    const described = describeTool(name, input);
    expect(described.verb).toBe(verb);
    expect(described.target).toBe(target);
  });

  it('nomme tel quel un outil inconnu', () => {
    expect(describeTool('mcp__docs__search', { query: 'thème' })).toEqual({ verb: 'utilise', target: 'mcp__docs__search' });
  });

  it('ne garde que la première ligne d’une commande', () => {
    expect(describeTool('shell', { command: 'git status\ngit diff --stat' }).target).toBe('git status');
    expect(describeTool('shell', { command: '\n\n  npm run build\nnpm test' }).target).toBe('npm run build');
  });

  it('tronque une commande trop longue à 80 caractères, points de suspension compris', () => {
    const target = describeTool('shell', { command: 'x'.repeat(200) }).target;
    expect(target).toBe(`${'x'.repeat(79)}…`);
    expect(target).toHaveLength(80);
  });

  it('laisse entière une commande de 80 caractères tout juste', () => {
    expect(describeTool('shell', { command: 'y'.repeat(80) }).target).toBe('y'.repeat(80));
  });

  it('ne donne pas de cible à « shell » sans commande exploitable', () => {
    const inputs: ToolInput[] = [{}, { command: '' }, { command: '   \n ' }, { command: 42 }];
    for (const input of inputs) expect(describeTool('shell', input).target, JSON.stringify(input)).toBeUndefined();
  });

  it('ignore des arguments encore en cours de rédaction ou absents', () => {
    expect(describeTool('read', '{"path":"src/ap')).toEqual({ verb: 'lit' });
    expect(describeTool('shell', '{"command":"npm te')).toEqual({ verb: 'exécute' });
    expect(describeTool('read', undefined)).toEqual({ verb: 'lit' });
    expect(describeTool('mcp__docs__search', undefined)).toEqual({ verb: 'utilise', target: 'mcp__docs__search' });
  });

  it('ignore un champ vide ou qui n’est pas du texte', () => {
    expect(describeTool('read', { path: '' }).target).toBeUndefined();
    expect(describeTool('read', { path: 42 }).target).toBeUndefined();
    expect(describeTool('grep', { pattern: null }).target).toBeUndefined();
    expect(describeTool('webfetch', { url: ['https://example.com'] }).target).toBeUndefined();
  });

  it('se rabat sur l’agent quand « subagent » n’a pas de description', () => {
    expect(describeTool('subagent', { agent: 'explore' })).toEqual({ verb: 'délègue', target: 'explore' });
    expect(describeTool('subagent', { description: '', agent: 'explore' }).target).toBe('explore');
    expect(describeTool('subagent', {}).target).toBeUndefined();
  });

  it('ne modifie pas les arguments reçus', () => {
    const input = deepFreeze<ToolInput>({ command: 'npm test\nnpm run lint', env: { CI: '1' } });
    expect(describeTool('shell', input).target).toBe('npm test');
  });
});

/* ── nextActivity ─────────────────────────────────────────────────────────────────────── */

describe('nextActivity', () => {
  interface Transition {
    on: ServerEvent;
    expected: Omit<Activity, 'since'>;
  }

  const thinking: Transition['expected'] = { mood: 'thinking', label: 'réfléchit' };
  const writing: Transition['expected'] = { mood: 'writing', label: 'écrit' };

  const transitions: Transition[] = [
    { on: sampleOf('session.execution.started'), expected: thinking },
    { on: stepStarted('a1'), expected: thinking },
    { on: reasoningStarted('a1', 0), expected: thinking },
    { on: reasoningDelta('a1', 0, 'Voyons'), expected: thinking },
    { on: toolSuccess('a1', 't1'), expected: thinking },
    { on: toolFailed('a1', 't1'), expected: thinking },
    { on: sampleOf('permission.replied'), expected: thinking },
    { on: sampleOf('form.replied'), expected: thinking },
    { on: sampleOf('form.cancelled'), expected: thinking },
    { on: textStarted('a1', 0), expected: writing },
    { on: textDelta('a1', 0, 'Bon'), expected: writing },
    { on: toolInputStarted('a1', 't1', 'grep'), expected: { mood: 'working', label: 'prépare', detail: 'grep' } },
    { on: sampleOf('session.shell.started'), expected: { mood: 'working', label: 'exécute une commande' } },
    { on: compactionStarted(), expected: { mood: 'working', label: 'compacte le contexte' } },
    { on: retryScheduled('a1', 3, 12_000), expected: { mood: 'waiting', label: 'nouvelle tentative', detail: 'essai 3' } },
    { on: sampleOf('permission.asked'), expected: { mood: 'waiting', label: 'attend votre accord', detail: 'shell' } },
    { on: sampleOf('form.created'), expected: { mood: 'waiting', label: 'attend votre réponse' } },
    { on: sampleOf('session.execution.succeeded'), expected: { mood: 'done', label: 'a terminé' } },
    {
      on: executionFailed('Quota dépassé'),
      expected: { mood: 'error', label: 'a rencontré une erreur', detail: 'Quota dépassé' },
    },
    { on: sampleOf('session.execution.interrupted'), expected: { mood: 'idle', label: 'interrompu' } },
  ];

  it.each(transitions)('$on.type → « $expected.label »', ({ on, expected }) => {
    expect(nextActivity(undefined, on, NOW)).toEqual({ ...expected, since: NOW });
  });

  it.each(transitions)('$on.type remplace une activité différente, datée de « now »', ({ on, expected }) => {
    const previous: Activity = deepFreeze({ mood: 'sleeping', label: 'dort', detail: 'depuis longtemps', since: 1 });
    const next = nextActivity(previous, on, NOW);
    expect(next).not.toBe(previous);
    expect(next).toEqual({ ...expected, since: NOW });
  });

  it.each(transitions)('$on.type rend le même objet quand l’activité ne change pas', ({ on, expected }) => {
    const previous: Activity = deepFreeze({ ...expected, since: 1 });
    expect(nextActivity(previous, on, NOW)).toBe(previous);
  });

  it('repart de « now » quand seul le détail change', () => {
    const previous: Activity = deepFreeze({ mood: 'working', label: 'prépare', detail: 'read', since: 1 });
    const next = nextActivity(previous, toolInputStarted('a1', 't2', 'grep'), NOW);
    expect(next).toEqual({ mood: 'working', label: 'prépare', detail: 'grep', since: NOW });
  });

  it('date l’activité avec « now », pas avec la date de l’événement', () => {
    expect(nextActivity(undefined, textDelta('a1', 0, 'Bon', 5_000), NOW)?.since).toBe(NOW);
  });

  it('ne garde que la première ligne du message d’erreur, tronquée à 80 caractères', () => {
    const multiline = nextActivity(undefined, executionFailed('Quota dépassé\nRéessayez plus tard.'), NOW);
    expect(multiline?.detail).toBe('Quota dépassé');
    const long = nextActivity(undefined, executionFailed('e'.repeat(200)), NOW);
    expect(long?.detail).toBe(`${'e'.repeat(79)}…`);
  });

  describe('session.tool.called', () => {
    it('nomme l’outil grâce au callback, interrogé avec le message et l’appel visés', () => {
      const toolName = vi.fn<(messageID: MessageID, toolID: string) => string | undefined>(() => 'read');
      const next = nextActivity(IDLE, toolCalled('a1', 't1', { path: 'src/app.ts' }), NOW, toolName);
      expect(next).toEqual({ mood: 'working', label: 'lit', detail: 'src/app.ts', since: NOW });
      expect(toolName).toHaveBeenCalledTimes(1);
      expect(toolName).toHaveBeenCalledWith('a1', 't1');
    });

    it('se rabat sur l’outil de l’activité « prépare » précédente quand le callback ne sait pas', () => {
      const previous: Activity = deepFreeze({ mood: 'working', label: 'prépare', detail: 'shell', since: 1 });
      const next = nextActivity(previous, toolCalled('a1', 't1', { command: 'npm test' }), NOW, () => undefined);
      expect(next).toEqual({ mood: 'working', label: 'exécute', detail: 'npm test', since: NOW });
    });

    it('fait de même sans callback', () => {
      const previous: Activity = deepFreeze({ mood: 'working', label: 'prépare', detail: 'grep', since: 1 });
      const next = nextActivity(previous, toolCalled('a1', 't1', { pattern: 'TODO' }), NOW);
      expect(next).toEqual({ mood: 'working', label: 'cherche', detail: 'TODO', since: NOW });
    });

    it('préfère le nom donné par le callback à celui de l’activité précédente', () => {
      const previous: Activity = deepFreeze({ mood: 'working', label: 'prépare', detail: 'shell', since: 1 });
      const next = nextActivity(previous, toolCalled('a1', 't1', { path: 'src/app.ts' }), NOW, () => 'edit');
      expect(next).toEqual({ mood: 'working', label: 'modifie', detail: 'src/app.ts', since: NOW });
    });

    it('ne prend pas pour nom d’outil le détail d’une autre activité', () => {
      const previous: Activity = deepFreeze({ mood: 'waiting', label: 'attend votre accord', detail: 'shell', since: 1 });
      const next = nextActivity(previous, toolCalled('a1', 't1', { command: 'npm test' }), NOW);
      expect(next).toEqual({ mood: 'working', label: 'utilise', detail: PLACEHOLDER_TOOL, since: NOW });
    });

    it('décrit un outil anonyme quand rien ne permet de le nommer', () => {
      const next = nextActivity(undefined, toolCalled('a1', 't1', { path: 'src/app.ts' }), NOW);
      expect(next).toEqual({ mood: 'working', label: 'utilise', detail: PLACEHOLDER_TOOL, since: NOW });
    });

    it('rend le même objet quand le même outil vise de nouveau la même cible', () => {
      const first = nextActivity(undefined, toolCalled('a1', 't1', { path: 'src/app.ts' }), 1, () => 'read');
      const second = nextActivity(first, toolCalled('a1', 't2', { path: 'src/app.ts' }), NOW, () => 'read');
      expect(second).toBe(first);
      expect(second?.since).toBe(1);
    });

    it('repart de « now » quand la cible change', () => {
      const first = nextActivity(undefined, toolCalled('a1', 't1', { path: 'src/app.ts' }), 1, () => 'read');
      const second = nextActivity(first, toolCalled('a1', 't2', { path: 'src/main.ts' }), NOW, () => 'read');
      expect(second).toEqual({ mood: 'working', label: 'lit', detail: 'src/main.ts', since: NOW });
    });
  });

  it('rend undefined pour un événement qui ne dit rien de l’activité', () => {
    const telling = new Set<ServerEventType>([...transitions.map(({ on }) => on.type), 'session.tool.called']);
    const neutral = SAMPLES.filter((sample) => !telling.has(sample.type));
    expect(neutral.length).toBeGreaterThan(0);
    const previous: Activity = deepFreeze({ mood: 'writing', label: 'écrit', since: 1 });
    for (const sample of neutral) {
      expect(nextActivity(previous, sample, NOW), sample.type).toBeUndefined();
      expect(nextActivity(undefined, sample, NOW), sample.type).toBeUndefined();
    }
  });

  it('rend undefined pour un type d’événement inconnu du client', () => {
    expect(nextActivity(IDLE, looseEvent('session.futur.inconnu', { sessionID: SESSION }), NOW)).toBeUndefined();
  });

  it('expose une activité « au repos » par défaut', () => {
    expect(IDLE).toEqual({ mood: 'idle', label: 'au repos', since: 0 });
  });
});
