import { describe, expect, it } from 'vitest';
import type { SessionStats } from '@/api/types';
import { emptyStats, isEmptyStats, parseActivity, parseStats } from '@/features/dashboard/stats-shape';

/** Une réponse du serveur telle qu'il la renvoie quand tout va bien. */
const RESPONSE: SessionStats = {
  range: { from: 1_700_000_000_000, to: 1_800_000_000_000 },
  sessions: 3,
  subagents: 1,
  prompts: 12,
  steps: 80,
  tokens: { input: 1000, output: 200, reasoning: 50, cache: { read: 9000, write: 300 } },
  cost: 1.25,
  tools: {
    mode: 'detail',
    totals: { calls: 12, succeeded: 10, failed: 1, unfinished: 1 },
    usage: [
      { name: 'shell', calls: 10, succeeded: 8, failed: 1, unfinished: 1, durationP50: 74.5 },
      { name: 'read', calls: 2, succeeded: 2, failed: 0, unfinished: 0, durationP50: 0 },
    ],
  },
  activeDays: 2,
  streak: 2,
  activity: [
    { date: '2026-12-02', steps: 30 },
    { date: '2026-12-03', steps: 50 },
  ],
  models: [
    {
      model: { id: 'sonnet', providerID: 'anthropic', variant: 'high' },
      steps: 80,
      tokens: { input: 1000, output: 200, reasoning: 50, cache: { read: 9000, write: 300 } },
      cost: 1.25,
    },
  ],
};

describe('parseStats', () => {
  it('rend à l’identique une réponse bien formée', () => {
    expect(parseStats(RESPONSE)).toEqual(RESPONSE);
  });

  it('ne garde rien de l’objet reçu : le résultat peut être modifié sans toucher la réponse', () => {
    const parsed = parseStats(RESPONSE);
    expect(parsed).not.toBe(RESPONSE);
    expect(parsed.tokens).not.toBe(RESPONSE.tokens);
    expect(parsed.activity).not.toBe(RESPONSE.activity);
  });

  it('lève une erreur lisible si la réponse n’est pas un objet', () => {
    for (const value of [null, undefined, 'stats', 42, true, [RESPONSE]]) {
      expect(() => parseStats(value)).toThrow('statistiques illisibles');
    }
  });

  it('donne des zéros pour une réponse vide', () => {
    expect(parseStats({})).toEqual(emptyStats());
  });

  it('ramène à zéro les nombres absents, négatifs, non finis ou mal typés', () => {
    const parsed = parseStats({
      sessions: -3,
      subagents: null,
      prompts: Number.NaN,
      steps: Number.POSITIVE_INFINITY,
      cost: '12',
      activeDays: {},
      streak: [],
      tokens: { input: -1, output: '200', reasoning: undefined, cache: null },
    });
    expect(parsed.sessions).toBe(0);
    expect(parsed.subagents).toBe(0);
    expect(parsed.prompts).toBe(0);
    expect(parsed.steps).toBe(0);
    expect(parsed.cost).toBe(0);
    expect(parsed.activeDays).toBe(0);
    expect(parsed.streak).toBe(0);
    expect(parsed.tokens).toEqual({ input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } });
  });

  it('arrondit les compteurs mais garde le coût tel quel', () => {
    const parsed = parseStats({ sessions: 2.6, steps: 7.2, cost: 0.1234 });
    expect(parsed.sessions).toBe(3);
    expect(parsed.steps).toBe(7);
    expect(parsed.cost).toBe(0.1234);
  });

  describe('outils', () => {
    it('traite un mode inconnu ou absent comme « rien de relevé »', () => {
      expect(parseStats({}).tools).toEqual({ mode: 'none' });
      expect(parseStats({ tools: { mode: 'verbose', totals: { calls: 4 } } }).tools).toEqual({ mode: 'none' });
      expect(parseStats({ tools: 'detail' }).tools).toEqual({ mode: 'none' });
    });

    it('ne garde que les totaux en mode résumé', () => {
      const parsed = parseStats({
        tools: { mode: 'summary', totals: { calls: 4, succeeded: 3, failed: 1 }, usage: [{ name: 'shell', calls: 4 }] },
      });
      expect(parsed.tools).toEqual({ mode: 'summary', totals: { calls: 4, succeeded: 3, failed: 1, unfinished: 0 } });
    });

    it('accepte un détail sans liste d’outils', () => {
      expect(parseStats({ tools: { mode: 'detail' } }).tools).toEqual({
        mode: 'detail',
        totals: { calls: 0, succeeded: 0, failed: 0, unfinished: 0 },
        usage: [],
      });
    });

    it('écarte les outils sans nom', () => {
      const parsed = parseStats({
        tools: { mode: 'detail', usage: [{ calls: 3 }, { name: '', calls: 2 }, null, 'shell', { name: 'edit', calls: 1 }] },
      });
      expect(parsed.tools.mode === 'detail' ? parsed.tools.usage.map((usage) => usage.name) : null).toEqual(['edit']);
    });

    it('garde une durée médiane nulle mais écarte une durée absurde', () => {
      const parsed = parseStats({
        tools: {
          mode: 'detail',
          usage: [
            { name: 'instant', calls: 1, durationP50: 0 },
            { name: 'negative', calls: 1, durationP50: -5 },
            { name: 'texte', calls: 1, durationP50: '12' },
            { name: 'infinie', calls: 1, durationP50: Number.POSITIVE_INFINITY },
            { name: 'absente', calls: 1 },
          ],
        },
      });
      const usage = parsed.tools.mode === 'detail' ? parsed.tools.usage : [];
      expect(usage[0]).toHaveProperty('durationP50', 0);
      for (const tool of usage.slice(1)) expect(tool).not.toHaveProperty('durationP50');
    });
  });

  describe('modèles', () => {
    it('écarte les lignes sans identifiant ou sans fournisseur', () => {
      const parsed = parseStats({
        models: [
          { model: { id: 'sonnet' }, steps: 1 },
          { model: { providerID: 'anthropic' }, steps: 1 },
          { steps: 1 },
          null,
          { model: { id: 'opus', providerID: 'anthropic' }, steps: 4, cost: 2 },
        ],
      });
      expect(parsed.models).toEqual([
        {
          model: { id: 'opus', providerID: 'anthropic' },
          steps: 4,
          tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
          cost: 2,
        },
      ]);
    });

    it('n’invente pas de variante quand elle est vide ou mal typée', () => {
      const parsed = parseStats({
        models: [
          { model: { id: 'a', providerID: 'p', variant: '' } },
          { model: { id: 'b', providerID: 'p', variant: 3 } },
          { model: { id: 'c', providerID: 'p', variant: 'max' } },
        ],
      });
      expect(parsed.models.map((usage) => usage.model)).toEqual([
        { id: 'a', providerID: 'p' },
        { id: 'b', providerID: 'p' },
        { id: 'c', providerID: 'p', variant: 'max' },
      ]);
    });

    it('accepte une liste absente', () => {
      expect(parseStats({ models: 'aucun' }).models).toEqual([]);
    });
  });
});

describe('parseActivity', () => {
  it('trie les jours par date', () => {
    expect(
      parseActivity([
        { date: '2026-12-03', steps: 5 },
        { date: '2012-06-01', steps: 53 },
        { date: '2026-11-29', steps: 2 },
      ]),
    ).toEqual([
      { date: '2012-06-01', steps: 53 },
      { date: '2026-11-29', steps: 2 },
      { date: '2026-12-03', steps: 5 },
    ]);
  });

  it('additionne les entrées d’un même jour', () => {
    expect(
      parseActivity([
        { date: '2026-12-03', steps: 5 },
        { date: '2026-12-03', steps: 7 },
      ]),
    ).toEqual([{ date: '2026-12-03', steps: 12 }]);
  });

  it('écarte les dates invalides et les jours sans étape', () => {
    expect(
      parseActivity([
        { date: '2026-02-31', steps: 5 },
        { date: '03/12/2026', steps: 5 },
        { date: 20261203, steps: 5 },
        { steps: 5 },
        { date: '2026-12-01', steps: 0 },
        { date: '2026-12-02', steps: -4 },
        { date: '2026-12-03' },
        null,
        'jour',
        { date: '2026-12-04', steps: 1 },
      ]),
    ).toEqual([{ date: '2026-12-04', steps: 1 }]);
  });

  it('rend une liste vide pour autre chose qu’un tableau', () => {
    expect(parseActivity(undefined)).toEqual([]);
    expect(parseActivity({ date: '2026-12-03', steps: 5 })).toEqual([]);
  });
});

describe('emptyStats et isEmptyStats', () => {
  it('fabrique des statistiques sans activité, bornées comme demandé', () => {
    expect(isEmptyStats(emptyStats())).toBe(true);
    expect(emptyStats(5, 9).range).toEqual({ from: 5, to: 9 });
  });

  it('considère qu’il s’est passé quelque chose dès qu’un compteur bouge', () => {
    expect(isEmptyStats({ ...emptyStats(), sessions: 1 })).toBe(false);
    expect(isEmptyStats({ ...emptyStats(), prompts: 1 })).toBe(false);
    expect(isEmptyStats({ ...emptyStats(), steps: 1 })).toBe(false);
  });
});
