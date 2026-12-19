import { describe, expect, it } from 'vitest';
import type { TurnSummary } from '@/features/chat/timeline';
import { turnDuration, turnFacts } from '@/features/chat/turn-facts';

function summary(overrides: Partial<TurnSummary> = {}): TurnSummary {
  return { durationMs: 42_000, steps: 1, tools: 0, cost: null, tokens: null, agent: null, model: null, ...overrides };
}

describe('turnDuration', () => {
  it('met en forme la durée connue', () => {
    expect(turnDuration(summary())).toBe('42 s');
  });

  it('rend null quand la durée ou le bilan manquent', () => {
    expect(turnDuration(summary({ durationMs: null }))).toBeNull();
    expect(turnDuration(null)).toBeNull();
  });
});

describe('turnFacts', () => {
  it('ne dit rien d’un tour d’une seule étape sans outil ni chiffre connu', () => {
    expect(turnFacts(summary())).toEqual([]);
  });

  it('énumère étapes, outils, jetons et coût dans cet ordre', () => {
    const facts = turnFacts(summary({ steps: 3, tools: 7, tokens: 12_000, cost: 0.25 }));
    expect(facts).toHaveLength(4);
    expect(facts[0]).toBe('3 étapes');
    expect(facts[1]).toBe('7 outils');
    // L'espace entre le nombre et son unité est insécable : on ne fige pas lequel.
    expect(facts[2]).toMatch(/^12\sk jetons$/);
    expect(facts[3]).toMatch(/^0,25\s\$$/);
  });

  it('accorde au singulier', () => {
    expect(turnFacts(summary({ tools: 1, tokens: 1 }))).toEqual(['1 outil', '1 jeton']);
  });

  it('tait un coût nul, qui ne veut pas dire gratuit', () => {
    expect(turnFacts(summary({ cost: 0, tokens: 0 }))).toEqual([]);
  });
});
