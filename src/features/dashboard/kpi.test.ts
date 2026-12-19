import { describe, expect, it } from 'vitest';
import type { SessionStats } from '@/api/types';
import type { Streaks } from '@/features/dashboard/activity-grid';
import { buildKpis, type Kpi, type KpiID } from '@/features/dashboard/kpi';
import type { PeriodID } from '@/features/dashboard/period';
import { emptyStats } from '@/features/dashboard/stats-shape';

/** Intl sépare milliers et unités par des espaces insécables (U+00A0, U+202F) : on compare en espaces simples. */
function plain(text: string): string {
  return text.replace(/[\u00a0\u202f]/g, ' ');
}

/** Ordres de grandeur relevés sur un vrai historique. */
const STATS: SessionStats = {
  ...emptyStats(),
  sessions: 74,
  subagents: 4,
  prompts: 718,
  steps: 8926,
  tokens: {
    input: 13_900_000,
    output: 4_700_000,
    reasoning: 1_600_000,
    cache: { read: 1_217_000_000, write: 33_100_000 },
  },
  cost: 49.36,
  activeDays: 6,
  streak: 5,
  activity: [
    { date: '2026-11-29', steps: 800 },
    { date: '2026-12-03', steps: 1212 },
  ],
};

const STREAKS: Streaks = { current: 5, longest: 5, activeToday: true, open: false };

/** Les tuiles par identifiant, textes ramenés en espaces simples. */
function tiles(stats: SessionStats, period: PeriodID = '30d', streaks: Streaks | null = STREAKS): Record<KpiID, Kpi> {
  const entries = buildKpis(stats, { period, streaks }).map(
    (kpi) => [kpi.id, { ...kpi, value: plain(kpi.value), hint: plain(kpi.hint) }] as const,
  );
  return Object.fromEntries(entries) as Record<KpiID, Kpi>;
}

describe('buildKpis', () => {
  it('rend les sept tuiles, dans l’ordre de lecture', () => {
    const kpis = buildKpis(STATS, { period: '30d', streaks: STREAKS });
    expect(kpis.map((kpi) => kpi.id)).toEqual(['cost', 'tokens', 'sessions', 'prompts', 'steps', 'activeDays', 'streak']);
    expect(kpis.map((kpi) => kpi.label)).toEqual([
      'Coût',
      'Jetons',
      'Conversations',
      'Messages',
      'Étapes',
      'Jours actifs',
      'Série en cours',
    ]);
  });

  it('donne à chaque tuile une valeur, une précision et une explication', () => {
    for (const stats of [STATS, emptyStats()]) {
      for (const period of ['7d', 'all'] as const) {
        for (const kpi of buildKpis(stats, { period, streaks: null })) {
          expect(kpi.value).not.toBe('');
          expect(kpi.hint).not.toBe('');
          expect(kpi.help).not.toBe('');
        }
      }
    }
  });

  it('met en forme les chiffres d’un vrai historique', () => {
    const kpis = tiles(STATS);
    expect(kpis.cost.value).toBe('49,4 $');
    expect(kpis.cost.hint).toBe('0,67 $ / conversation');
    expect(kpis.tokens.value).toBe('53,3 M');
    expect(kpis.tokens.hint).toBe('+ 1,2 Md relus du cache');
    expect(kpis.sessions.value).toBe('74');
    expect(kpis.sessions.hint).toBe('4 sous-conversations');
    expect(kpis.prompts.value).toBe('718');
    expect(kpis.prompts.hint).toBe('9,7 / conversation');
    expect(kpis.steps.value).toBe('8 926');
    expect(kpis.steps.hint).toBe('12,4 / message');
    expect(kpis.activeDays.value).toBe('6');
    expect(kpis.activeDays.hint).toBe('sur 30 jours');
    expect(kpis.streak.value).toBe('5');
    expect(kpis.streak.hint).toBe('jours d’affilée');
  });

  it('ne compte pas les lectures de cache dans les jetons', () => {
    const kpis = tiles({ ...STATS, tokens: { ...STATS.tokens, cache: { read: 0, write: 33_100_000 } } });
    expect(kpis.tokens.value).toBe('53,3 M');
    expect(kpis.tokens.hint).toBe('sans lecture de cache');
  });

  it('reste lisible sans rien à compter', () => {
    const kpis = tiles(emptyStats(), '7d', { current: 0, longest: 0, activeToday: false, open: false });
    expect(kpis.cost.value).toBe('0 $');
    expect(kpis.cost.hint).toBe('rien de facturé');
    expect(kpis.tokens.value).toBe('0');
    expect(kpis.sessions.hint).toBe('sans sous-conversation');
    expect(kpis.prompts.hint).toBe('aucun envoi');
    expect(kpis.steps.hint).toBe('aucun appel');
    expect(kpis.activeDays.hint).toBe('sur 7 jours');
    expect(kpis.streak.value).toBe('0');
    expect(kpis.streak.hint).toBe('aucune série en cours');
  });

  it('n’annonce pas de coût par conversation sans conversation', () => {
    expect(tiles({ ...STATS, sessions: 0 }).cost.hint).toBe('sur la période');
  });

  it('accorde le singulier', () => {
    expect(tiles({ ...STATS, subagents: 1 }).sessions.hint).toBe('1 sous-conversation');
  });

  describe('jours actifs', () => {
    it('rappelle la longueur de la période', () => {
      expect(tiles(STATS, '7d').activeDays.hint).toBe('sur 7 jours');
      expect(tiles(STATS, '90d').activeDays.hint).toBe('sur 90 jours');
    });

    it('date le début de l’historique quand la période n’a pas de borne', () => {
      expect(tiles(STATS, 'all').activeDays.hint).toBe('depuis le 29 nov. 2026');
      expect(tiles({ ...STATS, activity: [] }, 'all').activeDays.hint).toBe('sur tout l’historique');
    });
  });

  describe('série en cours', () => {
    it('prévient quand la série tient encore mais qu’aujourd’hui reste à faire', () => {
      const kpis = tiles(STATS, '30d', { current: 4, longest: 6, activeToday: false, open: false });
      expect(kpis.streak.value).toBe('4');
      expect(kpis.streak.hint).toBe('à prolonger aujourd’hui');
    });

    it('marque d’un + une série qui remonte au-delà de ce qu’on observe', () => {
      expect(tiles(STATS, '30d', { current: 371, longest: 371, activeToday: true, open: true }).streak.value).toBe('371+');
    });

    it('accorde « jour » au singulier', () => {
      expect(tiles(STATS, '30d', { current: 1, longest: 3, activeToday: true, open: false }).streak.hint).toBe(
        'jour d’affilée',
      );
    });

    it('ne dépend pas de la période choisie : la série du serveur, bornée par elle, est ignorée', () => {
      const kpis = tiles({ ...STATS, streak: 2 }, '7d', { current: 12, longest: 12, activeToday: true, open: false });
      expect(kpis.streak.value).toBe('12');
    });

    it('se rabat sur la série du serveur tant que le calendrier n’est pas chargé', () => {
      expect(tiles(STATS, '30d', null).streak.value).toBe('5');
      expect(tiles(STATS, '30d', null).streak.hint).toBe('jours d’affilée');
      expect(tiles({ ...STATS, streak: 1 }, '30d', null).streak.hint).toBe('jour d’affilée');
    });
  });
});
