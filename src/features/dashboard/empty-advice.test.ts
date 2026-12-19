import { describe, expect, it } from 'vitest';
import { emptyAdvice } from '@/features/dashboard/empty-advice';
import { PERIODS } from '@/features/dashboard/period';
import { SCOPES } from '@/features/dashboard/project-scope';

describe('emptyAdvice', () => {
  it('propose d’abord de regarder plus loin dans le temps, quelle que soit la portée', () => {
    for (const period of ['7d', '30d', '90d'] as const) {
      for (const scope of ['project', 'all'] as const) {
        const advice = emptyAdvice(period, scope);
        expect(advice.title).toBe('Aucune activité sur cette période');
        expect(advice.widen).toBe('period');
      }
    }
  });

  it('propose ensuite de voir les autres projets, une fois tout l’historique regardé', () => {
    const advice = emptyAdvice('all', 'project');
    expect(advice.title).toBe('Aucune activité dans ce projet');
    expect(advice.widen).toBe('scope');
  });

  it('n’a plus rien à élargir quand tout est déjà affiché', () => {
    const advice = emptyAdvice('all', 'all');
    expect(advice.title).toBe('Aucune activité pour l’instant');
    expect(advice.widen).toBeNull();
  });

  it('invite toujours à lancer une conversation', () => {
    for (const { value: period } of PERIODS) {
      for (const { value: scope } of SCOPES) {
        const { title, description } = emptyAdvice(period, scope);
        expect(description).toContain('conversation');
        expect(title.endsWith('.')).toBe(false);
      }
    }
  });
});
