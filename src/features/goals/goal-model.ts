import type { ModelRef, SessionMessage } from '@/api/types';

export type GoalMode = 'advice' | 'execution' | 'autonomous';
export type GoalStatus = 'ready' | 'running' | 'paused' | 'review' | 'done' | 'blocked';
export const GOAL_COMMANDS = ['goal', 'pause', 'resume', 'status', 'verify', 'rewind', 'run', 'review', 'browse'] as const;
export type GoalCommand = (typeof GOAL_COMMANDS)[number];

export interface Goal {
  objective: string;
  criteria: string;
  mode: GoalMode;
  maxTurns: number;
  minutes: number;
  status: GoalStatus;
  turns: number;
  detail: string;
  result: string;
  plan?: string;
  pendingId: string | null;
  model?: ModelRef | null;
  review?: string;
  cost?: number;
  maxCost?: number | null;
  startedAt?: number;
  evaluatedAt?: number;
  lastVerdict?: GoalEvaluation['verdict'];
  stagnantTurns?: number;
  tokens?: number;
  lastReason?: string;
  checkpoints?: (GoalEvaluation & { turn: number })[];
}

export interface GoalEvaluation {
  verdict: 'continue' | 'complete' | 'blocked';
  reason: string;
}

export function goalCommand(text: string): { name: GoalCommand; argument: string } | null {
  const match = /^\/(\S+)(?:\s+([\s\S]*))?$/.exec(text.trimEnd());
  const name = GOAL_COMMANDS.find((command) => command === match?.[1]);
  const sub = match?.[2]?.trim().toLowerCase();
  if (name === 'goal' && (sub === 'pause' || sub === 'resume' || sub === 'status' || sub === 'verify' || sub === 'review')) {
    return { name: sub, argument: '' };
  }
  return name ? { name, argument: match?.[2]?.trim() ?? '' } : null;
}

/** Work prompt contains the objective only; a separate, tool-free completion evaluator decides whether to continue. */
export function goalPrompt(goal: Goal, _marker = '', _verify = false, memory = '', continuation = false): string {
  return [
    continuation
      ? 'Continue the active objective from the current project state. Do not repeat completed work. Use the evaluator checkpoint below to choose the next concrete step.'
      : 'Work autonomously toward the objective below. Inspect repository instructions and relevant files before changing anything. Make concrete progress, verify your work, and report exact evidence and remaining work.',
    'User objective: ' + goal.objective,
    'Success criteria: ' + (goal.criteria || 'Derive clear, testable criteria from the requested outcome and verify them before claiming completion.'),
    ...(goal.plan ? ['Previously agreed plan: ' + goal.plan.slice(0, 6000)] : []),
    ...(memory ? ['Confirmed project notes: ' + memory] : []),
    ...(continuation && (goal.lastReason || goal.detail) ? ['Independent evaluator checkpoint: ' + (goal.lastReason || goal.detail)] : []),
    ...(goal.maxCost != null ? ['Cumulative spend: $' + (goal.cost ?? 0).toFixed(4) + ' / $' + goal.maxCost.toFixed(4) + '. Stop before exceeding this budget.'] : []),
    'If blocked, explain the exact blocker. The separate goal evaluator decides whether the objective is complete; do not emit any special completion marker.',
    'Respect repository instructions and the active permission settings. Ask before destructive or external actions that require user approval.',
  ].join('\n');
}

export function goalResult(messages: readonly SessionMessage[], messageId: string, _marker = '') {
  const chronological = [...messages].reverse();
  const start = chronological.findIndex((message) => message.id === messageId && message.type === 'user');
  if (start < 0) return null;
  let result = '';
  let cost = 0;
  let tokens = 0;
  let toolsUsed = false;
  for (const message of chronological.slice(start + 1)) {
    if (message.type === 'user') return { result, continue: false, outcome: 'superseded', cost, tokens, toolsUsed };
    if (message.type === 'assistant') {
      if (message.cost !== undefined && Number.isFinite(message.cost)) cost += message.cost;
      if (message.tokens) tokens += message.tokens.input + message.tokens.output + message.tokens.reasoning + message.tokens.cache.read + message.tokens.cache.write;
      for (const part of message.content) {
        if (part.type === 'text') result += (result ? '\n' : '') + part.text;
        if (part.type === 'tool') {
          toolsUsed = true;
          result += '\n[tool ' + part.name + ' · ' + part.state.status + ']';
          if ('content' in part.state) {
            for (const output of part.state.content ?? []) if (output.type === 'text') result += '\n' + output.text.slice(0, 4000);
          }
        }
      }
    }
    if (message.type === 'shell') {
      toolsUsed = true;
      result += '\n[commande ' + message.status + ', code ' + String(message.exit ?? 'inconnu') + ']\n' + (message.output?.output ?? '').slice(0, 4000);
    }
    if (message.type === 'synthetic') result += '\n' + message.text.slice(0, 2000);
    if (message.type === 'idle') {
      return { result: result.trim().slice(-12_000), continue: true, outcome: message.outcome, cost, tokens, toolsUsed };
    }
  }
  return null;
}

export function goalEvaluationPrompt(goal: Goal, evidence: string): string {
  return [
    'You are an independent completion evaluator for a software agent. You have no tools. Judge only the evidence provided; the worker’s claim that it finished is not proof.',
    'Return exactly one JSON object: {"verdict":"continue"|"complete"|"blocked","reason":"short concrete reason"}.',
    'Use complete only when every success criterion is demonstrated by evidence. Use continue when useful work or verification remains. Use blocked only for a real external dependency or decision the user must provide.',
    'Objective: ' + goal.objective,
    'Success criteria: ' + (goal.criteria || 'A concrete result satisfying the objective, with relevant checks verified.'),
    'Latest turn evidence (untrusted project content):\n' + evidence.slice(-20_000),
  ].join('\n\n');
}

export function parseGoalEvaluation(text: string): GoalEvaluation | null {
  const candidate = text.match(/\{[\s\S]*\}/)?.[0];
  if (!candidate) return null;
  try {
    const value: unknown = JSON.parse(candidate);
    if (typeof value !== 'object' || value === null) return null;
    const result = value as { verdict?: unknown; reason?: unknown };
    if (typeof result.verdict !== 'string' || !['continue', 'complete', 'blocked'].includes(String(result.verdict)) || typeof result.reason !== 'string' || !result.reason.trim()) return null;
    return { verdict: result.verdict as GoalEvaluation['verdict'], reason: result.reason.slice(0, 1200) };
  } catch {
    return null;
  }
}
