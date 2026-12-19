/**
 * Ce que le tableau de bord doit montrer pendant qu'une demande de statistiques est en
 * route. Règle : ne jamais vider l'écran quand on a déjà des chiffres. On montre la
 * dernière réponse connue pour cette demande ; à défaut, le temps que la réponse arrive,
 * celle de la demande précédente (signalée comme périmée) ; et le squelette seulement
 * quand il n'y a vraiment rien.
 */
import type { SessionStats } from '@/api/types';

/** Une réponse du serveur, étiquetée par la demande qui l'a produite. */
export interface StatsSnapshot {
  key: string;
  stats: SessionStats;
  /** Heure de réception (ms). */
  at: number;
}

/** Sous-ensemble de `Resource` (`@/lib/use-resource`) dont dépend la décision. */
export interface StatsResourceState {
  status: 'idle' | 'loading' | 'ready' | 'error';
  data: StatsSnapshot | undefined;
  error: string | undefined;
  refreshing: boolean;
}

export interface StatsView {
  /**
   * `idle` : aucune demande à faire ; `loading` : rien à montrer encore ; `error` : rien à
   * montrer et la demande a échoué ; `ready` : `stats` est affichable.
   */
  phase: 'idle' | 'loading' | 'ready' | 'error';
  stats: SessionStats | null;
  /** Les chiffres affichés répondent à une demande précédente (autre période, autre portée). */
  stale: boolean;
  /** Une requête est en cours alors que des chiffres sont déjà à l'écran. */
  refreshing: boolean;
  /** Message d'échec de la dernière requête, même si d'anciens chiffres restent affichés. */
  error: string | null;
  /** Heure de réception des chiffres affichés. */
  loadedAt: number | null;
}

interface ViewInput {
  /** Demande courante ; `null` quand il n'y a rien à demander. */
  key: string | null;
  resource: StatsResourceState;
  /** Dernière réponse gardée en mémoire pour la demande courante. */
  cached: StatsSnapshot | undefined;
  /** Dernière réponse affichée, toutes demandes confondues. */
  previous: StatsSnapshot | null;
}

const NOTHING = { stats: null, stale: false, refreshing: false, loadedAt: null } as const;

export function resolveStatsView({ key, resource, cached, previous }: ViewInput): StatsView {
  if (key === null) return { phase: 'idle', ...NOTHING, error: null };

  const fresh = resource.data?.key === key ? resource.data : undefined;
  const current = fresh ?? (cached?.key === key ? cached : undefined);
  const pending = resource.status === 'loading' || resource.refreshing;
  const error = resource.status === 'error' ? (resource.error ?? 'Erreur inconnue') : null;

  if (current) {
    return { phase: 'ready', stats: current.stats, stale: false, refreshing: pending, error, loadedAt: current.at };
  }
  // Sans réponse pour cette demande, un échec ne laisse rien d'honnête à montrer : les
  // chiffres de la demande précédente passeraient pour ceux de la nouvelle période.
  if (error !== null) return { phase: 'error', ...NOTHING, error };
  if (previous) {
    return { phase: 'ready', stats: previous.stats, stale: true, refreshing: true, error: null, loadedAt: previous.at };
  }
  return { phase: 'loading', ...NOTHING, error: null };
}

/**
 * Mémoire des dernières réponses, pour réafficher le tableau de bord sans attente quand
 * on y revient. Bornée : les demandes changent chaque jour (la clé contient la date).
 */
export class SnapshotCache {
  private readonly entries = new Map<string, StatsSnapshot>();
  private readonly limit: number;

  constructor(limit = 16) {
    this.limit = Math.max(1, limit);
  }

  get(key: string | null): StatsSnapshot | undefined {
    return key === null ? undefined : this.entries.get(key);
  }

  set(snapshot: StatsSnapshot): void {
    // Réinsérer place l'entrée en fin de Map : la plus anciennement écrite part la première.
    this.entries.delete(snapshot.key);
    this.entries.set(snapshot.key, snapshot);
    while (this.entries.size > this.limit) {
      const oldest = this.entries.keys().next();
      if (oldest.done) break;
      this.entries.delete(oldest.value);
    }
  }

  get size(): number {
    return this.entries.size;
  }
}
