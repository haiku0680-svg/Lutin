/**
 * Onglets de l'aperçu : les derniers fichiers ouverts, en nombre limité. Logique pure.
 */
import { basename, dirname } from '@/lib/path';

/** Au-delà, l'onglet consulté le moins récemment cède sa place. */
export const MAX_TABS = 6;

export interface TabsState {
  /** Chemins des onglets, dans l'ordre d'affichage. */
  order: readonly string[];
  /** Les mêmes chemins, du plus récemment consulté au plus ancien. */
  recent: readonly string[];
  active: string | null;
}

export const NO_TABS: TabsState = { order: [], recent: [], active: null };

export type TabsAction =
  /** Ouvre le fichier dans un onglet (ou revient à son onglet) et l'affiche. */
  | { type: 'opened'; path: string }
  | { type: 'closed'; path: string }
  | { type: 'closed-others'; path: string }
  | { type: 'closed-all' };

function keep(state: TabsState, wanted: (path: string) => boolean): TabsState {
  const order = state.order.filter(wanted);
  if (order.length === state.order.length) return state;
  const recent = state.recent.filter(wanted);
  // L'onglet affiché vient de se fermer : on revient à celui consulté juste avant.
  const active = state.active !== null && wanted(state.active) ? state.active : (recent[0] ?? null);
  return { order, recent, active };
}

export function tabsReducer(state: TabsState, action: TabsAction): TabsState {
  switch (action.type) {
    case 'opened': {
      if (state.active === action.path) return state;
      const recent = [action.path, ...state.recent.filter((path) => path !== action.path)];
      if (state.order.includes(action.path)) return { ...state, recent, active: action.path };
      const order = [...state.order, action.path];
      if (order.length <= MAX_TABS) return { order, recent, active: action.path };
      const evicted = recent[recent.length - 1];
      return {
        order: order.filter((path) => path !== evicted),
        recent: recent.slice(0, -1),
        active: action.path,
      };
    }
    case 'closed':
      return keep(state, (path) => path !== action.path);
    case 'closed-others':
      return state.order.includes(action.path) ? { order: [action.path], recent: [action.path], active: action.path } : state;
    case 'closed-all':
      return state.order.length === 0 ? state : NO_TABS;
  }
}

export interface TabLabel {
  path: string;
  name: string;
  /** Dossier qui distingue cet onglet d'un autre du même nom ; absent quand le nom suffit. */
  hint?: string;
}

/**
 * Libellés des onglets : le nom du fichier, accompagné de la fin de son dossier quand
 * plusieurs onglets portent le même nom (`index.ts` de `src/a` et de `src/b`).
 */
export function tabLabels(order: readonly string[]): TabLabel[] {
  const byName = new Map<string, string[]>();
  for (const path of order) {
    const name = basename(path);
    byName.set(name, [...(byName.get(name) ?? []), path]);
  }

  return order.map((path) => {
    const name = basename(path);
    const twins = byName.get(name) ?? [];
    if (twins.length < 2) return { path, name };
    const segments = dirname(path).split('/').filter(Boolean);
    if (segments.length === 0) return { path, name };
    const others = twins.filter((twin) => twin !== path).map((twin) => dirname(twin).split('/').filter(Boolean));
    // On allonge la fin du dossier jusqu'à ce qu'aucun jumeau ne la partage.
    for (let depth = 1; depth <= segments.length; depth += 1) {
      const tail = segments.slice(-depth).join('/');
      if (others.every((other) => other.slice(-depth).join('/') !== tail)) return { path, name, hint: tail };
    }
    return { path, name, hint: segments.join('/') };
  });
}
