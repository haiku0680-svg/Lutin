import { describe, expect, it } from 'vitest';
import type { SessionMessage } from '@/api/types';
import { goalCommand, goalEvaluationPrompt, goalResult, parseGoalEvaluation, type Goal } from '@/features/goals/goal-model';

const messages = (text: string, outcome = 'succeeded'): SessionMessage[] => [
  { type: 'idle', id: 'end', outcome },
  { type: 'assistant', id: 'answer', content: [{ type: 'text', text }] },
  { type: 'user', id: 'msg_own' },
] as SessionMessage[];

describe('goal commands and evaluator', () => {
  it('recognizes the goal condition and rejects similar command names', () => {
    expect(goalCommand('/goal Improve tests\nVerify lint')).toEqual({ name: 'goal', argument: 'Improve tests\nVerify lint' });
    expect(goalCommand(' /goal literal')).toBeNull(); expect(goalCommand('/goals-not-a-command')).toBeNull();
  });
  it('interprète les sous-commandes sans remplacer un objectif', () => {
    expect(goalCommand('/goal verify')).toEqual({ name: 'verify', argument: '' });
    expect(goalCommand('/goal pause')).toEqual({ name: 'pause', argument: '' });
    expect(goalCommand('/goal verify my project')?.name).toBe('goal');
    expect(parseGoalEvaluation('{"verdict":"complete","reason":" "}')).toBeNull();
  });
  it('asks a separate evaluator to check evidence without trusting the worker claim', () => {
    const goal = { objective: 'Fix tests', criteria: 'All tests pass' } as Goal;
    const prompt = goalEvaluationPrompt(goal, 'Worker says complete.');
    expect(prompt).toContain('You have no tools'); expect(prompt).toContain('not proof'); expect(prompt).toContain('All tests pass');
  });
  it('parses valid evaluator JSON and rejects malformed verdicts', () => {
    expect(parseGoalEvaluation('Result: {"verdict":"complete","reason":"Tests pass."}')).toEqual({ verdict: 'complete', reason: 'Tests pass.' });
    expect(parseGoalEvaluation('{"verdict":"maybe","reason":"?"}')).toBeNull();
  });
});

describe('goal result', () => {
  it('collects turn text and cost without requiring a self-reported marker', () => {
    const turn = messages('Tests verts'); turn[1] = { ...turn[1]!, cost: 0.02 } as SessionMessage;
    expect(goalResult(turn, 'msg_own')).toEqual({ result: 'Tests verts', continue: true, outcome: 'succeeded', cost: 0.02, tokens: 0, toolsUsed: false });
  });
  it('waits for the owned user turn and end-of-turn event', () => {
    expect(goalResult(messages('result'), 'msg_missing')).toBeNull();
    expect(goalResult(messages('result').slice(1), 'msg_own')).toBeNull();
    const [idle, answer, user] = messages('superseded');
    const timeline = [idle!, answer!, { ...user!, id: 'other', type: 'user' }, user!] as SessionMessage[];
    expect(goalResult(timeline, 'msg_own')?.outcome).toBe('superseded');
  });
});
