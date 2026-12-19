/**
 * Charge les statistiques d'une demande et dit quoi afficher en attendant : la dernière
 * réponse connue plutôt qu'un écran vide (voir `stats-view.ts` pour la règle).
 */
import { useState } from 'react';
import { api } from '@/api/endpoints';
import { parseStats } from '@/features/dashboard/stats-shape';
import { resolveStatsView, SnapshotCache, type StatsSnapshot, type StatsView } from '@/features/dashboard/stats-view';
import { useResource } from '@/lib/use-resource';

export interface StatsRequest {
  /** Tout ce dont dépend la réponse (portée, période, jour courant) : change = nouvelle requête. */
  key: string;
  /** Début de la période en millisecondes, inclus. Absent : tout l'historique. */
  from?: number;
  /** Identifiant du projet. Absent : tous les projets. */
  project?: string;
}

export interface StatsHandle extends StatsView {
  reload: () => void;
}

// Le tableau de bord est démonté dès qu'on le quitte : cette mémoire, qui lui survit,
// permet de le réafficher sans attente au retour, pendant que les chiffres se rafraîchissent.
const cache = new SnapshotCache();

export function useStats(request: StatsRequest | null): StatsHandle {
  const key = request?.key ?? null;

  const resource = useResource<StatsSnapshot>(key, async (signal) => {
    if (!request) throw new Error('Aucune statistique à demander.');
    // La route est expérimentale : la réponse est relue champ par champ, pas crue sur parole.
    const raw: unknown = await api.stats.get({ from: request.from, project: request.project }, signal);
    const snapshot: StatsSnapshot = { key: request.key, stats: parseStats(raw), at: Date.now() };
    cache.set(snapshot);
    return snapshot;
  });

  const cached = cache.get(key);
  const current = resource.data?.key === key ? resource.data : cached;

  // Dernière réponse affichée, toutes demandes confondues. Ajustée pendant le rendu (et non
  // dans un effet) pour qu'aucune image intermédiaire ne montre le squelette à tort.
  const [previous, setPrevious] = useState<StatsSnapshot | null>(null);
  if (current && current !== previous) setPrevious(current);

  return { ...resolveStatsView({ key, resource, cached, previous }), reload: resource.reload };
}
