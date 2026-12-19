import { describe, expect, it } from 'vitest';
import type { SessionStats } from '@/api/types';
import { resolveScreen, screenAnnouncement, type DashboardScreen } from '@/features/dashboard/dashboard-screen';
import { emptyAdvice } from '@/features/dashboard/empty-advice';
import { emptyStats } from '@/features/dashboard/stats-shape';
import type { StatsView } from '@/features/dashboard/stats-view';

type View = Pick<StatsView, 'phase' | 'stats' | 'stale' | 'error'>;

const BUSY: SessionStats = { ...emptyStats(), sessions: 3, prompts: 12, steps: 80 };
const QUIET: SessionStats = emptyStats();

function view(patch: Partial<View>): View {
  return { phase: 'ready', stats: null, stale: false, error: null, ...patch };
}

function describeSteps(stats: SessionStats): string {
  return `${stats.steps} étapes`;
}

describe('resolveScreen', () => {
  it('montre le squelette tant que le projet du dossier n’est pas identifié', () => {
    const screen = resolveScreen({ resolving: true, view: view({ stats: BUSY }), period: '30d', scope: 'project' });
    expect(screen).toEqual({ kind: 'loading' });
  });

  it('montre le squelette pendant le premier chargement', () => {
    const screen = resolveScreen({ resolving: false, view: view({ phase: 'loading' }), period: '30d', scope: 'all' });
    expect(screen).toEqual({ kind: 'loading' });
  });

  it('montre l’erreur avec son message', () => {
    const screen = resolveScreen({
      resolving: false,
      view: view({ phase: 'error', error: 'Serveur injoignable' }),
      period: '30d',
      scope: 'all',
    });
    expect(screen).toEqual({ kind: 'error', message: 'Serveur injoignable' });
  });

  it('nomme une erreur dont le message manque', () => {
    const screen = resolveScreen({ resolving: false, view: view({ phase: 'error' }), period: '30d', scope: 'all' });
    expect(screen).toEqual({ kind: 'error', message: 'Erreur inconnue' });
  });

  it('montre les chiffres dès qu’il y a eu de l’activité', () => {
    const screen = resolveScreen({ resolving: false, view: view({ stats: BUSY }), period: '30d', scope: 'all' });
    expect(screen).toEqual({ kind: 'ready', stats: BUSY, stale: false });
  });

  it('transmet le caractère périmé des chiffres', () => {
    const screen = resolveScreen({
      resolving: false,
      view: view({ stats: BUSY, stale: true }),
      period: '7d',
      scope: 'all',
    });
    expect(screen).toEqual({ kind: 'ready', stats: BUSY, stale: true });
  });

  it('invite à regarder plus loin quand la période est vide', () => {
    const screen = resolveScreen({ resolving: false, view: view({ stats: QUIET }), period: '7d', scope: 'project' });
    expect(screen).toEqual({ kind: 'empty', advice: emptyAdvice('7d', 'project') });
  });

  it('invite à voir les autres projets quand tout l’historique du projet est vide', () => {
    const screen = resolveScreen({ resolving: false, view: view({ stats: QUIET }), period: 'all', scope: 'project' });
    expect(screen.kind === 'empty' ? screen.advice.widen : undefined).toBe('scope');
  });

  it('ne conclut pas au vide sur des chiffres périmés : il attend la réponse', () => {
    const screen = resolveScreen({
      resolving: false,
      view: view({ stats: QUIET, stale: true }),
      period: '7d',
      scope: 'all',
    });
    expect(screen).toEqual({ kind: 'loading' });
  });

  it('tient pour vide un dossier que le serveur ne connaît pas, sans proposer de changer de période', () => {
    const screen = resolveScreen({ resolving: false, view: view({ phase: 'idle' }), period: '7d', scope: 'project' });
    expect(screen).toEqual({ kind: 'empty', advice: emptyAdvice('all', 'project') });
    expect(screen.kind === 'empty' ? screen.advice.widen : undefined).toBe('scope');
  });

  it('attend encore si la vue se dit prête sans chiffres', () => {
    const screen = resolveScreen({ resolving: false, view: view({ stats: null }), period: '30d', scope: 'all' });
    expect(screen).toEqual({ kind: 'loading' });
  });
});

describe('screenAnnouncement', () => {
  it('annonce le chargement', () => {
    expect(screenAnnouncement({ kind: 'loading' }, describeSteps)).toBe('Chargement des statistiques…');
  });

  it('annonce l’état vide par son titre', () => {
    const screen: DashboardScreen = { kind: 'empty', advice: emptyAdvice('7d', 'all') };
    expect(screenAnnouncement(screen, describeSteps)).toBe('Aucune activité sur cette période');
  });

  it('décrit les chiffres quand ils sont à jour', () => {
    const screen: DashboardScreen = { kind: 'ready', stats: BUSY, stale: false };
    expect(screenAnnouncement(screen, describeSteps)).toBe('80 étapes');
  });

  it('se tait tant que les chiffres affichés sont ceux d’une autre demande', () => {
    const screen: DashboardScreen = { kind: 'ready', stats: BUSY, stale: true };
    expect(screenAnnouncement(screen, describeSteps)).toBe('');
  });

  it('laisse l’écran d’erreur s’annoncer lui-même', () => {
    expect(screenAnnouncement({ kind: 'error', message: 'Serveur injoignable' }, describeSteps)).toBe('');
  });

  it('ne change pas d’annonce quand les chiffres ne changent pas', () => {
    const first = screenAnnouncement({ kind: 'ready', stats: BUSY, stale: false }, describeSteps);
    const second = screenAnnouncement({ kind: 'ready', stats: { ...BUSY }, stale: false }, describeSteps);
    expect(second).toBe(first);
  });
});
