import { describe, expect, it } from 'vitest';
import { emptyStats } from '@/features/dashboard/stats-shape';
import {
  resolveStatsView,
  SnapshotCache,
  type StatsResourceState,
  type StatsSnapshot,
} from '@/features/dashboard/stats-view';

function snapshot(key: string, steps: number, at = 1000): StatsSnapshot {
  return { key, stats: { ...emptyStats(), steps }, at };
}

function resource(patch: Partial<StatsResourceState> = {}): StatsResourceState {
  return { status: 'idle', data: undefined, error: undefined, refreshing: false, ...patch };
}

const WEEK = snapshot('7d', 70, 1000);
const MONTH = snapshot('30d', 300, 2000);

describe('resolveStatsView', () => {
  it('n’a rien à montrer ni à charger sans demande', () => {
    const view = resolveStatsView({
      key: null,
      resource: resource({ status: 'ready', data: WEEK }),
      cached: WEEK,
      previous: WEEK,
    });
    expect(view).toEqual({ phase: 'idle', stats: null, stale: false, refreshing: false, error: null, loadedAt: null });
  });

  it('montre le squelette au tout premier chargement', () => {
    const view = resolveStatsView({
      key: '7d',
      resource: resource({ status: 'loading' }),
      cached: undefined,
      previous: null,
    });
    expect(view.phase).toBe('loading');
    expect(view.stats).toBeNull();
    expect(view.refreshing).toBe(false);
  });

  it('montre la réponse reçue pour la demande courante', () => {
    const view = resolveStatsView({
      key: '7d',
      resource: resource({ status: 'ready', data: WEEK }),
      cached: WEEK,
      previous: WEEK,
    });
    expect(view).toEqual({
      phase: 'ready',
      stats: WEEK.stats,
      stale: false,
      refreshing: false,
      error: null,
      loadedAt: 1000,
    });
  });

  it('garde les chiffres à l’écran pendant une actualisation', () => {
    const view = resolveStatsView({
      key: '7d',
      resource: resource({ status: 'ready', data: WEEK, refreshing: true }),
      cached: WEEK,
      previous: WEEK,
    });
    expect(view.phase).toBe('ready');
    expect(view.stats).toBe(WEEK.stats);
    expect(view.stale).toBe(false);
    expect(view.refreshing).toBe(true);
  });

  it('réaffiche sans attendre la réponse gardée en mémoire quand on revient à une demande', () => {
    const view = resolveStatsView({
      key: '7d',
      resource: resource({ status: 'loading' }),
      cached: WEEK,
      previous: MONTH,
    });
    expect(view.phase).toBe('ready');
    expect(view.stats).toBe(WEEK.stats);
    expect(view.stale).toBe(false);
    expect(view.refreshing).toBe(true);
    expect(view.loadedAt).toBe(1000);
  });

  it('préfère la réponse qui vient d’arriver à celle gardée en mémoire', () => {
    const newer = snapshot('7d', 77, 5000);
    const view = resolveStatsView({
      key: '7d',
      resource: resource({ status: 'ready', data: newer }),
      cached: WEEK,
      previous: WEEK,
    });
    expect(view.stats).toBe(newer.stats);
    expect(view.loadedAt).toBe(5000);
  });

  it('laisse les chiffres précédents, signalés périmés, le temps qu’une nouvelle demande réponde', () => {
    const view = resolveStatsView({
      key: '30d',
      resource: resource({ status: 'loading' }),
      cached: undefined,
      previous: WEEK,
    });
    expect(view).toEqual({
      phase: 'ready',
      stats: WEEK.stats,
      stale: true,
      refreshing: true,
      error: null,
      loadedAt: 1000,
    });
  });

  it('ignore une réponse qui appartient à une autre demande', () => {
    const view = resolveStatsView({
      key: '30d',
      resource: resource({ status: 'ready', data: WEEK }),
      cached: WEEK,
      previous: null,
    });
    expect(view.phase).toBe('loading');
    expect(view.stats).toBeNull();
  });

  it('passe à l’erreur quand la demande échoue sans rien à montrer', () => {
    const view = resolveStatsView({
      key: '7d',
      resource: resource({ status: 'error', error: 'Serveur injoignable' }),
      cached: undefined,
      previous: null,
    });
    expect(view).toEqual({
      phase: 'error',
      stats: null,
      stale: false,
      refreshing: false,
      error: 'Serveur injoignable',
      loadedAt: null,
    });
  });

  it('ne fait pas passer les chiffres d’une autre période pour ceux de la demande qui a échoué', () => {
    const view = resolveStatsView({
      key: '30d',
      resource: resource({ status: 'error', error: 'Serveur injoignable' }),
      cached: undefined,
      previous: WEEK,
    });
    expect(view.phase).toBe('error');
    expect(view.stats).toBeNull();
    expect(view.stale).toBe(false);
  });

  it('garde les chiffres de la demande et signale l’échec quand c’est l’actualisation qui échoue', () => {
    const view = resolveStatsView({
      key: '7d',
      resource: resource({ status: 'error', data: WEEK, error: 'Serveur injoignable' }),
      cached: WEEK,
      previous: WEEK,
    });
    expect(view.phase).toBe('ready');
    expect(view.stats).toBe(WEEK.stats);
    expect(view.error).toBe('Serveur injoignable');
    expect(view.refreshing).toBe(false);
  });

  it('nomme une erreur dont le message manque', () => {
    const view = resolveStatsView({
      key: '7d',
      resource: resource({ status: 'error' }),
      cached: undefined,
      previous: null,
    });
    expect(view.error).toBe('Erreur inconnue');
  });
});

describe('SnapshotCache', () => {
  it('rend la dernière réponse rangée pour une demande', () => {
    const cache = new SnapshotCache();
    cache.set(WEEK);
    cache.set(MONTH);
    expect(cache.get('7d')).toBe(WEEK);
    expect(cache.get('30d')).toBe(MONTH);
    expect(cache.size).toBe(2);
  });

  it('ne connaît ni une demande jamais vue, ni l’absence de demande', () => {
    const cache = new SnapshotCache();
    cache.set(WEEK);
    expect(cache.get('90d')).toBeUndefined();
    expect(cache.get(null)).toBeUndefined();
  });

  it('remplace la réponse d’une même demande sans grossir', () => {
    const cache = new SnapshotCache();
    const newer = snapshot('7d', 77, 5000);
    cache.set(WEEK);
    cache.set(newer);
    expect(cache.get('7d')).toBe(newer);
    expect(cache.size).toBe(1);
  });

  it('oublie la réponse la plus anciennement écrite au-delà de sa limite', () => {
    const cache = new SnapshotCache(2);
    cache.set(snapshot('a', 1));
    cache.set(snapshot('b', 2));
    cache.set(snapshot('c', 3));
    expect(cache.size).toBe(2);
    expect(cache.get('a')).toBeUndefined();
    expect(cache.get('b')?.stats.steps).toBe(2);
    expect(cache.get('c')?.stats.steps).toBe(3);
  });

  it('compte une réécriture comme un usage récent', () => {
    const cache = new SnapshotCache(2);
    cache.set(snapshot('a', 1));
    cache.set(snapshot('b', 2));
    cache.set(snapshot('a', 10));
    cache.set(snapshot('c', 3));
    expect(cache.get('b')).toBeUndefined();
    expect(cache.get('a')?.stats.steps).toBe(10);
    expect(cache.get('c')?.stats.steps).toBe(3);
  });

  it('garde toujours au moins une réponse, même avec une limite absurde', () => {
    const cache = new SnapshotCache(0);
    cache.set(WEEK);
    cache.set(MONTH);
    expect(cache.size).toBe(1);
    expect(cache.get('30d')).toBe(MONTH);
  });

  it('retient seize demandes par défaut', () => {
    const cache = new SnapshotCache();
    for (let index = 0; index < 20; index += 1) cache.set(snapshot(`demande-${index}`, index));
    expect(cache.size).toBe(16);
    expect(cache.get('demande-3')).toBeUndefined();
    expect(cache.get('demande-4')?.stats.steps).toBe(4);
  });
});
