import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionMessage } from '@/api/types';
import { clearGoal, pauseGoal, reviewGoal, saveGoal, startGoal, useGoalStore } from '@/features/goals/goal-store';

const mocks = vi.hoisted(() => ({ active: vi.fn(), diff: vi.fn(), messages: vi.fn(), prompt: vi.fn(), generate: vi.fn(), cancelInbox: vi.fn(), interrupt: vi.fn() }));
vi.mock('@/api/endpoints', () => ({ api: { sessions: mocks } }));
vi.mock('@/state/app-store', () => ({ useAppStore: { getState: () => ({ toast: vi.fn(), reportError: vi.fn() }) } }));
vi.mock('@/state/session-store', () => ({ useSessionStore: { getState: () => ({ sessions: {}, busy: {}, activeID: 's1' }) } }));

beforeEach(() => {
  vi.resetAllMocks(); useGoalStore.setState({ goals: {}, editor: null });
  mocks.active.mockResolvedValue([]); mocks.prompt.mockResolvedValue({}); mocks.cancelInbox.mockResolvedValue(undefined);
  mocks.interrupt.mockResolvedValue(true); mocks.generate.mockResolvedValue({ text: '{"verdict":"complete","reason":"Critères vérifiés."}', cost: 0.01 });
});

const current = () => useGoalStore.getState().goals.s1;
function setGoal(maxTurns = 2) { saveGoal('s1', { objective: 'Tester', criteria: 'Tests verts', mode: 'autonomous', maxTurns, minutes: 1 }); }
function supplyTurn(text = 'Tests verts', outcome = 'succeeded') {
  const request = mocks.prompt.mock.calls.at(-1)?.[1] as { id: string };
  return { data: [
    { type: 'idle', id: 'end', outcome },
    { type: 'assistant', id: 'answer', cost: 0.02, content: [{ type: 'text', text }] },
    { type: 'user', id: request.id },
  ] as SessionMessage[] };
}

describe('goal runtime', () => {
  it('finishes directly from an independent evaluator without a tool-enabled verification turn', async () => {
    setGoal(); mocks.messages.mockImplementationOnce(() => supplyTurn()); startGoal('s1');
    await vi.waitFor(() => expect(current()?.status).toBe('done'));
    expect(mocks.prompt).toHaveBeenCalledOnce(); expect(mocks.generate).toHaveBeenCalledOnce();
    expect((mocks.generate.mock.calls[0]?.[1] as string)).toContain('independent completion evaluator');
    expect(current()?.cost).toBeCloseTo(0.03); expect(current()?.detail).toContain('Critères vérifiés');
  });

  it('continues when the evaluator finds unfinished work, then pauses at the turn limit', async () => {
    setGoal(1); mocks.messages.mockImplementationOnce(() => supplyTurn());
    mocks.generate.mockResolvedValueOnce({ text: '{"verdict":"continue","reason":"Le test ciblé manque."}', cost: 0 });
    startGoal('s1'); await vi.waitFor(() => expect(current()?.status).toBe('paused'));
    expect(mocks.prompt).toHaveBeenCalledOnce(); expect(current()?.detail).toContain('Limite de tours');
  });

  it('réinjecte la dernière évaluation et conserve les compteurs après modification du budget', async () => {
    setGoal();
    mocks.messages.mockImplementation(() => supplyTurn());
    mocks.generate.mockResolvedValueOnce({ text: '{"verdict":"continue","reason":"Vérifier le rendu"}', cost: 0 });
    mocks.generate.mockResolvedValueOnce({ text: '{"verdict":"blocked","reason":"Accès requis"}', cost: 0 });
    startGoal('s1');
    await vi.waitFor(() => expect(current()?.status).toBe('blocked'));
    expect(mocks.prompt.mock.calls[1]?.[1].text).toContain('Vérifier le rendu');
    setGoal(10);
    expect(current()?.checkpoints).toHaveLength(2);
    expect(current()?.turns).toBe(2);
    expect(current()?.cost).toBeCloseTo(0.04);
  });

  it('demande une validation pour une correction sans action observée', async () => {
    saveGoal('s1', { objective: 'Corrige ce bug', criteria: '', mode: 'autonomous', maxTurns: 2, minutes: 1 });
    mocks.messages.mockImplementationOnce(() => supplyTurn('Terminé'));
    startGoal('s1');
    await vi.waitFor(() => expect(current()?.status).toBe('review'));
  });

  it('relit le diff sans réexécuter le travail et ajoute le coût de vérification', async () => {
    setGoal();
    mocks.diff.mockResolvedValue([{ file: 'app.ts', patch: '+ok' }]);
    mocks.generate.mockResolvedValue({ text: 'Contrôle effectué', cost: 0.02 });
    await reviewGoal('s1');
    expect(mocks.prompt).not.toHaveBeenCalled();
    expect(mocks.generate.mock.calls[0]?.[1]).toContain('+ok');
    expect(current()?.cost).toBe(0.02);
    expect(current()?.review).toBe('Contrôle effectué');
  });

  it('marks a real dependency as blocked and preserves the explanation', async () => {
    setGoal(); mocks.messages.mockImplementationOnce(() => supplyTurn('Accès API requis.'));
    mocks.generate.mockResolvedValueOnce({ text: '{"verdict":"blocked","reason":"Une clé API manque."}', cost: 0 });
    startGoal('s1'); await vi.waitFor(() => expect(current()?.status).toBe('blocked'));
    expect(current()?.detail).toBe('Une clé API manque.');
  });

  it('accepts a one-million turn ceiling', () => { setGoal(1_000_000); expect(current()?.maxTurns).toBe(1_000_000); });

  it('cancels the owned pending message and interrupts OpenCode on pause', async () => {
    setGoal(); mocks.messages.mockResolvedValue({ data: [] }); startGoal('s1');
    await vi.waitFor(() => expect(mocks.prompt).toHaveBeenCalledOnce()); const pending = current()?.pendingId;
    await pauseGoal('s1');
    expect(mocks.cancelInbox).toHaveBeenCalledWith('s1', pending, expect.any(AbortSignal));
    expect(mocks.interrupt).toHaveBeenCalledOnce(); expect(current()?.status).toBe('paused'); expect(current()?.pendingId).toBeNull();
  });

  it('clears a saved objective', async () => { setGoal(); await clearGoal('s1'); expect(current()).toBeUndefined(); });
});
