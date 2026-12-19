/**
 * Ce que dit la ligne d'en-tête d'une carte d'outil : quel outil, sur quoi, dans quel état,
 * et le chiffre qui résume son résultat. Logique pure : le composant ne fait qu'afficher.
 */
import type { ToolInput, ToolPart } from '@/api/types';
import { parsePatchText } from '@/features/chat/diff-lines';
import { metadataDiffs } from '@/features/chat/tool-diff';
import { booleanField, numberField, textField, toolInput, toolMetadata } from '@/features/chat/tool-fields';
import { contentText, parseGlobOutput, parseShellResult, parseTodos, parseWebResults } from '@/features/chat/tool-output';
import { plural } from '@/lib/format';
import { relativeTo } from '@/lib/path';
import { describeTool } from '@/state/session-reducer';

/** Familles d'outils qui ont un rendu dédié ; tout le reste est `other`. */
export type ToolKind =
  | 'read'
  | 'write'
  | 'edit'
  | 'patch'
  | 'shell'
  | 'glob'
  | 'grep'
  | 'todo'
  | 'subagent'
  | 'websearch'
  | 'webfetch'
  | 'skill'
  | 'question'
  | 'other';

/**
 * `preparing` : le modèle écrit encore les arguments. `interrupted` : l'appel n'a jamais
 * abouti (tour arrêté ou coupé avant la réponse de l'outil).
 */
export type ToolStatus = 'preparing' | 'running' | 'done' | 'error' | 'interrupted';

export interface ToolSummary {
  kind: ToolKind;
  status: ToolStatus;
  /** Verbe à la 3ᵉ personne : « lit », « modifie », « exécute ». */
  verb: string;
  /** Complément libre (commande, motif, description) ; `null` quand `path` en tient lieu. */
  target: string | null;
  /** Fichier visé, tel que donné à l'outil : c'est ce chemin qu'on ouvre. */
  path: string | null;
  /** Le même, relatif au dossier de la conversation : c'est celui qu'on affiche. */
  pathLabel: string | null;
  /** Ligne à laquelle ouvrir le fichier, quand l'appel en vise une. */
  line: number | null;
  /** Résultat en un mot : « 12 fichiers », « l. 40-80 », « code 1 », « 2/5 ». */
  note: string | null;
  noteTone: 'neutral' | 'warn' | 'err';
  additions: number | null;
  deletions: number | null;
  /** Début de l'exécution (ou de l'écriture des arguments), pour le chronomètre. */
  startedAt: number;
  durationMs: number | null;
  /** Première ligne du message d'erreur. */
  error: string | null;
}

const KINDS: Record<string, ToolKind> = {
  read: 'read',
  write: 'write',
  edit: 'edit',
  patch: 'patch',
  shell: 'shell',
  glob: 'glob',
  grep: 'grep',
  todowrite: 'todo',
  subagent: 'subagent',
  websearch: 'websearch',
  webfetch: 'webfetch',
  skill: 'skill',
  question: 'question',
};

export function toolKind(name: string): ToolKind {
  return Object.hasOwn(KINDS, name) ? (KINDS[name] ?? 'other') : 'other';
}

function toolStatus(part: ToolPart, active: boolean): ToolStatus {
  switch (part.state.status) {
    case 'streaming':
      return active ? 'preparing' : 'interrupted';
    case 'running':
      return active ? 'running' : 'interrupted';
    case 'completed':
      return 'done';
    case 'error':
      return 'error';
  }
}

function firstLine(text: string): string {
  const end = text.indexOf('\n');
  return (end === -1 ? text : text.slice(0, end)).trim();
}

interface Outcome {
  note?: string;
  noteTone?: ToolSummary['noteTone'];
  additions?: number;
  deletions?: number;
  line?: number;
}

const READ_RANGE = /, (lines|entries) (\d+)-(\d+)/;

function readOutcome(input: unknown, output: string): Outcome {
  const offset = numberField(input, 'offset');
  const limit = numberField(input, 'limit');
  const line = offset !== undefined && offset > 1 ? offset : undefined;
  const header = firstLine(output);
  const range = READ_RANGE.exec(header);
  if (range) {
    const first = Number(range[2]);
    const last = Number(range[3]);
    if (range[1] === 'entries') return { note: plural(last - first + 1, 'entrée') };
    return { note: `l.\u00a0${first}-${last}`, line: line ?? (first > 1 ? first : undefined) };
  }
  if (/, 0 (lines|entries)/.test(header)) return { note: 'vide', line };
  // Pas encore de résultat : la plage demandée, si le modèle en a donné une.
  if (offset !== undefined && limit !== undefined) return { note: `l.\u00a0${offset}-${offset + limit - 1}`, line };
  if (offset !== undefined && offset > 1) return { note: `dès l.\u00a0${offset}`, line };
  return { line };
}

function shellOutcome(input: unknown, metadata: unknown, content: unknown): Outcome {
  if (booleanField(metadata, 'timeout') === true) return { note: 'délai dépassé', noteTone: 'warn' };
  const { exit } = parseShellResult(content, metadata);
  if (exit !== null && exit !== 0) return { note: `code ${exit}`, noteTone: 'err' };
  if (booleanField(input, 'background') === true) return { note: 'arrière-plan' };
  return {};
}

function diffOutcome(part: ToolPart, input: unknown, metadata: unknown): Outcome {
  const published = metadataDiffs(metadata);
  if (published.length > 0) {
    return {
      additions: published.reduce((sum, diff) => sum + diff.additions, 0),
      deletions: published.reduce((sum, diff) => sum + diff.deletions, 0),
      note: published.length > 1 ? plural(published.length, 'fichier') : undefined,
    };
  }
  if (part.name === 'patch') {
    const files = parsePatchText(textField(input, 'patchText') ?? '');
    if (files.length === 0) return {};
    return {
      additions: files.reduce((sum, diff) => sum + diff.additions, 0),
      deletions: files.reduce((sum, diff) => sum + diff.deletions, 0),
      note: files.length > 1 ? plural(files.length, 'fichier') : undefined,
    };
  }
  if (part.name === 'write' && part.state.status === 'completed') {
    const content = textField(input, 'content');
    if (content === undefined) return {};
    const lines = content.split('\n').length - (content.endsWith('\n') ? 1 : 0);
    return { note: plural(lines, 'ligne') };
  }
  return {};
}

/** Chiffre qui résume le résultat, propre à chaque famille d'outils. */
function outcome(kind: ToolKind, part: ToolPart, input: unknown, metadata: unknown): Outcome {
  const { state } = part;
  const content = state.status === 'completed' || state.status === 'error' ? state.content : undefined;
  const done = state.status === 'completed';
  switch (kind) {
    case 'read':
      return readOutcome(input, done ? contentText(content) : '');
    case 'shell':
      return shellOutcome(input, metadata, content);
    case 'edit':
    case 'write':
    case 'patch':
      return diffOutcome(part, input, metadata);
    case 'glob': {
      if (!done) return {};
      const count = numberField(metadata, 'count') ?? parseGlobOutput(contentText(content)).paths.length;
      return { note: count === 0 ? 'aucun fichier' : plural(count, 'fichier') };
    }
    case 'grep': {
      const matches = numberField(metadata, 'matches');
      if (!done || matches === undefined) return {};
      return { note: matches === 0 ? 'aucun résultat' : plural(matches, 'résultat') };
    }
    case 'websearch': {
      if (!done) return {};
      const count = parseWebResults(contentText(content)).length;
      return { note: count === 0 ? 'aucun résultat' : plural(count, 'résultat') };
    }
    case 'todo': {
      const published = parseTodos(metadata);
      const todos = published.length > 0 ? published : parseTodos(input);
      if (todos.length === 0) return {};
      return { note: `${todos.filter((todo) => todo.status === 'completed').length}/${todos.length}` };
    }
    case 'subagent':
      return { note: textField(input, 'agent') };
    case 'webfetch':
    case 'skill':
    case 'question':
    case 'other':
      return {};
  }
}

/** Fichier unique visé par un correctif, pour pouvoir l'ouvrir depuis l'en-tête. */
function patchedPath(input: unknown, metadata: unknown): string | undefined {
  const published = metadataDiffs(metadata);
  if (published.length === 1) return published[0]?.path;
  if (published.length > 1) return undefined;
  const files = parsePatchText(textField(input, 'patchText') ?? '');
  return files.length === 1 ? (files[0]?.movedTo ?? files[0]?.path) : undefined;
}

function wording(kind: ToolKind, name: string, input: ToolInput): { verb: string; target?: string } {
  // `describeTool` ne connaît pas encore cet outil et dirait « utilise todowrite ».
  if (kind === 'todo') return { verb: 'met à jour les tâches' };
  return describeTool(name, input);
}

function duration(part: ToolPart): number | null {
  const { created, ran, completed } = part.time;
  const start = typeof ran === 'number' ? ran : created;
  if (typeof completed !== 'number' || typeof start !== 'number') return null;
  const elapsed = completed - start;
  return Number.isFinite(elapsed) && elapsed >= 0 ? elapsed : null;
}

/**
 * Résume un appel d'outil pour sa ligne d'en-tête. `active` vient de la chronologie (l'appel
 * est réellement en cours) et `directory` est le dossier de la conversation, pour raccourcir
 * les chemins absolus que donnent les outils.
 */
export function summarizeTool(part: ToolPart, active: boolean, directory: string | null): ToolSummary {
  const kind = toolKind(part.name);
  const input = toolInput(part);
  const metadata = toolMetadata(part);
  const { verb, target } = wording(kind, part.name, input);
  const result = outcome(kind, part, input, metadata);

  const filePath =
    kind === 'read' || kind === 'edit' || kind === 'write'
      ? textField(input, 'path')
      : kind === 'patch'
        ? patchedPath(input, metadata)
        : undefined;

  const { state } = part;
  const failure: unknown = state.status === 'error' ? state.error : undefined;
  const message = firstLine(textField(failure, 'message') ?? '');

  return {
    kind,
    status: toolStatus(part, active),
    verb,
    target: filePath === undefined ? (target ?? null) : null,
    path: filePath ?? null,
    pathLabel: filePath === undefined ? null : relativeTo(directory, filePath),
    line: result.line ?? null,
    note: result.note ?? null,
    noteTone: result.noteTone ?? 'neutral',
    additions: result.additions ?? null,
    deletions: result.deletions ?? null,
    startedAt: typeof part.time.ran === 'number' ? part.time.ran : part.time.created,
    durationMs: duration(part),
    error: message === '' ? null : message,
  };
}
