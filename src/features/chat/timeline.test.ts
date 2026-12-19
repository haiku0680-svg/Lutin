/** Tests de `timeline.ts` : regroupement en tours, états « en cours », bilans. */
import { describe, expect, it } from 'vitest';
import type {
  AssistantMessage,
  AssistantPart,
  IdleMessage,
  InboxUserItem,
  SessionMessage,
  ToolPart,
  UserMessage,
} from '@/api/types';
import { shareStructure } from '@/features/chat/structural-sharing';
import { buildTimeline, latestSentKey, type ActivityBlock, type TurnBlock } from '@/features/chat/timeline';

const MODEL = { id: 'seaglass', providerID: 'opencode' };

function user(id: string, created: number, text = 'Bonjour'): UserMessage {
  return { id, type: 'user', time: { created }, text };
}

function step(id: string, created: number, content: AssistantPart[], extra: Partial<AssistantMessage> = {}): AssistantMessage {
  return {
    id,
    type: 'assistant',
    time: { created, completed: created + 500 },
    agent: 'build',
    model: MODEL,
    content,
    finish: 'stop',
    ...extra,
  };
}

/** Étape que le modèle n'a pas terminée. */
function openStep(id: string, created: number, content: AssistantPart[], extra: Partial<AssistantMessage> = {}): AssistantMessage {
  return { id, type: 'assistant', time: { created }, agent: 'build', model: MODEL, content, ...extra };
}

function idle(id: string, created: number, outcome: IdleMessage['outcome'] = 'succeeded', message?: string): IdleMessage {
  return { id, type: 'idle', time: { created }, outcome, error: message ? { type: 'provider', message } : undefined };
}

function tool(id: string, status: ToolPart['state']['status'] = 'completed'): ToolPart {
  const time = { created: 1, ran: 2, completed: 3 };
  switch (status) {
    case 'streaming':
      return { type: 'tool', id, name: 'read', state: { status, input: '{"path":"a' }, time: { created: 1 } };
    case 'running':
      return { type: 'tool', id, name: 'read', state: { status, input: { path: 'a.ts' }, metadata: {} }, time: { created: 1, ran: 2 } };
    case 'error':
      return { type: 'tool', id, name: 'read', state: { status, input: { path: 'a.ts' }, error: { type: 'tool', message: 'Introuvable' } }, time };
    case 'completed':
      return { type: 'tool', id, name: 'read', state: { status, input: { path: 'a.ts' }, content: [{ type: 'text', text: 'ok' }] }, time };
  }
}

function kinds(blocks: TurnBlock[]): string[] {
  return blocks.map((block) => block.kind);
}

function activity(block: TurnBlock | undefined): ActivityBlock {
  if (block?.kind !== 'activity') throw new Error(`bloc d'activité attendu, reçu ${block?.kind ?? 'rien'}`);
  return block;
}

describe('buildTimeline — regroupement en tours', () => {
  it('rend une chronologie vide pour un fil vide', () => {
    expect(buildTimeline([], [], false)).toEqual({ turns: [], pending: [] });
  });

  it('forme un tour du message utilisateur jusqu’au retour au repos', () => {
    const messages: SessionMessage[] = [
      user('u1', 1000),
      step('a1', 1100, [{ type: 'text', text: 'Je regarde.' }, tool('t1')]),
      step('a2', 1600, [{ type: 'text', text: 'Voilà.' }]),
      idle('i1', 2200),
      user('u2', 5000),
    ];
    const { turns } = buildTimeline(messages, [], false);
    expect(turns.map((turn) => turn.key)).toEqual(['u1', 'u2']);
    expect(turns[0]?.user?.id).toBe('u1');
    expect(turns[0]?.end?.id).toBe('i1');
    expect(kinds(turns[0]?.blocks ?? [])).toEqual(['text', 'activity', 'text']);
    expect(turns[1]?.end).toBeNull();
    expect(turns[1]?.summary).toBeNull();
  });

  it('enchaîne les outils de plusieurs étapes dans une seule suite', () => {
    const messages: SessionMessage[] = [
      user('u1', 1000),
      step('a1', 1100, [{ type: 'reasoning', text: 'Voyons.', time: { created: 1100, completed: 1150 } }, tool('t1')]),
      step('a2', 1200, [tool('t2')]),
      step('a3', 1300, [tool('t3'), { type: 'text', text: 'Fini.' }]),
    ];
    const { turns } = buildTimeline(messages, [], false);
    const blocks = turns[0]?.blocks ?? [];
    expect(kinds(blocks)).toEqual(['activity', 'text']);
    expect(activity(blocks[0]).rows.map((row) => row.key)).toEqual(['a1:0', 'a1:tool:t1', 'a2:tool:t2', 'a3:tool:t3']);
  });

  it('ouvre un tour sans utilisateur quand le début du tour n’est pas chargé', () => {
    const messages: SessionMessage[] = [step('a7', 900, [{ type: 'text', text: 'Suite.' }]), idle('i1', 1500), user('u2', 2000)];
    const { turns } = buildTimeline(messages, [], false);
    expect(turns).toHaveLength(2);
    expect(turns[0]?.user).toBeNull();
    expect(turns[0]?.key).toBe('a7');
    expect(turns[0]?.end?.id).toBe('i1');
  });

  it('ignore un retour au repos réussi sans tour, mais signale un échec orphelin', () => {
    expect(buildTimeline([idle('i0', 10)], [], false).turns).toEqual([]);
    const { turns } = buildTimeline([idle('i0', 10, 'failed', 'Quota dépassé')], [], false);
    expect(turns).toHaveLength(1);
    expect(turns[0]?.blocks).toEqual([]);
    expect(turns[0]?.end?.outcome).toBe('failed');
    expect(turns[0]?.summary).toBeNull();
  });

  it('fait d’un message remis en cours de route le début d’un nouveau tour', () => {
    const messages: SessionMessage[] = [
      user('u1', 1000),
      step('a1', 1100, [tool('t1')]),
      user('u2', 1500, 'Plutôt en français'),
      step('a2', 1600, [{ type: 'text', text: 'Entendu.' }]),
      idle('i1', 2000),
    ];
    const { turns } = buildTimeline(messages, [], false);
    expect(turns.map((turn) => [turn.key, turn.end?.id ?? null])).toEqual([
      ['u1', null],
      ['u2', 'i1'],
    ]);
    expect(turns[1]?.summary?.steps).toBe(1);
  });

  it('range commandes, compactages et informations dans le tour ouvert, ou à part au repos', () => {
    const messages: SessionMessage[] = [
      { id: 'm0', type: 'model-switched', time: { created: 10 }, model: MODEL },
      { id: 's0', type: 'shell', time: { created: 20 }, shellID: 'sh', command: 'ls', status: 'exited', exit: 0 },
      user('u1', 1000),
      step('a1', 1100, [tool('t1')]),
      { id: 'c1', type: 'compaction', time: { created: 1200 }, status: 'completed', reason: 'auto' },
      { id: 'y1', type: 'synthetic', time: { created: 1300 }, text: 'Rappel' },
      { id: 'k1', type: 'skill', time: { created: 1350 }, skill: 'revue', name: 'Revue', text: '…' },
      step('a2', 1400, [tool('t2')]),
      idle('i1', 2000),
    ];
    const { turns } = buildTimeline(messages, [], false);
    expect(turns).toHaveLength(2);
    expect(turns[0]?.user).toBeNull();
    expect(kinds(turns[0]?.blocks ?? [])).toEqual(['note', 'shell']);
    expect(kinds(turns[1]?.blocks ?? [])).toEqual(['activity', 'compaction', 'note', 'note', 'activity']);
  });

  it('écarte les textes et réflexions vides une fois l’étape terminée', () => {
    const messages: SessionMessage[] = [
      user('u1', 1000),
      step('a1', 1100, [{ type: 'reasoning', text: '' }, { type: 'text', text: '  \n' }, { type: 'text', text: 'Réponse.' }]),
    ];
    const blocks = buildTimeline(messages, [], false).turns[0]?.blocks ?? [];
    expect(blocks).toEqual([{ kind: 'text', key: 'a1:2', text: 'Réponse.', streaming: false }]);
  });

  it('marque le changement de jour entre deux tours', () => {
    const monday = new Date(2026, 10, 30, 23, 50).getTime();
    const tuesday = new Date(2026, 11, 1, 0, 10).getTime();
    const messages: SessionMessage[] = [user('u1', monday), idle('i1', monday + 1000), user('u2', tuesday), user('u3', tuesday + 1000)];
    const { turns } = buildTimeline(messages, [], false);
    expect(turns.map((turn) => turn.newDay)).toEqual([false, true, false]);
  });
});

describe('buildTimeline — ce qui est en cours', () => {
  const streamingStep = openStep('a2', 1600, [{ type: 'reasoning', text: 'Hmm', time: { created: 1600 } }]);

  it('ne montre rien en cours quand l’agent est au repos', () => {
    const messages: SessionMessage[] = [user('u1', 1000), openStep('a1', 1100, [{ type: 'text', text: 'Je comm' }, tool('t1', 'running')])];
    const blocks = buildTimeline(messages, [], false).turns[0]?.blocks ?? [];
    expect(blocks[0]).toMatchObject({ kind: 'text', streaming: false });
    expect(activity(blocks[1]).rows[0]).toMatchObject({ kind: 'tool', active: false });
  });

  it('marque le dernier texte de l’étape en cours comme en train de s’écrire', () => {
    const messages: SessionMessage[] = [
      user('u1', 1000),
      openStep('a1', 1100, [{ type: 'text', text: 'Premier paragraphe' }, tool('t1'), { type: 'text', text: 'Je comm' }]),
    ];
    const blocks = buildTimeline(messages, [], true).turns[0]?.blocks ?? [];
    expect(blocks[0]).toMatchObject({ kind: 'text', streaming: false });
    expect(blocks[2]).toMatchObject({ kind: 'text', streaming: true });
  });

  it('garde un texte vide tant qu’il s’écrit, pour y poser le curseur', () => {
    const messages: SessionMessage[] = [user('u1', 1000), openStep('a1', 1100, [{ type: 'text', text: '' }])];
    expect(buildTimeline(messages, [], true).turns[0]?.blocks).toEqual([{ kind: 'text', key: 'a1:0', text: '', streaming: true }]);
  });

  it('ne tient pour en cours que la dernière étape depuis le dernier retour au repos', () => {
    const messages: SessionMessage[] = [
      user('u1', 1000),
      openStep('a1', 1100, [tool('t1', 'running')]),
      streamingStep,
    ];
    const blocks = buildTimeline(messages, [], true).turns[0]?.blocks ?? [];
    const rows = activity(blocks[0]).rows;
    expect(rows[0]).toMatchObject({ kind: 'tool', active: false });
    expect(rows[1]).toMatchObject({ kind: 'reasoning', active: true });
  });

  it('considère tout terminé après un retour au repos, même si l’agent repart', () => {
    const messages: SessionMessage[] = [user('u1', 1000), openStep('a1', 1100, [tool('t1', 'streaming')]), idle('i1', 1500, 'interrupted')];
    const blocks = buildTimeline(messages, [], true).turns[0]?.blocks ?? [];
    expect(activity(blocks[0]).rows[0]).toMatchObject({ active: false });
  });

  it('laisse en cours l’outil d’une étape déjà close par le modèle', () => {
    const messages: SessionMessage[] = [user('u1', 1000), step('a1', 1100, [tool('t1', 'running')], { finish: 'tool-calls' })];
    const blocks = buildTimeline(messages, [], true).turns[0]?.blocks ?? [];
    expect(activity(blocks[0]).rows[0]).toMatchObject({ kind: 'tool', active: true });
  });

  it('referme une réflexion dès qu’autre chose la suit ou qu’elle est datée', () => {
    const done = openStep('a1', 1100, [
      { type: 'reasoning', text: 'A', time: { created: 1100 } },
      { type: 'reasoning', text: 'B', time: { created: 1150, completed: 1190 } },
    ]);
    const rows = activity(buildTimeline([user('u1', 1000), done], [], true).turns[0]?.blocks[0]).rows;
    expect(rows.map((row) => row.active)).toEqual([false, false]);
  });

  it('annonce un nouvel essai tant que l’étape n’a pas abouti', () => {
    const retry = { attempt: 2, at: 9000, error: { type: 'provider', message: 'Surcharge' } };
    const waiting = openStep('a1', 1100, [], { retry });
    expect(buildTimeline([user('u1', 1000), waiting], [], true).turns[0]?.blocks).toEqual([
      { kind: 'retry', key: 'a1:retry', attempt: 2, at: 9000, error: retry.error, live: true },
    ]);
    expect(buildTimeline([user('u1', 1000), waiting], [], false).turns[0]?.blocks[0]).toMatchObject({ kind: 'retry', live: false });
    const finished = step('a1', 1100, [{ type: 'text', text: 'Ouf.' }], { retry });
    expect(kinds(buildTimeline([user('u1', 1000), finished], [], true).turns[0]?.blocks ?? [])).toEqual(['text']);
  });
});

describe('buildTimeline — erreurs et bilans', () => {
  const failure = { type: 'provider', message: 'Clé invalide' };

  it('montre l’erreur d’une étape tant que le tour continue', () => {
    const messages: SessionMessage[] = [user('u1', 1000), step('a1', 1100, [tool('t1')], { error: failure, finish: 'error' })];
    expect(kinds(buildTimeline(messages, [], true).turns[0]?.blocks ?? [])).toEqual(['activity', 'error']);
  });

  it('ne répète pas l’erreur de la dernière étape quand le tour échoue pour la même raison', () => {
    const messages: SessionMessage[] = [
      user('u1', 1000),
      step('a1', 1100, [tool('t1')], { error: failure, finish: 'error' }),
      idle('i1', 1400, 'failed', failure.message),
    ];
    const turn = buildTimeline(messages, [], false).turns[0];
    expect(kinds(turn?.blocks ?? [])).toEqual(['activity']);
    expect(turn?.end?.error?.message).toBe('Clé invalide');
  });

  it('garde l’erreur d’étape quand le tour échoue pour une autre raison', () => {
    const messages: SessionMessage[] = [
      user('u1', 1000),
      step('a1', 1100, [], { error: failure, finish: 'error' }),
      idle('i1', 1400, 'failed', 'Connexion perdue'),
    ];
    expect(kinds(buildTimeline(messages, [], false).turns[0]?.blocks ?? [])).toEqual(['error']);
  });

  it('résume un tour terminé : durée, étapes, outils, coût et jetons', () => {
    const tokens = { input: 100, output: 40, reasoning: 10, cache: { read: 900, write: 50 } };
    const messages: SessionMessage[] = [
      user('u1', 1000),
      step('a1', 1100, [tool('t1'), tool('t2')], { cost: 0.25, tokens }),
      step('a2', 1600, [tool('t3'), { type: 'text', text: 'Fini.' }], { cost: 0.5, tokens, agent: 'plan' }),
      idle('i1', 43_000),
    ];
    expect(buildTimeline(messages, [], false).turns[0]?.summary).toEqual({
      durationMs: 42_000,
      steps: 2,
      tools: 3,
      cost: 0.75,
      tokens: 400,
      agent: 'plan',
      model: MODEL,
    });
  });

  it('laisse coût et jetons inconnus quand aucune étape ne les donne', () => {
    const messages: SessionMessage[] = [user('u1', 1000), step('a1', 1100, [{ type: 'text', text: 'Ok' }]), idle('i1', 1500)];
    expect(buildTimeline(messages, [], false).turns[0]?.summary).toMatchObject({ cost: null, tokens: null, tools: 0, durationMs: 500 });
  });

  it('ignore un usage de jetons livré incomplet plutôt que de planter', () => {
    const broken = { input: 5, output: 5, reasoning: 0 } as unknown as AssistantMessage['tokens'];
    const messages: SessionMessage[] = [user('u1', 1000), step('a1', 1100, [], { tokens: broken }), idle('i1', 1500)];
    expect(buildTimeline(messages, [], false).turns[0]?.summary?.tokens).toBeNull();
  });

  it('mesure la durée depuis la première étape quand le message utilisateur manque', () => {
    const messages: SessionMessage[] = [step('a1', 4000, [{ type: 'text', text: 'Suite' }]), idle('i1', 9000)];
    expect(buildTimeline(messages, [], false).turns[0]?.summary?.durationMs).toBe(5000);
  });

  it('ne résume pas un tour sans aucune étape', () => {
    expect(buildTimeline([user('u1', 1000), idle('i1', 1200)], [], false).turns[0]?.summary).toBeNull();
  });
});

describe('buildTimeline — messages en attente', () => {
  it('distingue l’écho local des messages réellement en file', () => {
    const base = { sessionID: 's', time: { created: 1 }, type: 'user' as const, payload: { text: 'Encore une chose' } };
    const pending: InboxUserItem[] = [
      { ...base, id: 'msg_queue_1', delivery: 'queue' },
      { ...base, id: 'local:send:3', delivery: 'steer' },
    ];
    expect(buildTimeline([], pending, true).pending).toEqual([
      { key: 'msg_queue_1', item: pending[0], sending: false },
      { key: 'local:send:3', item: pending[1], sending: true },
    ]);
  });
});

describe('latestSentKey', () => {
  const base = { sessionID: 's', time: { created: 1 }, type: 'user' as const, payload: { text: 'Encore' }, delivery: 'queue' as const };

  it('désigne le dernier écho local, même suivi de messages déjà en file', () => {
    const pending: InboxUserItem[] = [
      { ...base, id: 'local:send:1' },
      { ...base, id: 'local:send:2' },
      { ...base, id: 'msg_queue_1' },
    ];
    expect(latestSentKey(buildTimeline([], pending, true).pending)).toBe('local:send:2');
  });

  it('ne désigne rien quand tout est déjà en file', () => {
    expect(latestSentKey(buildTimeline([], [{ ...base, id: 'msg_queue_1' }], true).pending)).toBeNull();
    expect(latestSentKey([])).toBeNull();
  });
});

describe('buildTimeline — relecture identique', () => {
  // « Nouveautés plus bas » suit la référence du dernier tour : une resynchronisation qui
  // renvoie des copies identiques des messages ne doit pas la changer.
  it('garde la référence du dernier tour et de la file quand les messages sont des copies', () => {
    const messages: SessionMessage[] = [user('u1', 1000), step('a1', 1100, [{ type: 'text', text: 'Voilà.' }, tool('t1')]), idle('i1', 2000)];
    const first = buildTimeline(messages, [], false);
    const copies = structuredClone(messages);
    const again = shareStructure(first, buildTimeline(copies, [], false));
    expect(again.turns[again.turns.length - 1]).toBe(first.turns[first.turns.length - 1]);
    expect(again.pending).toBe(first.pending);
  });

  it('change la référence du dernier tour quand son contenu change', () => {
    const messages: SessionMessage[] = [user('u1', 1000), openStep('a1', 1100, [{ type: 'text', text: 'Voi' }])];
    const first = buildTimeline(messages, [], true);
    const grown: SessionMessage[] = [user('u1', 1000), openStep('a1', 1100, [{ type: 'text', text: 'Voilà' }])];
    const again = shareStructure(first, buildTimeline(grown, [], true));
    expect(again.turns[0]).not.toBe(first.turns[0]);
  });
});