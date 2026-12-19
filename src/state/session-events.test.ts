/**
 * Tests de `session-events.ts` : ce qu'un lot d'événements du serveur fait à l'état des
 * sessions, et les effets (relectures par l'API) qu'il demande au store d'exécuter.
 *
 * Les états d'entrée sont gelés en profondeur : en mode strict, toute écriture sur un objet
 * gelé lève, si bien qu'une mutation accidentelle fait échouer le test qui la provoque.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  AssistantMessage,
  AssistantPart,
  FormInfo,
  ModelRef,
  PermissionRequest,
  Project,
  ServerEvent,
  SessionID,
  SessionInfo,
  StructuredError,
  TokenUsage,
} from '@/api/types';
import {
  applyEvents,
  dropSession,
  emptySlices,
  eventSessionID,
  sortOrder,
  without,
  type SessionSlices,
} from '@/state/session-events';
import { describeTool, emptyThread, type Activity, type Mood } from '@/state/session-reducer';

/* ── Fabriques ────────────────────────────────────────────────────────────────────────── */

/** « Maintenant » fixe passé à `applyEvents` : aucune assertion ne dépend de l'heure réelle. */
const NOW = 10_000;

const MODEL: ModelRef = { id: 'modele-test', providerID: 'fournisseur-test' };

const FAILURE: StructuredError = { type: 'provider', message: 'Quota dépassé\nRéessayez plus tard.' };

function tokenUsage(input = 0, output = 0): TokenUsage {
  return { input, output, reasoning: 0, cache: { read: 0, write: 0 } };
}

/** Session racine, non archivée, dont la dernière activité date de `updated`. */
function session(id: SessionID, updated: number, extra: Partial<SessionInfo> = {}): SessionInfo {
  return {
    id,
    projectID: 'prj_test',
    cost: 0,
    tokens: tokenUsage(),
    time: { created: 1, updated },
    title: `Titre de ${id}`,
    location: { directory: '/travail/projet' },
    ...extra,
  };
}

function sessionsByID(...list: SessionInfo[]): Record<SessionID, SessionInfo> {
  const record: Record<SessionID, SessionInfo> = {};
  for (const item of list) record[item.id] = item;
  return record;
}

function slices(overrides: Partial<SessionSlices> = {}): SessionSlices {
  return { ...emptySlices(), ...overrides };
}

function permission(id: string, sessionID: SessionID, extra: Partial<PermissionRequest> = {}): PermissionRequest {
  return { id, sessionID, action: 'shell', resources: ['npm test'], ...extra };
}

function form(id: string, sessionID: SessionID): FormInfo {
  return { id, sessionID, title: 'Une question', fields: [{ key: 'choix', type: 'boolean' }] };
}

function assistant(id: string, content: AssistantPart[] = []): AssistantMessage {
  return { id, type: 'assistant', time: { created: 10 }, agent: 'build', model: MODEL, content };
}

function project(): Project {
  return { id: 'prj_test', canonical: '/travail/projet', time: { created: 1, updated: 2, active: 3 }, sandboxes: [] };
}

function activity(mood: Mood, label: string, since: number): Activity {
  return { mood, label, since };
}

/** Chaque variante de `ServerEvent` sans son identifiant : l'union reste discriminée par `type`. */
type WithoutID<E> = E extends unknown ? Omit<E, 'id'> : never;

let eventCount = 0;

/** Construit un événement typé ; l'identifiant, sans rôle dans cette logique, est généré. */
function event(init: WithoutID<ServerEvent>): ServerEvent {
  eventCount += 1;
  return { id: `evt_${eventCount}`, ...init };
}

function started(sessionID: SessionID): ServerEvent {
  return event({ type: 'session.execution.started', data: { sessionID } });
}

function succeeded(sessionID: SessionID): ServerEvent {
  return event({ type: 'session.execution.succeeded', data: { sessionID } });
}

function renamed(sessionID: SessionID, title: string): ServerEvent {
  return event({ type: 'session.renamed', data: { sessionID, title } });
}

function textDelta(sessionID: SessionID, delta: string, assistantMessageID = 'msg_1'): ServerEvent {
  return event({ type: 'session.text.delta', data: { sessionID, assistantMessageID, ordinal: 0, delta } });
}

function permissionAsked(request: PermissionRequest): ServerEvent {
  return event({ type: 'permission.asked', data: request });
}

function permissionReplied(sessionID: SessionID, requestID: string): ServerEvent {
  return event({ type: 'permission.replied', data: { sessionID, requestID, reply: 'once' } });
}

function formCreated(info: FormInfo): ServerEvent {
  return event({ type: 'form.created', data: { form: info } });
}

/** Gèle `value` et tout ce qu'il contient, pour qu'une mutation de l'entrée lève. */
function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null) {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

/** Tranches de l'état, déduites de l'état vide pour suivre les ajouts futurs. */
const SLICE_KEYS = Object.keys(emptySlices()) as (keyof SessionSlices)[];

/** Noms des tranches où la session `id` apparaît encore. */
function slicesMentioning(state: SessionSlices, id: SessionID): string[] {
  return SLICE_KEYS.filter((key) => {
    const slice = state[key];
    if (slice === null) return false;
    if (typeof slice === 'string') return slice === id;
    if (Array.isArray(slice)) return slice.includes(id);
    return id in slice;
  });
}

/**
 * État témoin : trois sessions racines (`ses_a` la plus récente, `ses_c` la plus ancienne) ;
 * `ses_a` et `ses_b` apparaissent dans toutes les tranches, `ses_c` seulement dans la liste.
 */
function populatedState(activeID: SessionID | null = null): SessionSlices {
  return {
    sessions: sessionsByID(session('ses_a', 300), session('ses_b', 200), session('ses_c', 100)),
    order: ['ses_a', 'ses_b', 'ses_c'],
    activeID,
    threads: { ses_a: emptyThread('ready'), ses_b: emptyThread('ready') },
    busy: { ses_a: true, ses_b: true },
    activity: { ses_a: activity('working', 'lit', 50), ses_b: activity('working', 'cherche', 60) },
    permissions: { ses_a: [permission('per_a', 'ses_a')], ses_b: [permission('per_b', 'ses_b')] },
    forms: { ses_a: [form('frm_a', 'ses_a')], ses_b: [form('frm_b', 'ses_b')] },
    unread: { ses_a: true, ses_b: true },
  };
}

/**
 * Un événement de chaque type du protocole, dans un ordre plausible, pour la session donnée.
 * Seuls manquent `session.deleted` et `session.archived`, qui effaceraient le résultat des
 * autres : les tests les ajoutent eux-mêmes là où ils en ont besoin.
 */
function oneOfEach(sessionID: SessionID): ServerEvent[] {
  const step = { sessionID, assistantMessageID: `msg_${sessionID}` };
  return [
    event({ type: 'server.connected', data: {} }),
    event({ type: 'session.created', data: { sessionID, projectID: 'prj_test', location: { directory: '/travail/projet' } } }),
    renamed(sessionID, 'Titre revu'),
    event({ type: 'session.unarchived', data: { sessionID } }),
    event({ type: 'session.moved', data: { sessionID, location: { directory: '/travail/ailleurs' }, projectID: 'prj_autre' } }),
    event({ type: 'session.forked', data: { sessionID, parentID: 'ses_parent' } }),
    event({ type: 'session.agent.selected', data: { sessionID, agent: 'plan', previous: 'build' } }),
    event({ type: 'session.model.selected', data: { sessionID, model: MODEL } }),
    event({ type: 'session.usage.updated', data: { sessionID, cost: 0.75, tokens: tokenUsage(900, 120) } }),
    event({
      type: 'session.inbox.enqueued',
      data: { sessionID, inboxID: 'msg_file_1', item: { type: 'user', payload: { text: 'Premier' }, delivery: 'queue' } },
    }),
    event({
      type: 'session.inbox.enqueued',
      data: { sessionID, inboxID: 'msg_file_2', item: { type: 'user', payload: { text: 'Second' }, delivery: 'steer' } },
    }),
    event({ type: 'session.inbox.delivered', data: { sessionID, inboxID: 'msg_file_1' } }),
    event({ type: 'session.inbox.cancelled', data: { sessionID, inboxID: 'msg_file_2' } }),
    started(sessionID),
    event({ type: 'session.step.started', data: { ...step, agent: 'build', model: MODEL, started: 500 } }),
    event({ type: 'session.step.first-token', data: step }),
    event({ type: 'session.reasoning.started', data: { ...step, ordinal: 0 } }),
    event({ type: 'session.reasoning.delta', data: { ...step, ordinal: 0, delta: 'Voyons' } }),
    event({ type: 'session.reasoning.ended', data: { ...step, ordinal: 0, text: 'Voyons voir.' } }),
    event({ type: 'session.text.started', data: { ...step, ordinal: 0 } }),
    event({ type: 'session.text.delta', data: { ...step, ordinal: 0, delta: 'Bon' } }),
    event({ type: 'session.text.ended', data: { ...step, ordinal: 0, text: 'Bonjour' } }),
    event({ type: 'session.tool.input.started', data: { ...step, id: 'outil_1', name: 'read' } }),
    event({ type: 'session.tool.input.delta', data: { ...step, id: 'outil_1', delta: '{"path":' } }),
    event({ type: 'session.tool.input.ended', data: { ...step, id: 'outil_1', text: '{"path":"src/app.ts"}' } }),
    event({ type: 'session.tool.called', data: { ...step, id: 'outil_1', input: { path: 'src/app.ts' }, executed: false } }),
    event({ type: 'session.tool.progress', data: { ...step, id: 'outil_1', metadata: { lignes: 12 } } }),
    event({
      type: 'session.tool.success',
      data: { ...step, id: 'outil_1', content: [{ type: 'text', text: 'contenu' }], executed: true },
    }),
    event({ type: 'session.tool.input.started', data: { ...step, id: 'outil_2', name: 'shell' } }),
    event({ type: 'session.tool.called', data: { ...step, id: 'outil_2', input: { command: 'npm test' }, executed: false } }),
    permissionAsked(permission('per_lot', sessionID)),
    permissionReplied(sessionID, 'per_lot'),
    event({ type: 'session.tool.failed', data: { ...step, id: 'outil_2', error: FAILURE, executed: true } }),
    formCreated(form('frm_lot_1', sessionID)),
    event({ type: 'form.replied', data: { id: 'frm_lot_1', sessionID, answer: { choix: true } } }),
    formCreated(form('frm_lot_2', sessionID)),
    event({ type: 'form.cancelled', data: { id: 'frm_lot_2', sessionID } }),
    event({ type: 'session.retry.scheduled', data: { ...step, attempt: 2, at: 9_000, error: FAILURE } }),
    event({ type: 'session.step.ended', data: { ...step, finish: 'stop', cost: 0.1, tokens: tokenUsage(10, 5) } }),
    event({ type: 'session.step.failed', data: { ...step, error: FAILURE } }),
    event({ type: 'session.shell.started', data: { sessionID } }),
    event({ type: 'session.shell.ended', data: { sessionID } }),
    event({ type: 'session.synthetic', data: { sessionID } }),
    event({ type: 'session.skill.activated', data: { sessionID } }),
    event({ type: 'session.compaction.started', data: { sessionID, reason: 'auto' } }),
    event({ type: 'session.compaction.delta', data: { sessionID, text: 'Résumé' } }),
    event({ type: 'session.compaction.ended', data: { sessionID, reason: 'auto', text: 'Résumé complet' } }),
    event({ type: 'session.compaction.failed', data: { sessionID } }),
    event({ type: 'session.revert.staged', data: { sessionID } }),
    event({ type: 'session.revert.cleared', data: { sessionID } }),
    event({ type: 'session.revert.committed', data: { sessionID } }),
    succeeded(sessionID),
    event({ type: 'session.execution.failed', data: { sessionID, error: FAILURE } }),
    event({ type: 'session.execution.interrupted', data: { sessionID, reason: 'user' } }),
    event({ type: 'filesystem.changed', data: { file: 'src/app.ts', event: 'change' } }),
    event({ type: 'vcs.branch.updated', data: { branch: 'main' } }),
    event({ type: 'project.updated', data: project() }),
    event({ type: 'mcp.status.changed', data: { server: 'docs' } }),
    event({ type: 'installation.update-available', data: { version: '2.5.0' } }),
    event({ type: 'model.updated', data: {} }),
    event({ type: 'provider.updated', data: {} }),
    event({ type: 'agent.updated', data: {} }),
    event({ type: 'command.updated', data: {} }),
    event({ type: 'config.updated', data: {} }),
  ];
}

/* ── emptySlices ──────────────────────────────────────────────────────────────────────── */

describe('emptySlices', () => {
  it('décrit un état sans session, sans fil et sans session ouverte', () => {
    expect(emptySlices()).toEqual({
      sessions: {},
      order: [],
      activeID: null,
      threads: {},
      busy: {},
      activity: {},
      permissions: {},
      forms: {},
      unread: {},
    });
  });

  it('renvoie des tranches neuves à chaque appel', () => {
    const first = emptySlices();
    const second = emptySlices();

    // Un conteneur partagé ferait fuir les données d'un état vers l'autre.
    for (const key of SLICE_KEYS) {
      if (first[key] !== null) expect(second[key], key).not.toBe(first[key]);
    }
  });
});

/* ── sortOrder ────────────────────────────────────────────────────────────────────────── */

describe('sortOrder', () => {
  it('renvoie une liste vide quand aucune session n’est connue', () => {
    expect(sortOrder({})).toEqual([]);
  });

  it('classe les sessions de la plus récemment active à la plus ancienne', () => {
    const sessions = sessionsByID(session('ses_ancienne', 100), session('ses_recente', 300), session('ses_milieu', 200));

    expect(sortOrder(sessions)).toEqual(['ses_recente', 'ses_milieu', 'ses_ancienne']);
  });

  it('compare les dates comme des nombres, quel que soit leur nombre de chiffres', () => {
    const sessions = sessionsByID(session('ses_999', 999), session('ses_10000', 10_000), session('ses_1000', 1_000));

    expect(sortOrder(sessions)).toEqual(['ses_10000', 'ses_1000', 'ses_999']);
  });

  it('trie sur time.updated et non sur la date de création', () => {
    const sessions = sessionsByID(
      session('ses_creee_tard', 100, { time: { created: 900, updated: 100 } }),
      session('ses_creee_tot', 500, { time: { created: 10, updated: 500 } }),
    );

    expect(sortOrder(sessions)).toEqual(['ses_creee_tot', 'ses_creee_tard']);
  });

  it('écarte les sous-sessions, même plus récentes que leur parent', () => {
    const sessions = sessionsByID(session('ses_racine', 100), session('ses_enfant', 900, { parentID: 'ses_racine' }));

    expect(sortOrder(sessions)).toEqual(['ses_racine']);
  });

  it('écarte les sessions archivées', () => {
    const sessions = sessionsByID(
      session('ses_visible', 100),
      session('ses_archivee', 900, { time: { created: 1, updated: 900, archived: 950 } }),
    );

    expect(sortOrder(sessions)).toEqual(['ses_visible']);
  });

  it('renvoie une liste vide quand il ne reste que des sous-sessions et des archives', () => {
    const sessions = sessionsByID(
      session('ses_enfant', 300, { parentID: 'ses_disparue' }),
      session('ses_archivee', 200, { time: { created: 1, updated: 200, archived: 250 } }),
    );

    expect(sortOrder(sessions)).toEqual([]);
  });

  it('garde toutes les sessions à égalité de date, dans un ordre reproductible', () => {
    const sessions = sessionsByID(session('ses_x', 100), session('ses_y', 100), session('ses_z', 200));

    const order = sortOrder(sessions);

    expect(order[0]).toBe('ses_z');
    expect([...order].sort()).toEqual(['ses_x', 'ses_y', 'ses_z']);
    expect(sortOrder(sessions)).toEqual(order);
  });

  it('ne modifie pas le dictionnaire reçu', () => {
    const sessions = deepFreeze(sessionsByID(session('ses_b', 100), session('ses_a', 300)));

    expect(sortOrder(sessions)).toEqual(['ses_a', 'ses_b']);
    expect(Object.keys(sessions)).toEqual(['ses_b', 'ses_a']);
  });
});

/* ── without ──────────────────────────────────────────────────────────────────────────── */

describe('without', () => {
  it('renvoie le même objet quand la clé est absente', () => {
    const record = deepFreeze({ a: 1, b: 2 });

    expect(without(record, 'c')).toBe(record);
  });

  it('renvoie le même objet vide quand il n’y a rien à retirer', () => {
    const record: Record<string, number> = {};

    expect(without(record, 'a')).toBe(record);
  });

  it('renvoie une copie sans la clé et laisse l’original intact', () => {
    const record = deepFreeze({ a: 1, b: 2 });

    const next = without(record, 'a');

    expect(next).toEqual({ b: 2 });
    expect(next).not.toBe(record);
    expect(record).toEqual({ a: 1, b: 2 });
  });

  it('garde telles quelles les valeurs des autres clés', () => {
    const kept = { nested: true };
    const record = { a: { nested: false }, b: kept };

    expect(without(record, 'a').b).toBe(kept);
  });

  it.each<[string, Record<string, unknown>]>([
    ['zéro', { a: 0, b: 1 }],
    ['chaîne vide', { a: '', b: 1 }],
    ['false', { a: false, b: 1 }],
    ['undefined', { a: undefined, b: 1 }],
  ])('retire aussi une clé dont la valeur est « fausse » (%s)', (_label, record) => {
    // C'est la présence de la clé qui compte, pas la valeur qu'elle porte.
    const next = without(record, 'a');

    expect(Object.keys(next)).toEqual(['b']);
  });

  it('renvoie un objet vide quand on retire la seule clé', () => {
    expect(without({ a: 1 }, 'a')).toEqual({});
  });
});

/* ── eventSessionID ───────────────────────────────────────────────────────────────────── */

describe('eventSessionID', () => {
  it.each<[string, ServerEvent]>([
    [
      'session.created',
      event({ type: 'session.created', data: { sessionID: 'ses_a', projectID: 'prj_test', location: { directory: '/travail' } } }),
    ],
    ['session.deleted', event({ type: 'session.deleted', data: { sessionID: 'ses_a' } })],
    ['session.execution.started', started('ses_a')],
    ['session.text.delta', textDelta('ses_a', 'Bonjour')],
    ['permission.asked', permissionAsked(permission('per_1', 'ses_a'))],
    ['permission.replied', permissionReplied('ses_a', 'per_1')],
    ['form.replied', event({ type: 'form.replied', data: { id: 'frm_1', sessionID: 'ses_a', answer: { choix: true } } })],
    ['form.cancelled', event({ type: 'form.cancelled', data: { id: 'frm_1', sessionID: 'ses_a' } })],
  ])('lit la session d’un événement %s', (_type, input) => {
    expect(eventSessionID(input)).toBe('ses_a');
  });

  it('lit la session d’un form.created dans le formulaire qu’il transporte', () => {
    expect(eventSessionID(formCreated(form('frm_1', 'ses_du_formulaire')))).toBe('ses_du_formulaire');
  });

  it.each<[string, ServerEvent]>([
    ['server.connected sans données', event({ type: 'server.connected', data: undefined })],
    ['server.connected aux données nulles', event({ type: 'server.connected', data: null })],
    ['server.connected aux données vides', event({ type: 'server.connected', data: {} })],
    ['filesystem.changed', event({ type: 'filesystem.changed', data: { file: 'src/app.ts', event: 'add' } })],
    ['vcs.branch.updated', event({ type: 'vcs.branch.updated', data: { branch: 'main' } })],
    ['project.updated', event({ type: 'project.updated', data: project() })],
    ['mcp.status.changed', event({ type: 'mcp.status.changed', data: { server: 'docs' } })],
    ['installation.update-available', event({ type: 'installation.update-available', data: { version: '2.5.0' } })],
    ['config.updated', event({ type: 'config.updated', data: {} })],
  ])('ne trouve aucune session dans %s', (_label, input) => {
    expect(eventSessionID(input)).toBeUndefined();
  });

  it.each<[string, unknown]>([
    ['un nombre', { sessionID: 42 }],
    ['null', { sessionID: null }],
    ['un objet', { sessionID: { id: 'ses_a' } }],
  ])('ignore un sessionID qui n’est pas une chaîne (%s)', (_label, data) => {
    expect(eventSessionID(event({ type: 'server.connected', data }))).toBeUndefined();
  });

  it('ne confond pas des données qui ne sont pas un objet avec une session', () => {
    expect(eventSessionID(event({ type: 'server.connected', data: 'ses_a' }))).toBeUndefined();
  });
});

/* ── dropSession ──────────────────────────────────────────────────────────────────────── */

describe('dropSession', () => {
  it('retire la session de toutes les tranches', () => {
    const state = deepFreeze(populatedState('ses_a'));

    const next = dropSession(state, 'ses_a');

    expect(slicesMentioning(state, 'ses_a')).toEqual(SLICE_KEYS);
    expect(slicesMentioning(next, 'ses_a')).toEqual([]);
  });

  it('recalcule l’ordre d’affichage sans la session retirée', () => {
    const next = dropSession(deepFreeze(populatedState()), 'ses_b');

    expect(next.order).toEqual(['ses_a', 'ses_c']);
  });

  it('remet activeID à null quand la session ouverte disparaît', () => {
    const next = dropSession(deepFreeze(populatedState('ses_a')), 'ses_a');

    expect(next.activeID).toBeNull();
  });

  it('garde la session ouverte quand c’est une autre qui disparaît', () => {
    const next = dropSession(deepFreeze(populatedState('ses_b')), 'ses_a');

    expect(next.activeID).toBe('ses_b');
  });

  it('ne touche pas aux données des autres sessions', () => {
    const state = deepFreeze(populatedState('ses_b'));

    const next = dropSession(state, 'ses_a');

    expect(slicesMentioning(next, 'ses_b')).toEqual(SLICE_KEYS);
    expect(next.sessions.ses_b).toBe(state.sessions.ses_b);
    expect(next.sessions.ses_c).toBe(state.sessions.ses_c);
    expect(next.threads.ses_b).toBe(state.threads.ses_b);
    expect(next.activity.ses_b).toBe(state.activity.ses_b);
    expect(next.permissions.ses_b).toBe(state.permissions.ses_b);
    expect(next.forms.ses_b).toBe(state.forms.ses_b);
  });

  it('renvoie le même état quand il n’y a rien à oublier', () => {
    // Le store passe ce résultat tel quel à `set` : le même objet n'y réveille aucun abonné.
    const state = deepFreeze(populatedState('ses_a'));

    expect(dropSession(state, 'ses_inconnue')).toBe(state);
  });

  it('nettoie les tranches annexes d’une session absente de la liste', () => {
    // Une session peut être occupée ou en attente avant même d'avoir été relue par l'API.
    const state = deepFreeze(
      slices({
        sessions: sessionsByID(session('ses_a', 300)),
        order: ['ses_a'],
        activeID: 'ses_fantome',
        busy: { ses_fantome: true },
        activity: { ses_fantome: activity('thinking', 'réfléchit', 50) },
        permissions: { ses_fantome: [permission('per_1', 'ses_fantome')] },
      }),
    );

    const next = dropSession(state, 'ses_fantome');

    expect(slicesMentioning(next, 'ses_fantome')).toEqual([]);
    expect(next.sessions).toBe(state.sessions);
    expect(next.order).toBe(state.order);
  });

  it('retire une sous-session sans changer l’ordre affiché', () => {
    const state = deepFreeze(
      slices({
        sessions: sessionsByID(session('ses_a', 300), session('ses_b', 200), session('ses_enfant', 900, { parentID: 'ses_a' })),
        order: ['ses_a', 'ses_b'],
      }),
    );

    const next = dropSession(state, 'ses_enfant');

    expect(next.sessions).not.toHaveProperty('ses_enfant');
    expect(next.order).toEqual(['ses_a', 'ses_b']);
  });

  it('ne modifie pas l’état reçu', () => {
    const state = deepFreeze(populatedState('ses_a'));

    dropSession(state, 'ses_a');

    expect(state).toEqual(populatedState('ses_a'));
  });
});

/* ── applyEvents ──────────────────────────────────────────────────────────────────────── */

describe('applyEvents', () => {
  describe('lots sans effet', () => {
    it('renvoie le même état et aucun effet pour un lot vide', () => {
      const initial = deepFreeze(populatedState('ses_a'));

      const result = applyEvents(initial, [], NOW);

      expect(result.state).toBe(initial);
      expect(result.effects).toEqual([]);
    });

    it.each<[string, ServerEvent]>([
      ['server.connected', event({ type: 'server.connected', data: undefined })],
      ['filesystem.changed', event({ type: 'filesystem.changed', data: { file: 'src/app.ts', event: 'change' } })],
      ['vcs.branch.updated', event({ type: 'vcs.branch.updated', data: { branch: 'main' } })],
      ['mcp.status.changed', event({ type: 'mcp.status.changed', data: { server: 'docs' } })],
    ])('ignore %s, qui ne concerne pas les sessions', (_type, input) => {
      const initial = deepFreeze(populatedState('ses_a'));

      const result = applyEvents(initial, [input], NOW);

      expect(result.state).toBe(initial);
      expect(result.effects).toEqual([]);
    });

    it('ignore un type d’événement que l’app ne connaît pas, même pour une session dont le fil est chargé', () => {
      // Le serveur émet plus de types que `ServerEvent` n'en transcrit (ici `session.viewed`),
      // et le flux les livre sans les filtrer : d'où la conversion forcée.
      const viewed = { id: 'evt_inconnu', type: 'session.viewed', data: { sessionID: 'ses_a', idle: 5 } } as unknown as ServerEvent;
      const initial = deepFreeze(populatedState('ses_a'));

      const result = applyEvents(initial, [viewed], NOW);

      expect(result.state).toBe(initial);
      expect(result.effects).toEqual([]);
    });

    it.each<[string, ServerEvent]>([
      ['session.renamed', renamed('ses_inconnue', 'Fantôme')],
      [
        'session.usage.updated',
        event({ type: 'session.usage.updated', data: { sessionID: 'ses_inconnue', cost: 3, tokens: tokenUsage(10, 20) } }),
      ],
      ['session.agent.selected', event({ type: 'session.agent.selected', data: { sessionID: 'ses_inconnue', agent: 'plan' } })],
      ['session.model.selected', event({ type: 'session.model.selected', data: { sessionID: 'ses_inconnue', model: MODEL } })],
    ])('ignore %s quand la session est inconnue', (_type, input) => {
      const initial = deepFreeze(populatedState('ses_a'));

      const result = applyEvents(initial, [input], NOW);

      expect(result.state).toBe(initial);
      expect(result.effects).toEqual([]);
    });

    it('renvoie le même état quand le direct ne change ni le fil ni l’activité', () => {
      // Deux deltas de suite pour une session en arrière-plan : le second n'apprend rien.
      const first = applyEvents(slices(), [textDelta('ses_a', 'Bon')], 1_000);
      const settled = deepFreeze(first.state);

      const second = applyEvents(settled, [textDelta('ses_a', 'jour')], 2_000);

      expect(second.state).toBe(settled);
      expect(second.effects).toEqual([]);
    });

    it('renvoie le même état quand la session supprimée ou archivée est inconnue', () => {
      // Cas courant : l'app vient de retirer elle-même la session, puis le serveur le confirme.
      const initial = deepFreeze(populatedState('ses_a'));

      const result = applyEvents(
        initial,
        [
          event({ type: 'session.deleted', data: { sessionID: 'ses_deja_supprimee' } }),
          event({ type: 'session.archived', data: { sessionID: 'ses_deja_archivee' } }),
        ],
        NOW,
      );

      expect(result.effects).toEqual([]);
      // Aucune tranche n'a bougé…
      for (const key of SLICE_KEYS) expect(result.state[key], key).toBe(initial[key]);
      // … l'état lui-même doit donc être rendu tel quel.
      expect(result.state).toBe(initial);
    });
  });

  describe('cycle de vie des sessions', () => {
    it.each<[string, ServerEvent]>([
      [
        'session.created',
        event({
          type: 'session.created',
          data: { sessionID: 'ses_neuve', projectID: 'prj_test', location: { directory: '/travail/projet' } },
        }),
      ],
      ['session.unarchived', event({ type: 'session.unarchived', data: { sessionID: 'ses_neuve' } })],
      [
        'session.moved',
        event({
          type: 'session.moved',
          data: { sessionID: 'ses_neuve', location: { directory: '/travail/ailleurs' }, projectID: 'prj_autre' },
        }),
      ],
      // C'est la bifurcation qui est à lire, pas la session dont elle part.
      ['session.forked', event({ type: 'session.forked', data: { sessionID: 'ses_neuve', parentID: 'ses_a' } })],
    ])('demande la relecture de la session après %s, sans toucher à l’état', (_type, input) => {
      const initial = deepFreeze(populatedState('ses_a'));

      const result = applyEvents(initial, [input], NOW);

      expect(result.effects).toEqual([{ kind: 'session', id: 'ses_neuve' }]);
      expect(result.state).toBe(initial);
    });

    it('renomme une session connue', () => {
      const initial = deepFreeze(populatedState());

      const { state, effects } = applyEvents(initial, [renamed('ses_c', 'Nouveau titre')], NOW);

      expect(state.sessions.ses_c).toEqual({ ...initial.sessions.ses_c, title: 'Nouveau titre' });
      expect(effects).toEqual([]);
    });

    it('met à jour le coût et les jetons d’une session connue', () => {
      const initial = deepFreeze(populatedState());
      const usage = event({
        type: 'session.usage.updated',
        data: { sessionID: 'ses_c', cost: 1.25, tokens: tokenUsage(1200, 340) },
      });

      const { state, effects } = applyEvents(initial, [usage], NOW);

      expect(state.sessions.ses_c).toEqual({ ...initial.sessions.ses_c, cost: 1.25, tokens: tokenUsage(1200, 340) });
      expect(effects).toEqual([]);
    });

    it('change l’agent d’une session connue', () => {
      const initial = deepFreeze(populatedState());
      const selected = event({ type: 'session.agent.selected', data: { sessionID: 'ses_c', agent: 'plan', previous: 'build' } });

      const { state } = applyEvents(initial, [selected], NOW);

      expect(state.sessions.ses_c).toEqual({ ...initial.sessions.ses_c, agent: 'plan' });
    });

    it('change le modèle d’une session connue', () => {
      const initial = deepFreeze(populatedState());
      const model: ModelRef = { id: 'autre-modele', providerID: 'autre-fournisseur', variant: 'rapide' };

      const { state } = applyEvents(initial, [event({ type: 'session.model.selected', data: { sessionID: 'ses_c', model } })], NOW);

      expect(state.sessions.ses_c).toEqual({ ...initial.sessions.ses_c, model });
    });

    it('ne retouche que la session visée', () => {
      const initial = deepFreeze(populatedState('ses_a'));

      const { state } = applyEvents(initial, [renamed('ses_c', 'Nouveau titre')], NOW);

      expect(state.sessions.ses_a).toBe(initial.sessions.ses_a);
      expect(state.sessions.ses_b).toBe(initial.sessions.ses_b);
      for (const key of SLICE_KEYS) {
        if (key !== 'sessions') expect(state[key], key).toBe(initial[key]);
      }
    });

    it('applique les retouches d’un même lot dans l’ordre reçu', () => {
      const initial = deepFreeze(populatedState());

      const { state } = applyEvents(
        initial,
        [
          renamed('ses_c', 'Premier jet'),
          event({ type: 'session.agent.selected', data: { sessionID: 'ses_c', agent: 'plan' } }),
          renamed('ses_c', 'Titre final'),
        ],
        NOW,
      );

      expect(state.sessions.ses_c).toEqual({ ...initial.sessions.ses_c, title: 'Titre final', agent: 'plan' });
    });

    it('ignore la retouche d’une session pas encore relue, mais en demande bien la lecture', () => {
      // Création et renommage reçus ensemble : la session n'existe pas encore côté app.
      const initial = deepFreeze(populatedState());
      const created = event({
        type: 'session.created',
        data: { sessionID: 'ses_neuve', projectID: 'prj_test', location: { directory: '/travail/projet' } },
      });

      const result = applyEvents(initial, [created, renamed('ses_neuve', 'Titre précoce')], NOW);

      expect(result.state).toBe(initial);
      expect(result.effects).toEqual([{ kind: 'session', id: 'ses_neuve' }]);
    });
  });

  describe.each(['session.deleted', 'session.archived'] as const)('disparition d’une session (%s)', (type) => {
    const dropped = (sessionID: SessionID): ServerEvent => event({ type, data: { sessionID } });

    it('oublie la session dans toutes les tranches', () => {
      const initial = deepFreeze(populatedState('ses_a'));

      const { state, effects } = applyEvents(initial, [dropped('ses_a')], NOW);

      expect(slicesMentioning(state, 'ses_a')).toEqual([]);
      // C'était la session ouverte : plus aucune ne l'est.
      expect(state.activeID).toBeNull();
      expect(state.order).toEqual(['ses_b', 'ses_c']);
      // Rien à relire : la session n'existe plus.
      expect(effects).toEqual([]);
    });

    it('ne touche pas aux autres sessions', () => {
      const initial = deepFreeze(populatedState('ses_b'));

      const { state } = applyEvents(initial, [dropped('ses_a')], NOW);

      expect(slicesMentioning(state, 'ses_b')).toEqual(SLICE_KEYS);
      expect(state.sessions.ses_b).toBe(initial.sessions.ses_b);
      expect(state.sessions.ses_c).toBe(initial.sessions.ses_c);
      expect(state.threads.ses_b).toBe(initial.threads.ses_b);
      expect(state.activity.ses_b).toBe(initial.activity.ses_b);
      expect(state.permissions.ses_b).toBe(initial.permissions.ses_b);
      expect(state.forms.ses_b).toBe(initial.forms.ses_b);
    });

    it('oublie une sous-session sans changer la liste affichée', () => {
      const initial = deepFreeze(
        slices({
          sessions: sessionsByID(session('ses_a', 300), session('ses_enfant', 900, { parentID: 'ses_a' })),
          order: ['ses_a'],
          busy: { ses_enfant: true },
        }),
      );

      const { state } = applyEvents(initial, [dropped('ses_enfant')], NOW);

      expect(slicesMentioning(state, 'ses_enfant')).toEqual([]);
      expect(state.order).toEqual(['ses_a']);
    });

    it('oublie la session même si ses propres événements la précèdent dans le lot', () => {
      const initial = deepFreeze(populatedState('ses_a'));

      const { state } = applyEvents(
        initial,
        [
          renamed('ses_a', 'Dernier titre'),
          started('ses_a'),
          textDelta('ses_a', 'dernier mot'),
          permissionAsked(permission('per_tardive', 'ses_a')),
          formCreated(form('frm_tardif', 'ses_a')),
          succeeded('ses_a'),
          dropped('ses_a'),
        ],
        NOW,
      );

      expect(slicesMentioning(state, 'ses_a')).toEqual([]);
      expect(state.order).toEqual(['ses_b', 'ses_c']);
    });

    it('ne recrée rien et ne demande aucune relecture quand d’autres de ses événements suivent dans le lot', () => {
      const initial = deepFreeze(populatedState('ses_a'));
      const step = { sessionID: 'ses_a', assistantMessageID: 'msg_1' };

      const { state, effects } = applyEvents(
        initial,
        [
          dropped('ses_a'),
          renamed('ses_a', 'Revenante'),
          event({ type: 'session.usage.updated', data: { sessionID: 'ses_a', cost: 9, tokens: tokenUsage(1, 1) } }),
          event({ type: 'session.agent.selected', data: { sessionID: 'ses_a', agent: 'plan' } }),
          event({ type: 'session.model.selected', data: { sessionID: 'ses_a', model: MODEL } }),
          textDelta('ses_a', 'trop tard'),
          event({ type: 'session.step.ended', data: { ...step, finish: 'stop', cost: 0, tokens: tokenUsage() } }),
          succeeded('ses_a'),
          // Sans fin pour le compenser, ce démarrage laisserait la session « occupée » à jamais.
          started('ses_a'),
        ],
        NOW,
      );

      expect(slicesMentioning(state, 'ses_a')).toEqual([]);
      expect(state.order).toEqual(['ses_b', 'ses_c']);
      // Ni la session ni son fil ne sont à relire : ils ont disparu.
      expect(effects).toEqual([]);
    });

    it('ne laisse la session renaître dans aucune tranche quand ses derniers événements la suivent dans le lot', () => {
      const initial = deepFreeze(populatedState('ses_a'));

      const { state } = applyEvents(
        initial,
        [
          dropped('ses_a'),
          // Derniers soubresauts de l'agent : ces événements volatils, émis hors du journal
          // ordonné de la session, peuvent croiser sa disparition et arriver juste après.
          textDelta('ses_a', 'trop tard'),
          permissionAsked(permission('per_tardive', 'ses_a')),
          formCreated(form('frm_tardif', 'ses_a')),
        ],
        NOW,
      );

      expect(slicesMentioning(state, 'ses_a')).toEqual([]);
    });

    it('ignore aussi les derniers événements d’une session que l’app avait déjà retirée', () => {
      // L'app a retiré la session elle-même ; le serveur confirme sa disparition, puis arrive
      // encore une demande de permission émise juste avant.
      const initial = deepFreeze(populatedState('ses_a'));

      const result = applyEvents(
        initial,
        [dropped('ses_deja_retiree'), permissionAsked(permission('per_tardive', 'ses_deja_retiree'))],
        NOW,
      );

      expect(result.state).toBe(initial);
      expect(result.effects).toEqual([]);
    });

    it('n’ignore que les événements de la session disparue', () => {
      const initial = deepFreeze(populatedState('ses_a'));

      const { state } = applyEvents(initial, [dropped('ses_a'), permissionAsked(permission('per_voisine', 'ses_b'))], NOW);

      expect(state.permissions.ses_b?.map((item) => item.id)).toEqual(['per_b', 'per_voisine']);
    });
  });

  it('oublie une session archivée puis désarchivée dans le même lot, mais en redemande la lecture', () => {
    const initial = deepFreeze(populatedState());

    const { state, effects } = applyEvents(
      initial,
      [
        event({ type: 'session.archived', data: { sessionID: 'ses_c' } }),
        event({ type: 'session.unarchived', data: { sessionID: 'ses_c' } }),
      ],
      NOW,
    );

    // L'app ne sait pas reconstruire la session : seule sa relecture la ramènera.
    expect(state.sessions).not.toHaveProperty('ses_c');
    expect(state.order).toEqual(['ses_a', 'ses_b']);
    expect(effects).toEqual([{ kind: 'session', id: 'ses_c' }]);
  });

  it('suit de nouveau une session désarchivée dans le lot où elle avait été archivée, et elle seule', () => {
    const initial = deepFreeze(populatedState());

    const { state } = applyEvents(
      initial,
      [
        event({ type: 'session.deleted', data: { sessionID: 'ses_b' } }),
        event({ type: 'session.archived', data: { sessionID: 'ses_c' } }),
        event({ type: 'session.unarchived', data: { sessionID: 'ses_c' } }),
        started('ses_c'),
        permissionAsked(permission('per_tardive', 'ses_b')),
      ],
      NOW,
    );

    // Revenue, elle n'est plus à ignorer : elle paraîtrait au repos alors que son agent tourne.
    expect(state.busy.ses_c).toBe(true);
    expect(state.activity.ses_c).toMatchObject({ mood: 'thinking', since: NOW });
    // Ce retour ne ressuscite pas l'autre session, supprimée pour de bon.
    expect(slicesMentioning(state, 'ses_b')).toEqual([]);
  });

  describe('exécution de l’agent', () => {
    describe('session.execution.started', () => {
      it('marque la session occupée', () => {
        const initial = deepFreeze(populatedState());

        const { state } = applyEvents(initial, [started('ses_c')], NOW);

        expect(state.busy).toEqual({ ses_a: true, ses_b: true, ses_c: true });
      });

      it('date la dernière activité de la session à `now`', () => {
        const initial = deepFreeze(populatedState());

        const { state } = applyEvents(initial, [started('ses_c')], NOW);

        expect(state.sessions.ses_c).toEqual({ ...initial.sessions.ses_c, time: { created: 1, updated: NOW, busy: NOW } });
      });

      it('fait remonter la session en tête de liste', () => {
        const initial = deepFreeze(populatedState());

        const { state } = applyEvents(initial, [started('ses_c')], NOW);

        expect(state.order).toEqual(['ses_c', 'ses_a', 'ses_b']);
      });

      it('ne demande aucune relecture : la liste est mise à jour sur place, sans attendre le serveur', () => {
        // `ses_c` n'a pas de fil chargé : rien d'autre à relire non plus.
        const { effects } = applyEvents(deepFreeze(populatedState()), [started('ses_c')], NOW);

        expect(effects).toEqual([]);
      });

      it('laisse les autres sessions telles quelles', () => {
        const initial = deepFreeze(populatedState());

        const { state } = applyEvents(initial, [started('ses_c')], NOW);

        expect(state.sessions.ses_a).toBe(initial.sessions.ses_a);
        expect(state.sessions.ses_b).toBe(initial.sessions.ses_b);
        expect(state.unread).toBe(initial.unread);
      });

      it('marque occupée une session encore inconnue, sans l’inventer dans la liste', () => {
        const initial = deepFreeze(populatedState());

        const { state } = applyEvents(initial, [started('ses_inconnue')], NOW);

        expect(state.busy.ses_inconnue).toBe(true);
        expect(state.sessions).toBe(initial.sessions);
        expect(state.order).toEqual(['ses_a', 'ses_b', 'ses_c']);
      });

      it('marque occupée une sous-session sans l’ajouter à la liste affichée', () => {
        const initial = deepFreeze(
          slices({
            sessions: sessionsByID(session('ses_a', 300), session('ses_enfant', 50, { parentID: 'ses_a' })),
            order: ['ses_a'],
          }),
        );

        const { state } = applyEvents(initial, [started('ses_enfant')], NOW);

        expect(state.busy).toEqual({ ses_enfant: true });
        expect(state.sessions.ses_enfant?.time.updated).toBe(NOW);
        expect(state.order).toEqual(['ses_a']);
      });

      it('classe en tête toutes les sessions démarrées dans le même lot', () => {
        const initial = deepFreeze(populatedState());

        const { state } = applyEvents(initial, [started('ses_c'), started('ses_b')], NOW);

        expect([...state.order.slice(0, 2)].sort()).toEqual(['ses_b', 'ses_c']);
        expect(state.order[2]).toBe('ses_a');
      });
    });

    const ENDINGS: [string, (sessionID: SessionID) => ServerEvent][] = [
      ['session.execution.succeeded', succeeded],
      [
        'session.execution.failed',
        (sessionID) => event({ type: 'session.execution.failed', data: { sessionID, error: FAILURE } }),
      ],
      [
        'session.execution.interrupted',
        (sessionID) => event({ type: 'session.execution.interrupted', data: { sessionID, reason: 'user' } }),
      ],
    ];

    describe.each(ENDINGS)('%s', (_type, ended) => {
      /** Deux sessions racines occupées et une sous-session occupée, sans aucun fil chargé. */
      const running = (activeID: SessionID | null = null): SessionSlices =>
        slices({
          sessions: sessionsByID(session('ses_a', 300), session('ses_b', 200), session('ses_enfant', 250, { parentID: 'ses_a' })),
          order: ['ses_a', 'ses_b'],
          activeID,
          busy: { ses_a: true, ses_b: true, ses_enfant: true },
        });

      it('retire la session des sessions occupées', () => {
        const { state } = applyEvents(deepFreeze(running()), [ended('ses_b')], NOW);

        expect(state.busy).toEqual({ ses_a: true, ses_enfant: true });
      });

      it('demande la relecture de la session', () => {
        const { effects } = applyEvents(deepFreeze(running()), [ended('ses_b')], NOW);

        expect(effects).toEqual([{ kind: 'session', id: 'ses_b' }]);
      });

      it('signale comme non lue une session racine qui n’est pas ouverte', () => {
        const { state } = applyEvents(deepFreeze(running('ses_a')), [ended('ses_b')], NOW);

        expect(state.unread).toEqual({ ses_b: true });
      });

      it('signale la session quand aucune n’est ouverte', () => {
        const { state } = applyEvents(deepFreeze(running(null)), [ended('ses_b')], NOW);

        expect(state.unread).toEqual({ ses_b: true });
      });

      it('ne signale pas la session ouverte', () => {
        const initial = deepFreeze(running('ses_b'));

        const { state, effects } = applyEvents(initial, [ended('ses_b')], NOW);

        expect(state.unread).toBe(initial.unread);
        expect(state.busy).toEqual({ ses_a: true, ses_enfant: true });
        expect(effects).toEqual([{ kind: 'session', id: 'ses_b' }]);
      });

      it('ne signale pas une sous-session', () => {
        const initial = deepFreeze(running('ses_b'));

        const { state, effects } = applyEvents(initial, [ended('ses_enfant')], NOW);

        expect(state.unread).toBe(initial.unread);
        expect(state.busy).toEqual({ ses_a: true, ses_b: true });
        expect(effects).toEqual([{ kind: 'session', id: 'ses_enfant' }]);
      });

      it('ne signale pas une session inconnue, mais en demande la lecture', () => {
        const initial = deepFreeze(running('ses_a'));

        const { state, effects } = applyEvents(initial, [ended('ses_inconnue')], NOW);

        expect(state.unread).toBe(initial.unread);
        expect(effects).toEqual([{ kind: 'session', id: 'ses_inconnue' }]);
      });

      it('garde la même liste de sessions occupées si la session ne l’était pas', () => {
        const initial = deepFreeze(slices({ sessions: sessionsByID(session('ses_a', 300)), order: ['ses_a'], busy: { ses_b: true } }));

        const { state } = applyEvents(initial, [ended('ses_a')], NOW);

        expect(state.busy).toBe(initial.busy);
      });

      it('renvoie le même état quand une fin répétée n’apprend plus rien', () => {
        // Session ouverte : elle n'est plus occupée, n'est pas à signaler, et son activité
        // dit déjà la fin. Aucune tranche ne bouge, l'état doit donc être rendu tel quel.
        const first = applyEvents(running('ses_b'), [ended('ses_b')], 1_000);
        const settled = deepFreeze(first.state);

        const second = applyEvents(settled, [ended('ses_b')], 2_000);

        expect(second.state).toBe(settled);
        // La relecture, elle, reste demandée : c'est le serveur qui fait foi.
        expect(second.effects).toEqual([{ kind: 'session', id: 'ses_b' }]);
      });

      it('renvoie le même état quand la fin répétée vise une session déjà signalée', () => {
        // Session en arrière-plan : la première fin l'a signalée comme non lue. La répéter
        // ne doit pas recopier ce signalement, sinon le store réveille ses abonnés pour rien.
        const first = applyEvents(running('ses_a'), [ended('ses_b')], 1_000);
        const settled = deepFreeze(first.state);
        expect(settled.unread).toEqual({ ses_b: true });

        const second = applyEvents(settled, [ended('ses_b')], 2_000);

        expect(second.state).toBe(settled);
        expect(second.effects).toEqual([{ kind: 'session', id: 'ses_b' }]);
      });

      it('ne change ni la session ni l’ordre de la liste', () => {
        const initial = deepFreeze(running());

        const { state } = applyEvents(initial, [ended('ses_b')], NOW);

        expect(state.sessions).toBe(initial.sessions);
        expect(state.order).toBe(initial.order);
      });

      it('conserve les sessions déjà signalées', () => {
        const initial = deepFreeze<SessionSlices>({ ...running(), unread: { ses_a: true } });

        const { state } = applyEvents(initial, [ended('ses_b')], NOW);

        expect(state.unread).toEqual({ ses_a: true, ses_b: true });
      });
    });

    it('enchaîne un démarrage et une fin reçus dans le même lot', () => {
      const initial = deepFreeze(populatedState('ses_a'));

      const { state, effects } = applyEvents(initial, [started('ses_c'), succeeded('ses_c')], NOW);

      expect(state.busy).not.toHaveProperty('ses_c');
      expect(state.unread.ses_c).toBe(true);
      expect(state.sessions.ses_c?.time.updated).toBe(NOW);
      expect(state.order).toEqual(['ses_c', 'ses_a', 'ses_b']);
      expect(effects).toEqual([{ kind: 'session', id: 'ses_c' }]);
    });

    it('laisse le dernier événement décider quand la fin arrive avant le démarrage', () => {
      // Flux dans le désordre : c'est l'état le plus récent reçu qui est retenu.
      const initial = deepFreeze(populatedState('ses_a'));

      const { state } = applyEvents(initial, [succeeded('ses_c'), started('ses_c')], NOW);

      expect(state.busy.ses_c).toBe(true);
      expect(state.order[0]).toBe('ses_c');
    });
  });

  describe('demandes de permission', () => {
    it('enregistre la demande, en créant la liste de la session au besoin', () => {
      const request = permission('per_1', 'ses_a');

      const { state, effects } = applyEvents(deepFreeze(slices()), [permissionAsked(request)], NOW);

      expect(state.permissions).toEqual({ ses_a: [request] });
      expect(effects).toEqual([]);
    });

    it('ajoute les demandes à la suite, dans l’ordre d’arrivée', () => {
      const initial = deepFreeze(slices({ permissions: { ses_a: [permission('per_1', 'ses_a')] } }));

      const { state } = applyEvents(
        initial,
        [permissionAsked(permission('per_2', 'ses_a')), permissionAsked(permission('per_3', 'ses_a'))],
        NOW,
      );

      expect(state.permissions.ses_a?.map((item) => item.id)).toEqual(['per_1', 'per_2', 'per_3']);
      expect(state.permissions.ses_a?.[0]).toBe(initial.permissions.ses_a?.[0]);
    });

    it('ignore une demande déjà enregistrée', () => {
      const initial = deepFreeze(slices({ permissions: { ses_a: [permission('per_1', 'ses_a')] } }));

      const { state } = applyEvents(initial, [permissionAsked(permission('per_1', 'ses_a'))], NOW);

      expect(state.permissions).toBe(initial.permissions);
    });

    it('n’enregistre qu’une fois une demande reçue en double dans le même lot', () => {
      const { state } = applyEvents(
        deepFreeze(slices()),
        [permissionAsked(permission('per_1', 'ses_a')), permissionAsked(permission('per_1', 'ses_a'))],
        NOW,
      );

      expect(state.permissions.ses_a).toHaveLength(1);
    });

    it('range chaque demande dans sa session', () => {
      const initial = deepFreeze(slices({ permissions: { ses_b: [permission('per_b', 'ses_b')] } }));

      const { state } = applyEvents(initial, [permissionAsked(permission('per_a', 'ses_a'))], NOW);

      expect(state.permissions.ses_a?.map((item) => item.id)).toEqual(['per_a']);
      expect(state.permissions.ses_b).toBe(initial.permissions.ses_b);
    });

    it('retire la demande à laquelle on a répondu et garde les autres', () => {
      const first = permission('per_1', 'ses_a');
      const third = permission('per_3', 'ses_a');
      const initial = deepFreeze(
        slices({ permissions: { ses_a: [first, permission('per_2', 'ses_a'), third], ses_b: [permission('per_b', 'ses_b')] } }),
      );

      const { state, effects } = applyEvents(initial, [permissionReplied('ses_a', 'per_2')], NOW);

      expect(state.permissions.ses_a).toEqual([first, third]);
      expect(state.permissions.ses_b).toBe(initial.permissions.ses_b);
      expect(effects).toEqual([]);
    });

    it('ne laisse plus aucune demande en attente après la réponse à la dernière', () => {
      const initial = deepFreeze(slices({ permissions: { ses_a: [permission('per_1', 'ses_a')] } }));

      const { state } = applyEvents(initial, [permissionReplied('ses_a', 'per_1')], NOW);

      expect(state.permissions.ses_a ?? []).toEqual([]);
    });

    it('garde les mêmes permissions quand la réponse vise une demande inconnue', () => {
      const initial = deepFreeze(slices({ permissions: { ses_a: [permission('per_1', 'ses_a')] } }));

      const { state } = applyEvents(initial, [permissionReplied('ses_a', 'per_inconnue')], NOW);

      expect(state.permissions).toBe(initial.permissions);
    });

    it('garde les mêmes permissions quand la session n’a aucune demande', () => {
      const initial = deepFreeze(slices({ permissions: { ses_b: [permission('per_1', 'ses_b')] } }));

      // La demande `per_1` existe, mais dans une autre session : elle ne doit pas être retirée.
      const { state } = applyEvents(initial, [permissionReplied('ses_a', 'per_1')], NOW);

      expect(state.permissions).toBe(initial.permissions);
    });

    it('traite dans l’ordre une demande et sa réponse reçues dans le même lot', () => {
      const { state } = applyEvents(
        deepFreeze(slices()),
        [permissionAsked(permission('per_1', 'ses_a')), permissionReplied('ses_a', 'per_1')],
        NOW,
      );

      expect(state.permissions.ses_a ?? []).toEqual([]);
    });

    it('renvoie le même état quand une réponse répétée n’apprend plus rien', () => {
      const first = applyEvents(slices(), [permissionReplied('ses_a', 'per_inconnue')], 1_000);
      const settled = deepFreeze(first.state);

      const second = applyEvents(settled, [permissionReplied('ses_a', 'per_inconnue')], 2_000);

      expect(second.state).toBe(settled);
    });
  });

  describe('formulaires', () => {
    it('enregistre le formulaire, en créant la liste de la session au besoin', () => {
      const info = form('frm_1', 'ses_a');

      const { state, effects } = applyEvents(deepFreeze(slices()), [formCreated(info)], NOW);

      expect(state.forms).toEqual({ ses_a: [info] });
      expect(effects).toEqual([]);
    });

    it('ajoute les formulaires à la suite, dans l’ordre d’arrivée', () => {
      const initial = deepFreeze(slices({ forms: { ses_a: [form('frm_1', 'ses_a')] } }));

      const { state } = applyEvents(initial, [formCreated(form('frm_2', 'ses_a')), formCreated(form('frm_3', 'ses_a'))], NOW);

      expect(state.forms.ses_a?.map((item) => item.id)).toEqual(['frm_1', 'frm_2', 'frm_3']);
    });

    it('ignore un formulaire déjà enregistré', () => {
      const initial = deepFreeze(slices({ forms: { ses_a: [form('frm_1', 'ses_a')] } }));

      const { state } = applyEvents(initial, [formCreated(form('frm_1', 'ses_a'))], NOW);

      expect(state.forms).toBe(initial.forms);
    });

    it('range chaque formulaire dans sa session', () => {
      const initial = deepFreeze(slices({ forms: { ses_b: [form('frm_b', 'ses_b')] } }));

      const { state } = applyEvents(initial, [formCreated(form('frm_a', 'ses_a'))], NOW);

      expect(state.forms.ses_a?.map((item) => item.id)).toEqual(['frm_a']);
      expect(state.forms.ses_b).toBe(initial.forms.ses_b);
    });

    it('renvoie le même état quand un formulaire répété n’apprend plus rien', () => {
      const first = applyEvents(slices(), [formCreated(form('frm_1', 'ses_a'))], 1_000);
      const settled = deepFreeze(first.state);

      const second = applyEvents(settled, [formCreated(form('frm_1', 'ses_a'))], 2_000);

      expect(second.state).toBe(settled);
    });

    const CLOSINGS: [string, (sessionID: SessionID, id: string) => ServerEvent][] = [
      ['form.replied', (sessionID, id) => event({ type: 'form.replied', data: { id, sessionID, answer: { choix: true } } })],
      ['form.cancelled', (sessionID, id) => event({ type: 'form.cancelled', data: { id, sessionID } })],
    ];

    describe.each(CLOSINGS)('%s', (_type, closed) => {
      it('retire le formulaire visé et garde les autres', () => {
        const first = form('frm_1', 'ses_a');
        const third = form('frm_3', 'ses_a');
        const initial = deepFreeze(
          slices({ forms: { ses_a: [first, form('frm_2', 'ses_a'), third], ses_b: [form('frm_b', 'ses_b')] } }),
        );

        const { state, effects } = applyEvents(initial, [closed('ses_a', 'frm_2')], NOW);

        expect(state.forms.ses_a).toEqual([first, third]);
        expect(state.forms.ses_b).toBe(initial.forms.ses_b);
        expect(effects).toEqual([]);
      });

      it('ne laisse plus aucun formulaire en attente après le dernier', () => {
        const initial = deepFreeze(slices({ forms: { ses_a: [form('frm_1', 'ses_a')] } }));

        const { state } = applyEvents(initial, [closed('ses_a', 'frm_1')], NOW);

        expect(state.forms.ses_a ?? []).toEqual([]);
      });

      it('garde les mêmes formulaires quand celui visé est inconnu', () => {
        const initial = deepFreeze(slices({ forms: { ses_a: [form('frm_1', 'ses_a')] } }));

        const { state } = applyEvents(initial, [closed('ses_a', 'frm_inconnu')], NOW);

        expect(state.forms).toBe(initial.forms);
      });

      it('garde les mêmes formulaires quand la session n’en a aucun', () => {
        const initial = deepFreeze(slices({ forms: { ses_b: [form('frm_1', 'ses_b')] } }));

        // Le formulaire `frm_1` existe, mais dans une autre session : il ne doit pas être retiré.
        const { state } = applyEvents(initial, [closed('ses_a', 'frm_1')], NOW);

        expect(state.forms).toBe(initial.forms);
      });

      it('traite dans l’ordre un formulaire et sa clôture reçus dans le même lot', () => {
        const { state } = applyEvents(deepFreeze(slices()), [formCreated(form('frm_1', 'ses_a')), closed('ses_a', 'frm_1')], NOW);

        expect(state.forms.ses_a ?? []).toEqual([]);
      });

      it('renvoie le même état quand une clôture répétée n’apprend plus rien', () => {
        const first = applyEvents(slices(), [closed('ses_a', 'frm_inconnu')], 1_000);
        const settled = deepFreeze(first.state);

        const second = applyEvents(settled, [closed('ses_a', 'frm_inconnu')], 2_000);

        expect(second.state).toBe(settled);
      });
    });
  });

  describe('effets globaux', () => {
    it.each(['model.updated', 'provider.updated', 'agent.updated', 'command.updated', 'config.updated'] as const)(
      'demande la relecture du catalogue après %s',
      (type) => {
        const initial = deepFreeze(populatedState('ses_a'));

        const result = applyEvents(initial, [event({ type, data: {} })], NOW);

        expect(result.effects).toEqual([{ kind: 'catalog' }]);
        expect(result.state).toBe(initial);
      },
    );

    it('demande la relecture des projets après project.updated', () => {
      const initial = deepFreeze(populatedState('ses_a'));

      const result = applyEvents(initial, [event({ type: 'project.updated', data: project() })], NOW);

      expect(result.effects).toEqual([{ kind: 'projects' }]);
      expect(result.state).toBe(initial);
    });

    it('signale une mise à jour disponible avec sa version', () => {
      const initial = deepFreeze(populatedState('ses_a'));

      const result = applyEvents(initial, [event({ type: 'installation.update-available', data: { version: '2.5.0' } })], NOW);

      expect(result.effects).toEqual([{ kind: 'update-available', version: '2.5.0' }]);
      expect(result.state).toBe(initial);
    });

    it('rend les effets dans l’ordre des événements, sans les dédoublonner', () => {
      const result = applyEvents(
        deepFreeze(slices()),
        [
          event({ type: 'model.updated', data: {} }),
          event({ type: 'project.updated', data: project() }),
          event({ type: 'config.updated', data: {} }),
          event({ type: 'session.unarchived', data: { sessionID: 'ses_a' } }),
          event({ type: 'installation.update-available', data: { version: '2.5.0' } }),
          event({ type: 'session.unarchived', data: { sessionID: 'ses_a' } }),
        ],
        NOW,
      );

      expect(result.effects).toEqual([
        { kind: 'catalog' },
        { kind: 'projects' },
        { kind: 'catalog' },
        { kind: 'session', id: 'ses_a' },
        { kind: 'update-available', version: '2.5.0' },
        { kind: 'session', id: 'ses_a' },
      ]);
    });
  });

  describe('fil chargé', () => {
    const step = { sessionID: 'ses_a', assistantMessageID: 'msg_1' };
    const stepStarted = (): ServerEvent =>
      event({ type: 'session.step.started', data: { ...step, agent: 'build', model: MODEL, started: 500 } });
    const stepEnded = (sessionID: SessionID, assistantMessageID = 'msg_1'): ServerEvent =>
      event({
        type: 'session.step.ended',
        data: { sessionID, assistantMessageID, finish: 'stop', cost: 0.5, tokens: tokenUsage(100, 20) },
      });
    const loaded = (): SessionSlices =>
      slices({
        sessions: sessionsByID(session('ses_a', 300), session('ses_b', 200)),
        order: ['ses_a', 'ses_b'],
        activeID: 'ses_a',
        threads: { ses_a: emptyThread('ready'), ses_b: emptyThread('ready') },
      });

    it('applique les événements du direct au fil de leur session', () => {
      const initial = deepFreeze(loaded());

      const { state, effects } = applyEvents(
        initial,
        [
          stepStarted(),
          event({ type: 'session.text.started', data: { ...step, ordinal: 0 } }),
          event({ type: 'session.text.delta', data: { ...step, ordinal: 0, delta: 'Bon' } }),
          event({ type: 'session.text.delta', data: { ...step, ordinal: 0, delta: 'jour' } }),
        ],
        NOW,
      );

      expect(state.threads.ses_a?.messages).toMatchObject([
        { id: 'msg_1', type: 'assistant', agent: 'build', content: [{ type: 'text', text: 'Bonjour' }] },
      ]);
      // Le texte en cours n'exige aucune relecture.
      expect(effects).toEqual([]);
    });

    it('ne touche pas au fil des autres sessions', () => {
      const initial = deepFreeze(loaded());

      const { state } = applyEvents(initial, [stepStarted(), textDelta('ses_a', 'Bonjour')], NOW);

      expect(state.threads.ses_a).not.toBe(initial.threads.ses_a);
      expect(state.threads.ses_b).toBe(initial.threads.ses_b);
    });

    it('finalise le message et demande la relecture du fil quand une étape se termine', () => {
      const initial = deepFreeze(loaded());

      const { state, effects } = applyEvents(initial, [stepStarted(), stepEnded('ses_a')], NOW);

      expect(state.threads.ses_a?.messages).toMatchObject([{ id: 'msg_1', finish: 'stop', cost: 0.5 }]);
      expect(effects).toEqual([{ kind: 'tail', id: 'ses_a' }]);
    });

    it.each<[string, ServerEvent]>([
      ['session.shell.ended', event({ type: 'session.shell.ended', data: { sessionID: 'ses_a' } })],
      ['session.synthetic', event({ type: 'session.synthetic', data: { sessionID: 'ses_a' } })],
      ['session.skill.activated', event({ type: 'session.skill.activated', data: { sessionID: 'ses_a' } })],
      ['session.compaction.failed', event({ type: 'session.compaction.failed', data: { sessionID: 'ses_a' } })],
      ['session.revert.committed', event({ type: 'session.revert.committed', data: { sessionID: 'ses_a' } })],
    ])('demande la relecture du fil après %s, que le direct ne sait pas décrire', (_type, input) => {
      const initial = deepFreeze(loaded());

      const result = applyEvents(initial, [input], NOW);

      expect(result.effects).toEqual([{ kind: 'tail', id: 'ses_a' }]);
      expect(result.state).toBe(initial);
    });

    it('ne demande aucune relecture de fil pour une session dont le fil n’est pas chargé', () => {
      const initial = deepFreeze(slices({ threads: { ses_a: emptyThread('ready') } }));

      const result = applyEvents(
        initial,
        [stepEnded('ses_b'), event({ type: 'session.shell.ended', data: { sessionID: 'ses_b' } })],
        NOW,
      );

      expect(result.effects).toEqual([]);
      expect(result.state).toBe(initial);
    });

    it('demande la session et son fil quand l’exécution se termine', () => {
      const { effects } = applyEvents(deepFreeze(loaded()), [succeeded('ses_a')], NOW);

      expect(effects).toHaveLength(2);
      expect(effects).toContainEqual({ kind: 'session', id: 'ses_a' });
      expect(effects).toContainEqual({ kind: 'tail', id: 'ses_a' });
    });

    it('demande aussi le fil quand la session change d’agent, de modèle ou de dossier', () => {
      const initial = deepFreeze(loaded());

      const { state, effects } = applyEvents(
        initial,
        [
          event({ type: 'session.agent.selected', data: { sessionID: 'ses_a', agent: 'plan' } }),
          event({ type: 'session.model.selected', data: { sessionID: 'ses_a', model: MODEL } }),
          event({
            type: 'session.moved',
            data: { sessionID: 'ses_a', location: { directory: '/travail/ailleurs' }, projectID: 'prj_autre' },
          }),
        ],
        NOW,
      );

      expect(state.sessions.ses_a).toMatchObject({ agent: 'plan', model: MODEL });
      expect(effects.filter((effect) => effect.kind === 'tail')).toEqual([
        { kind: 'tail', id: 'ses_a' },
        { kind: 'tail', id: 'ses_a' },
        { kind: 'tail', id: 'ses_a' },
      ]);
      expect(effects).toContainEqual({ kind: 'session', id: 'ses_a' });
    });

    it('adresse chaque relecture au fil de la bonne session', () => {
      const { effects } = applyEvents(deepFreeze(loaded()), [stepEnded('ses_b', 'msg_b'), stepEnded('ses_a')], NOW);

      expect(effects).toEqual([
        { kind: 'tail', id: 'ses_b' },
        { kind: 'tail', id: 'ses_a' },
      ]);
    });

    it('fait passer un message de la file d’attente au fil quand il est remis', () => {
      const initial = deepFreeze(loaded());
      const enqueued = event({
        type: 'session.inbox.enqueued',
        data: { sessionID: 'ses_a', inboxID: 'msg_file', item: { type: 'user', payload: { text: 'Et ensuite ?' }, delivery: 'queue' } },
      });

      const queued = applyEvents(initial, [enqueued], NOW);
      const delivered = applyEvents(
        deepFreeze(queued.state),
        [event({ type: 'session.inbox.delivered', data: { sessionID: 'ses_a', inboxID: 'msg_file' } })],
        NOW,
      );

      expect(queued.state.threads.ses_a?.pending).toMatchObject([{ id: 'msg_file', payload: { text: 'Et ensuite ?' } }]);
      expect(queued.effects).toEqual([]);
      expect(delivered.state.threads.ses_a?.pending).toEqual([]);
      expect(delivered.state.threads.ses_a?.messages).toMatchObject([{ id: 'msg_file', type: 'user', text: 'Et ensuite ?' }]);
      expect(delivered.effects).toEqual([{ kind: 'tail', id: 'ses_a' }]);
    });

    it('date avec `now` ce que le direct crée quand l’événement n’a pas d’horodatage', () => {
      const initial = deepFreeze(loaded());

      const undated = applyEvents(initial, [textDelta('ses_a', 'Bonjour')], NOW);
      const dated = applyEvents(
        initial,
        [event({ type: 'session.text.delta', created: 4_200, data: { ...step, ordinal: 0, delta: 'Bonjour' } })],
        NOW,
      );

      expect(undated.state.threads.ses_a?.messages).toMatchObject([{ id: 'msg_1', time: { created: NOW } }]);
      expect(dated.state.threads.ses_a?.messages).toMatchObject([{ id: 'msg_1', time: { created: 4_200 } }]);
    });

    it('alimente aussi un fil encore en cours de chargement', () => {
      // Le store pose un fil « loading » avant la réponse de l'API : ce qui arrive entre-temps
      // (ici un message mis en file) ne doit pas être perdu.
      const initial = deepFreeze(slices({ threads: { ses_a: emptyThread('loading') } }));
      const enqueued = event({
        type: 'session.inbox.enqueued',
        data: { sessionID: 'ses_a', inboxID: 'msg_file', item: { type: 'user', payload: { text: 'Déjà là' }, delivery: 'queue' } },
      });

      const { state, effects } = applyEvents(
        initial,
        [enqueued, event({ type: 'session.shell.ended', data: { sessionID: 'ses_a' } })],
        NOW,
      );

      expect(state.threads.ses_a?.pending).toMatchObject([{ id: 'msg_file', payload: { text: 'Déjà là' } }]);
      expect(effects).toEqual([{ kind: 'tail', id: 'ses_a' }]);
    });

    it('rattrape un flux rejoint en cours de réponse, sans l’ouverture de l’étape', () => {
      const initial = deepFreeze(loaded());

      const { state } = applyEvents(initial, [textDelta('ses_a', 'suite'), textDelta('ses_a', ' et fin')], NOW);

      expect(state.threads.ses_a?.messages).toMatchObject([
        { id: 'msg_1', type: 'assistant', content: [{ type: 'text', text: 'suite et fin' }] },
      ]);
    });

    it('nomme l’outil appelé d’après le fil pour décrire l’activité', () => {
      // Le fil, relu par l'API, connaît déjà l'appel ; aucune activité ne le précède.
      const input = { pattern: 'TODO' };
      const grep: AssistantPart = {
        type: 'tool',
        id: 'outil_1',
        name: 'grep',
        state: { status: 'streaming', input: '' },
        time: { created: 10 },
      };
      const initial = deepFreeze(
        slices({ threads: { ses_a: { ...emptyThread('ready'), messages: [assistant('msg_1', [grep])] } } }),
      );

      const { state } = applyEvents(
        initial,
        [event({ type: 'session.tool.called', data: { ...step, id: 'outil_1', input, executed: false } })],
        NOW,
      );

      const described = describeTool('grep', input);
      expect(described.target).toBe('TODO');
      expect(state.activity.ses_a).toMatchObject({ mood: 'working', label: described.verb, detail: 'TODO', since: NOW });
    });
  });

  describe('activité', () => {
    const step = { sessionID: 'ses_a', assistantMessageID: 'msg_1' };

    it.each<[string, ServerEvent, Mood]>([
      ['session.execution.started', started('ses_a'), 'thinking'],
      ['session.text.delta', textDelta('ses_a', 'Bonjour'), 'writing'],
      ['session.tool.input.started', event({ type: 'session.tool.input.started', data: { ...step, id: 'outil_1', name: 'read' } }), 'working'],
      ['permission.asked', permissionAsked(permission('per_1', 'ses_a')), 'waiting'],
      ['form.created', formCreated(form('frm_1', 'ses_a')), 'waiting'],
      ['session.execution.succeeded', succeeded('ses_a'), 'done'],
      ['session.execution.failed', event({ type: 'session.execution.failed', data: { sessionID: 'ses_a', error: FAILURE } }), 'error'],
      [
        'session.execution.interrupted',
        event({ type: 'session.execution.interrupted', data: { sessionID: 'ses_a', reason: 'user' } }),
        'idle',
      ],
    ])('suit l’activité après %s, sans fil chargé ni session connue', (_type, input, mood) => {
      const initial = deepFreeze(slices());

      const { state } = applyEvents(initial, [input], NOW);

      expect(state.activity.ses_a).toMatchObject({ mood, since: NOW });
      expect(state.threads).toBe(initial.threads);
      expect(state.sessions).toBe(initial.sessions);
    });

    it('retient la dernière activité du lot', () => {
      const { state } = applyEvents(
        deepFreeze(slices()),
        [started('ses_a'), textDelta('ses_a', 'Bonjour'), permissionAsked(permission('per_1', 'ses_a', { action: 'edit' }))],
        NOW,
      );

      expect(state.activity.ses_a).toMatchObject({ mood: 'waiting', detail: 'edit', since: NOW });
    });

    it('garde le début d’une activité qui se poursuit d’un lot à l’autre', () => {
      const first = applyEvents(slices(), [textDelta('ses_a', 'Bon')], 1_000);

      const second = applyEvents(deepFreeze(first.state), [textDelta('ses_a', 'jour')], 2_000);

      expect(second.state.activity.ses_a).toBe(first.state.activity.ses_a);
      expect(second.state.activity.ses_a?.since).toBe(1_000);
    });

    it('repart de `now` quand l’activité change', () => {
      const first = applyEvents(slices(), [started('ses_a')], 1_000);

      const second = applyEvents(deepFreeze(first.state), [textDelta('ses_a', 'Bonjour')], 2_000);

      expect(first.state.activity.ses_a).toMatchObject({ mood: 'thinking', since: 1_000 });
      expect(second.state.activity.ses_a).toMatchObject({ mood: 'writing', since: 2_000 });
    });

    it('ne touche pas à l’activité des autres sessions', () => {
      const initial = deepFreeze(populatedState());

      const { state } = applyEvents(initial, [textDelta('ses_c', 'Bonjour')], NOW);

      expect(state.activity.ses_a).toBe(initial.activity.ses_a);
      expect(state.activity.ses_b).toBe(initial.activity.ses_b);
      expect(state.activity.ses_c).toMatchObject({ mood: 'writing' });
    });

    it('laisse l’activité telle quelle pour un événement qui n’en dit rien', () => {
      const initial = deepFreeze(populatedState());

      const { state } = applyEvents(initial, [renamed('ses_a', 'Nouveau titre')], NOW);

      expect(state.activity).toBe(initial.activity);
    });

    it('décrit l’outil appelé grâce à sa préparation quand le fil n’est pas chargé', () => {
      const input = { path: 'src/app.ts' };

      const { state } = applyEvents(
        deepFreeze(slices()),
        [
          event({ type: 'session.tool.input.started', data: { ...step, id: 'outil_1', name: 'read' } }),
          event({ type: 'session.tool.called', data: { ...step, id: 'outil_1', input, executed: false } }),
        ],
        NOW,
      );

      expect(state.activity.ses_a).toMatchObject({
        mood: 'working',
        label: describeTool('read', input).verb,
        detail: 'src/app.ts',
      });
    });

    it('retrouve l’outil appelé par son message et son identifiant quand le fil en compte plusieurs', () => {
      // Deux appels se préparent avant d'être lancés : au second lancement, la préparation
      // retenue par l'activité n'est plus la bonne, seul le fil sait nommer l'outil. Un message
      // plus ancien porte le même identifiant d'appel, qui n'est unique que dans un message.
      const earlier: AssistantPart = {
        type: 'tool',
        id: 'outil_2',
        name: 'shell',
        state: { status: 'completed', input: { command: 'npm test' }, content: [] },
        time: { created: 5, completed: 6 },
      };
      const initial = deepFreeze(
        slices({ threads: { ses_a: { ...emptyThread('ready'), messages: [assistant('msg_0', [earlier])] } } }),
      );
      const input = { pattern: 'TODO' };

      const { state } = applyEvents(
        initial,
        [
          event({ type: 'session.tool.input.started', data: { ...step, id: 'outil_1', name: 'read' } }),
          event({ type: 'session.tool.input.started', data: { ...step, id: 'outil_2', name: 'grep' } }),
          event({ type: 'session.tool.called', data: { ...step, id: 'outil_1', input: { path: 'src/app.ts' }, executed: false } }),
          event({ type: 'session.tool.called', data: { ...step, id: 'outil_2', input, executed: false } }),
        ],
        NOW,
      );

      const described = describeTool('grep', input);
      expect(described.target).toBe('TODO');
      expect(state.activity.ses_a).toMatchObject({ mood: 'working', label: described.verb, detail: 'TODO' });
    });
  });

  describe('invariants', () => {
    it('ne modifie ni l’état ni les événements reçus, quel que soit le type d’événement', () => {
      const initial = deepFreeze(populatedState('ses_b'));
      const events = deepFreeze([
        ...oneOfEach('ses_a'),
        ...oneOfEach('ses_b'),
        ...oneOfEach('ses_inconnue'),
        event({ type: 'session.archived', data: { sessionID: 'ses_b' } }),
        event({ type: 'session.deleted', data: { sessionID: 'ses_c' } }),
      ]);
      const eventsBefore = structuredClone(events);
      // Garde-fou du test lui-même : le gel descend bien jusqu'aux feuilles.
      expect(Object.isFrozen(initial.sessions.ses_a?.time)).toBe(true);
      expect(Object.isFrozen(initial.threads.ses_a?.messages)).toBe(true);

      // Tout est gelé : la moindre écriture sur une entrée lèverait ici.
      const result = applyEvents(initial, events, NOW);

      expect(result.state).not.toBe(initial);
      expect(initial).toEqual(populatedState('ses_b'));
      expect(events).toEqual(eventsBefore);
    });

    it('garde un ordre d’affichage cohérent avec les sessions après un lot mêlé', () => {
      const initial = deepFreeze(
        slices({
          sessions: sessionsByID(
            session('ses_a', 300),
            session('ses_b', 200),
            session('ses_c', 100),
            session('ses_enfant', 250, { parentID: 'ses_a' }),
          ),
          order: ['ses_a', 'ses_b', 'ses_c'],
        }),
      );

      const { state } = applyEvents(
        initial,
        [
          started('ses_c'),
          renamed('ses_a', 'Nouveau titre'),
          started('ses_enfant'),
          event({ type: 'session.deleted', data: { sessionID: 'ses_b' } }),
          succeeded('ses_c'),
        ],
        NOW,
      );

      expect(state.order).toEqual(['ses_c', 'ses_a']);
      expect(state.order).toEqual(sortOrder(state.sessions));
    });

    /** Un état de store : les tranches de session, plus des propriétés que la logique ignore. */
    interface StoreState extends SessionSlices {
      status: 'idle' | 'ready';
      sessionsCursor: string | null;
      loadSessions: () => Promise<void>;
    }

    it.each<[string, ServerEvent[]]>([
      ['un renommage', [renamed('ses_a', 'Nouveau titre')]],
      ['un démarrage', [started('ses_c')]],
      ['une fin d’exécution', [succeeded('ses_b')]],
      ['une suppression', [event({ type: 'session.deleted', data: { sessionID: 'ses_a' } })]],
      ['un archivage', [event({ type: 'session.archived', data: { sessionID: 'ses_a' } })]],
      ['une demande de permission', [permissionAsked(permission('per_neuve', 'ses_c'))]],
      ['un événement du direct', [textDelta('ses_a', 'Bonjour')]],
      ['un lot de tous les types', oneOfEach('ses_a')],
    ])('conserve les propriétés supplémentaires de l’état après %s', (_label, events) => {
      const loadSessions = (): Promise<void> => Promise.resolve();
      const initial: StoreState = deepFreeze({
        ...populatedState('ses_a'),
        status: 'ready',
        sessionsCursor: 'curseur_2',
        loadSessions,
      });

      // Le type rendu est celui de l'état reçu : `status` ne compilerait pas sinon.
      const { state } = applyEvents(initial, events, NOW);

      expect(state).not.toBe(initial);
      expect(state.status).toBe('ready');
      expect(state.sessionsCursor).toBe('curseur_2');
      expect(state.loadSessions).toBe(loadSessions);
    });

    describe('horloge', () => {
      afterEach(() => {
        vi.useRealTimers();
      });

      it('ne dépend que de `now`, jamais de l’heure réelle', () => {
        const events = deepFreeze([...oneOfEach('ses_a'), ...oneOfEach('ses_c')]);
        vi.useFakeTimers();

        vi.setSystemTime(new Date('2020-01-01T00:00:00Z'));
        const first = applyEvents(deepFreeze(populatedState('ses_b')), events, NOW);
        vi.setSystemTime(new Date('2031-06-15T12:00:00Z'));
        const second = applyEvents(deepFreeze(populatedState('ses_b')), events, NOW);

        expect(second).toEqual(first);
        expect(first.state.sessions.ses_c?.time.updated).toBe(NOW);
        expect(first.state.activity.ses_c?.since).toBe(NOW);
      });
    });
  });
});
