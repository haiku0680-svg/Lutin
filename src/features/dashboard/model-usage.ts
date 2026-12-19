/**
 * Usage par modèle. Le serveur compte à part chaque variante d'un modèle (« high »,
 * « max »…) : on les regroupe sous leur modèle, sinon la liste répète quatre fois le même
 * nom, et on garde le détail des variantes pour qui veut le voir.
 */
import type { ModelRef, ModelUsage } from '@/api/types';
import { totalTokens } from '@/lib/format';

export type ModelMetric = 'steps' | 'tokens' | 'cost';

export const MODEL_METRICS: readonly { value: ModelMetric; label: string }[] = [
  { value: 'steps', label: 'Étapes' },
  { value: 'tokens', label: 'Jetons' },
  { value: 'cost', label: 'Coût' },
];

export function isModelMetric(value: unknown): value is ModelMetric {
  return MODEL_METRICS.some((metric) => metric.value === value);
}

interface Measures {
  steps: number;
  /** Jetons au sens du reste de l'app : hors lectures de cache. */
  tokens: number;
  cost: number;
}

export interface VariantUsage extends Measures {
  /** `null` : la variante par défaut du modèle. */
  variant: string | null;
}

export interface ModelGroup extends Measures {
  /** Identifiant stable du groupe : fournisseur et modèle. */
  key: string;
  /** Référence sans variante, pour retrouver la fiche du modèle dans le catalogue. */
  model: ModelRef;
  /** Variantes rencontrées, les plus utilisées d'abord. */
  variants: VariantUsage[];
}

export interface RankedModel extends ModelGroup {
  /** Valeur de la mesure qui sert au classement. */
  value: number;
  /** Rapport au premier du classement, entre 0 et 1 : la longueur de la barre. */
  ratio: number;
  /** Part du total de la mesure, entre 0 et 1. */
  share: number;
}

function variantName(model: ModelRef): string | null {
  return model.variant && model.variant !== 'default' ? model.variant : null;
}

/** Regroupe les lignes du serveur par modèle (fournisseur + identifiant), variantes confondues. */
export function groupModels(models: readonly ModelUsage[]): ModelGroup[] {
  const groups = new Map<string, ModelGroup>();
  for (const usage of models) {
    const key = `${usage.model.providerID}/${usage.model.id}`;
    let group = groups.get(key);
    if (!group) {
      group = {
        key,
        model: { id: usage.model.id, providerID: usage.model.providerID },
        variants: [],
        steps: 0,
        tokens: 0,
        cost: 0,
      };
      groups.set(key, group);
    }
    const tokens = totalTokens(usage.tokens);
    group.steps += usage.steps;
    group.tokens += tokens;
    group.cost += usage.cost;

    const variant = variantName(usage.model);
    const known = group.variants.find((item) => item.variant === variant);
    if (known) {
      known.steps += usage.steps;
      known.tokens += tokens;
      known.cost += usage.cost;
    } else {
      group.variants.push({ variant, steps: usage.steps, tokens, cost: usage.cost });
    }
  }
  for (const group of groups.values()) {
    group.variants.sort((a, b) => b.steps - a.steps || (a.variant ?? '').localeCompare(b.variant ?? ''));
  }
  return [...groups.values()];
}

/**
 * Classe les modèles selon une mesure, du plus au moins utilisé. À égalité (fréquent sur
 * le coût, nul pour les modèles gratuits), les étapes départagent, puis le nom, pour que
 * l'ordre ne change pas d'un chargement à l'autre.
 */
export function rankModels(groups: readonly ModelGroup[], metric: ModelMetric): RankedModel[] {
  const total = groups.reduce((sum, group) => sum + group[metric], 0);
  const top = groups.reduce((max, group) => Math.max(max, group[metric]), 0);
  return [...groups]
    .sort((a, b) => b[metric] - a[metric] || b.steps - a.steps || a.key.localeCompare(b.key))
    .map((group) => ({
      ...group,
      value: group[metric],
      ratio: top > 0 ? group[metric] / top : 0,
      share: total > 0 ? group[metric] / total : 0,
    }));
}
