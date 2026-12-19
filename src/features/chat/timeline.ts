/**
 * Chronologie du fil : transforme la liste plate des messages et la file d'attente en
 * éléments d'affichage. Logique pure, sans React ni DOM.
 *
 * Un « tour » va d'un message de l'utilisateur au message `idle` qui marque le retour au
 * repos de l'agent. Chaque message `assistant` n'est qu'UNE étape du modèle : les étapes
 * d'un même tour sont aplaties en blocs, pour que dix lectures enchaînées sur dix étapes
 * forment une seule liste compacte plutôt que dix messages.
 */
import type {
  AgentSwitchedMessage,
  AssistantMessage,
  CompactionMessage,
  IdleMessage,
  InboxUserItem,
  LocationSwitchedMessage,
  ModelRef,
  ModelSwitchedMessage,
  ReasoningPart,
  SessionMessage,
  ShellMessage,
  SkillMessage,
  StructuredError,
  SyntheticMessage,
  SystemMessage,
  ToolPart,
  UserMessage,
} from '@/api/types';
import { totalTokens } from '@/lib/format';
import { LOCAL_PREFIX } from '@/state/session-reducer';

/** Messages d'information : une ligne discrète dans le fil. */
export type NoteMessage =
  | SyntheticMessage
  | SystemMessage
  | SkillMessage
  | AgentSwitchedMessage
  | ModelSwitchedMessage
  | LocationSwitchedMessage;

export interface ReasoningRow {
  kind: 'reasoning';
  key: string;
  part: ReasoningPart;
  /** Le modèle est en train d'écrire cette réflexion. */
  active: boolean;
}

export interface ToolRow {
  kind: 'tool';
  key: string;
  part: ToolPart;
  /**
   * L'appel est réellement en cours. Un état `streaming` ou `running` sans cela est un
   * reliquat : le tour s'est arrêté avant que l'outil ne réponde.
   */
  active: boolean;
}

export type ActivityRow = ReasoningRow | ToolRow;

export interface TextBlock {
  kind: 'text';
  key: string;
  text: string;
  /** Le modèle écrit encore ce texte : un curseur clignote à la fin. */
  streaming: boolean;
}

/** Suite ininterrompue de réflexions et d'appels d'outils, d'une étape à l'autre. */
export interface ActivityBlock {
  kind: 'activity';
  key: string;
  rows: ActivityRow[];
}

export interface ErrorBlock {
  kind: 'error';
  key: string;
  error: StructuredError;
}

export interface RetryBlock {
  kind: 'retry';
  key: string;
  attempt: number;
  /** Heure prévue du nouvel essai (ms). */
  at: number;
  error: StructuredError;
  /** L'attente est en cours ; sinon le tour s'est arrêté avant le nouvel essai. */
  live: boolean;
}

export interface ShellBlock {
  kind: 'shell';
  key: string;
  message: ShellMessage;
}

export interface CompactionBlock {
  kind: 'compaction';
  key: string;
  message: CompactionMessage;
}

export interface NoteBlock {
  kind: 'note';
  key: string;
  message: NoteMessage;
}

export type TurnBlock = TextBlock | ActivityBlock | ErrorBlock | RetryBlock | ShellBlock | CompactionBlock | NoteBlock;

/** Bilan d'un tour terminé. `null` signifie « inconnu », jamais « zéro ». */
export interface TurnSummary {
  /** Du début du tour au retour au repos. */
  durationMs: number | null;
  steps: number;
  tools: number;
  /** Coût cumulé des étapes, en dollars. */
  cost: number | null;
  /** Jetons facturés cumulés. */
  tokens: number | null;
  agent: string | null;
  model: ModelRef | null;
}

export interface Turn {
  /** Identifiant du premier message du tour : stable tant que l'historique chargé ne change pas. */
  key: string;
  /** `null` quand le tour n'a pas été ouvert par l'utilisateur, ou que son début n'est pas chargé. */
  user: UserMessage | null;
  blocks: TurnBlock[];
  /** Message de fin de tour ; `null` tant que l'agent n'est pas revenu au repos. */
  end: IdleMessage | null;
  summary: TurnSummary | null;
  startedAt: number;
  /** Ce tour commence un autre jour (calendrier local) que le précédent. */
  newDay: boolean;
}

export interface PendingEntry {
  key: string;
  item: InboxUserItem;
  /** Écho local : le message est en route vers le serveur, pas encore en file. */
  sending: boolean;
}

export interface Timeline {
  turns: Turn[];
  pending: PendingEntry[];
}

interface Draft {
  key: string;
  user: UserMessage | null;
  startedAt: number;
  blocks: TurnBlock[];
  steps: AssistantMessage[];
}

function isUnfinished(message: AssistantMessage): boolean {
  return message.time.completed === undefined && message.finish === undefined && message.error === undefined;
}

/**
 * Étape sur laquelle l'agent travaille : la dernière depuis le dernier retour au repos.
 * Les étapes s'enchaînent sans jamais se chevaucher, toute autre est donc terminée, même
 * si l'événement qui l'annonçait a été manqué.
 */
function currentStepID(messages: readonly SessionMessage[]): string | null {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (!message || message.type === 'idle') return null;
    if (message.type === 'assistant') return message.id;
  }
  return null;
}

function appendRow(blocks: TurnBlock[], row: ActivityRow): void {
  const last = blocks[blocks.length - 1];
  if (last?.kind === 'activity') last.rows.push(row);
  else blocks.push({ kind: 'activity', key: `rows:${row.key}`, rows: [row] });
}

function appendStep(blocks: TurnBlock[], message: AssistantMessage, current: boolean): void {
  const unfinished = isUnfinished(message);
  const live = current && unfinished;
  const last = message.content.length - 1;
  message.content.forEach((part, index) => {
    const key = `${message.id}:${index}`;
    switch (part.type) {
      case 'text': {
        const streaming = live && index === last;
        // Un bloc ouvert puis laissé vide par le modèle ne mérite pas un paragraphe.
        if (part.text.trim() !== '' || streaming) blocks.push({ kind: 'text', key, text: part.text, streaming });
        break;
      }
      case 'reasoning': {
        const active = live && index === last && part.time?.completed === undefined;
        // Certains modèles ne livrent pas leur réflexion : rien à déplier, rien à montrer.
        if (part.text.trim() !== '' || active) appendRow(blocks, { kind: 'reasoning', key, part, active });
        break;
      }
      case 'tool': {
        // L'étape peut être close (le modèle a fini d'écrire) alors que l'outil tourne encore.
        const active = current && (part.state.status === 'streaming' || part.state.status === 'running');
        appendRow(blocks, { kind: 'tool', key: `${message.id}:tool:${part.id}`, part, active });
        break;
      }
    }
  });
  if (message.error) blocks.push({ kind: 'error', key: `${message.id}:error`, error: message.error });
  if (message.retry && unfinished) {
    const { attempt, at, error } = message.retry;
    blocks.push({ kind: 'retry', key: `${message.id}:retry`, attempt, at, error, live });
  }
}

/** Total facturé d'un usage, ou `null` si le serveur l'a livré incomplet. */
function billedTokens(usage: AssistantMessage['tokens']): number | null {
  if (!usage || typeof usage.cache !== 'object' || usage.cache === null) return null;
  const total = totalTokens(usage);
  return Number.isFinite(total) ? total : null;
}

function summarize(draft: Draft, end: IdleMessage): TurnSummary {
  let tools = 0;
  let cost: number | null = null;
  let tokens: number | null = null;
  for (const step of draft.steps) {
    tools += step.content.filter((part) => part.type === 'tool').length;
    if (typeof step.cost === 'number' && Number.isFinite(step.cost)) cost = (cost ?? 0) + step.cost;
    const billed = billedTokens(step.tokens);
    if (billed !== null) tokens = (tokens ?? 0) + billed;
  }
  const duration = end.time.created - draft.startedAt;
  const lastStep = draft.steps[draft.steps.length - 1];
  return {
    durationMs: Number.isFinite(duration) && duration >= 0 ? duration : null,
    steps: draft.steps.length,
    tools,
    cost,
    tokens,
    agent: lastStep?.agent ? lastStep.agent : null,
    model: lastStep?.model.id ? lastStep.model : null,
  };
}

/**
 * Dernier message que l'utilisateur vient d'envoyer depuis cet écran (écho local encore en
 * route), ou `null`. Son arrivée ramène le fil en bas : qui envoie veut voir la suite.
 */
export function latestSentKey(pending: readonly PendingEntry[]): string | null {
  for (let index = pending.length - 1; index >= 0; index -= 1) {
    const entry = pending[index];
    if (entry?.sending) return entry.key;
  }
  return null;
}

function startOfDay(timestamp: number): number {
  const date = new Date(timestamp);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

function finishTurn(draft: Draft, end: IdleMessage | null, previous: Turn | undefined): Turn {
  let blocks = draft.blocks;
  const last = blocks[blocks.length - 1];
  // L'échec d'un tour répète presque toujours l'erreur de sa dernière étape : la fin du
  // tour la montre déjà, inutile de l'afficher deux fois de suite.
  if (end?.outcome === 'failed' && end.error && last?.kind === 'error' && last.error.message === end.error.message) {
    blocks = blocks.slice(0, -1);
  }
  return {
    key: draft.key,
    user: draft.user,
    blocks,
    end,
    summary: end && draft.steps.length > 0 ? summarize(draft, end) : null,
    startedAt: draft.startedAt,
    newDay: previous !== undefined && startOfDay(previous.startedAt) !== startOfDay(draft.startedAt),
  };
}

function openDraft(first: SessionMessage, user: UserMessage | null): Draft {
  return { key: first.id, user, startedAt: first.time.created, blocks: [], steps: [] };
}

/**
 * Regroupe les messages en tours et la file d'attente en entrées « en attente ».
 * `busy` indique que l'agent tourne : sans cela rien n'est présenté comme « en cours ».
 */
export function buildTimeline(
  messages: readonly SessionMessage[],
  pending: readonly InboxUserItem[],
  busy: boolean,
): Timeline {
  const currentID = busy ? currentStepID(messages) : null;
  const turns: Turn[] = [];
  const state: { draft: Draft | null } = { draft: null };

  const close = (end: IdleMessage | null): void => {
    if (!state.draft) return;
    turns.push(finishTurn(state.draft, end, turns[turns.length - 1]));
    state.draft = null;
  };
  /** Tour en cours, ouvert au besoin par un message qui ne vient pas de l'utilisateur. */
  const turnFor = (message: SessionMessage): Draft => {
    state.draft ??= openDraft(message, null);
    return state.draft;
  };

  for (const message of messages) {
    switch (message.type) {
      case 'user':
        // Un message remis en cours de route (mode « orienter ») ouvre lui aussi un tour :
        // ce qui suit lui répond.
        close(null);
        state.draft = openDraft(message, message);
        break;
      case 'idle':
        if (state.draft) {
          close(message);
        } else if (message.outcome !== 'succeeded') {
          // Fin d'un tour dont le début n'est pas chargé : un échec reste à signaler.
          state.draft = openDraft(message, null);
          close(message);
        }
        break;
      case 'assistant': {
        const draft = turnFor(message);
        draft.steps.push(message);
        appendStep(draft.blocks, message, message.id === currentID);
        break;
      }
      case 'shell':
        turnFor(message).blocks.push({ kind: 'shell', key: message.id, message });
        break;
      case 'compaction':
        turnFor(message).blocks.push({ kind: 'compaction', key: message.id, message });
        break;
      case 'synthetic':
      case 'system':
      case 'skill':
      case 'agent-switched':
      case 'model-switched':
      case 'location-switched':
        turnFor(message).blocks.push({ kind: 'note', key: message.id, message });
        break;
    }
  }
  close(null);

  return {
    turns,
    pending: pending.map((item) => ({ key: item.id, item, sending: item.id.startsWith(LOCAL_PREFIX) })),
  };
}
