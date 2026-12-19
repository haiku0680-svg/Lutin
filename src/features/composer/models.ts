/**
 * Modèles du sélecteur : regroupement par fournisseur, recherche, étiquettes (gratuit,
 * alpha, bêta, obsolète) et niveaux de réflexion (les « variantes » d'un modèle).
 */
import type { ModelInfo, ModelRef } from '@/api/types';
import { matchesTerms } from '@/features/composer/text-edit';

/** Identité d'un modèle : le même identifiant existe chez plusieurs fournisseurs. */
export function modelKey(model: Pick<ModelRef, 'id' | 'providerID'>): string {
  return `${model.providerID}/${model.id}`;
}

function isFreeTier(tier: unknown): boolean {
  if (!tier || typeof tier !== 'object') return false;
  const { input, output, cache } = tier as { input?: unknown; output?: unknown; cache?: { read?: unknown; write?: unknown } | null };
  if (input !== 0 || output !== 0) return false;
  // Un tarif absent ou incomplet n'est jamais une preuve de gratuité.
  return !!cache && cache.read === 0 && cache.write === 0;
}

/**
 * Gratuit : tous les prix annoncés sont nuls. Une liste de prix vide veut dire « prix
 * inconnu », pas « gratuit ».
 */
export function isFreeModel(model: Pick<ModelInfo, 'cost'>): boolean {
  const tiers: unknown = model.cost;
  return Array.isArray(tiers) && tiers.length > 0 && tiers.every(isFreeTier);
}

export interface StatusBadge {
  label: string;
  tone: 'warn' | 'info' | 'neutral';
}

/** Étiquette d'un modèle qui n'est pas en service normal ; `null` pour un modèle courant. */
export function statusBadge(status: ModelInfo['status']): StatusBadge | null {
  switch (status) {
    case 'alpha':
      return { label: 'alpha', tone: 'warn' };
    case 'beta':
      return { label: 'bêta', tone: 'info' };
    case 'deprecated':
      return { label: 'obsolète', tone: 'neutral' };
    default:
      return null;
  }
}

export interface ModelGroup {
  providerID: string;
  /** Nom du fournisseur, ou son identifiant tant que le nom n'est pas connu. */
  label: string;
  models: ModelInfo[];
}

function searchText(model: ModelInfo, providerLabel: string): string {
  return [
    model.name,
    model.id,
    model.modelID,
    model.family ?? '',
    providerLabel,
    model.providerID,
    isFreeModel(model) ? 'gratuit' : '',
    statusBadge(model.status)?.label ?? '',
  ].join(' ');
}

/**
 * Modèles correspondant à la recherche, regroupés par fournisseur. Les fournisseurs sont
 * classés par nom ; dans un groupe, l'ordre du serveur est conservé.
 */
export function groupModels(
  models: readonly ModelInfo[],
  providerNames: Readonly<Record<string, string>>,
  query = '',
): ModelGroup[] {
  const groups = new Map<string, ModelGroup>();
  for (const model of models) {
    const label = providerNames[model.providerID] ?? model.providerID;
    if (!matchesTerms(searchText(model, label), query)) continue;
    const group = groups.get(model.providerID);
    if (group) group.models.push(model);
    else groups.set(model.providerID, { providerID: model.providerID, label, models: [model] });
  }
  return [...groups.values()].sort((a, b) => a.label.localeCompare(b.label, 'fr', { sensitivity: 'base' }));
}

/**
 * Modèle qui servira au prochain envoi. Conversation ouverte : le sien, sinon celui par
 * défaut du serveur (le brouillon ne s'applique qu'à la création). Nouvelle conversation :
 * celui du brouillon, sinon celui par défaut.
 */
export function effectiveModelRef(
  open: boolean,
  sessionModel: ModelRef | undefined,
  draftModel: ModelRef | null,
  defaultModel: Pick<ModelInfo, 'id' | 'providerID'> | null,
): ModelRef | null {
  const chosen = open ? sessionModel : (draftModel ?? undefined);
  if (chosen) return chosen;
  return defaultModel ? { id: defaultModel.id, providerID: defaultModel.providerID } : null;
}

/* ── Niveaux de réflexion ─────────────────────────────────────────────────────────────── */

/** Valeur que le serveur donne à une variante non choisie. */
export const DEFAULT_VARIANT = 'default';

interface VariantName {
  /** Rang dans l'échelle des efforts, du plus léger au plus poussé. */
  rank: number;
  short: string;
  long: string;
}

const VARIANT_NAMES: ReadonlyMap<string, VariantName> = new Map([
  ['none', { rank: 0, short: 'Aucune', long: 'Sans réflexion' }],
  ['minimal', { rank: 1, short: 'Minimale', long: 'Réflexion minimale' }],
  ['low', { rank: 2, short: 'Faible', long: 'Réflexion faible' }],
  ['medium', { rank: 3, short: 'Moyenne', long: 'Réflexion moyenne' }],
  ['high', { rank: 4, short: 'Élevée', long: 'Réflexion élevée' }],
  ['xhigh', { rank: 5, short: 'Très élevée', long: 'Réflexion très élevée' }],
  ['max', { rank: 6, short: 'Maximale', long: 'Réflexion maximale' }],
]);

/** Variantes proposées par un modèle, sans doublon ni entrée « par défaut ». */
function variantIDs(model: Pick<ModelInfo, 'variants'> | undefined): string[] {
  const ids: string[] = [];
  for (const variant of model?.variants ?? []) {
    if (typeof variant?.id !== 'string' || variant.id.length === 0 || variant.id === DEFAULT_VARIANT) continue;
    if (!ids.includes(variant.id)) ids.push(variant.id);
  }
  return ids;
}

/** Le modèle a-t-il des niveaux de réflexion à proposer ? */
export function hasVariants(model: Pick<ModelInfo, 'variants'> | undefined): boolean {
  return variantIDs(model).length > 0;
}

/**
 * Niveau en vigueur pour une référence : sa variante si le modèle la propose encore,
 * sinon le niveau par défaut.
 */
export function currentVariant(ref: ModelRef | null | undefined, model: Pick<ModelInfo, 'variants'> | undefined): string {
  const variant = ref?.variant;
  return variant !== undefined && variantIDs(model).includes(variant) ? variant : DEFAULT_VARIANT;
}

/** Nom court d'un niveau, pour un bouton ou une ligne de menu : « Élevée ». */
export function variantShortLabel(id: string): string {
  if (id === DEFAULT_VARIANT) return 'Par défaut';
  return VARIANT_NAMES.get(id)?.short ?? id;
}

/** Nom complet d'un niveau, pour une infobulle : « Réflexion élevée ». */
export function variantLabel(id: string): string {
  if (id === DEFAULT_VARIANT) return 'Réflexion par défaut';
  return VARIANT_NAMES.get(id)?.long ?? `Réflexion : ${id}`;
}

export interface VariantChoice {
  id: string;
  label: string;
  /** Identifiant technique, rappelé quand le nom affiché le traduit. */
  hint?: string;
}

/** Choix du sélecteur de niveau : « Par défaut », puis les variantes du modèle. */
export function variantChoices(model: Pick<ModelInfo, 'variants'> | undefined): VariantChoice[] {
  const choices: VariantChoice[] = [{ id: DEFAULT_VARIANT, label: variantShortLabel(DEFAULT_VARIANT) }];
  for (const id of variantIDs(model)) {
    const label = variantShortLabel(id);
    choices.push(label === id ? { id, label } : { id, label, hint: id });
  }
  return choices;
}

/**
 * Jauge d'un niveau : `level` crans allumés sur `max`. `null` quand elle ne voudrait rien
 * dire : niveau par défaut (on ignore lequel c'est) ou variantes hors de l'échelle connue.
 */
export function variantGauge(
  model: Pick<ModelInfo, 'variants'> | undefined,
  variant: string,
): { level: number; max: number } | null {
  if (variant === DEFAULT_VARIANT) return null;
  const ranks: number[] = [];
  for (const id of variantIDs(model)) {
    const rank = VARIANT_NAMES.get(id)?.rank;
    if (rank === undefined) return null;
    // « Aucune » est le zéro de l'échelle, pas un cran.
    if (rank > 0) ranks.push(rank);
  }
  const rank = VARIANT_NAMES.get(variant)?.rank;
  if (rank === undefined || ranks.length === 0) return null;
  return { level: ranks.filter((step) => step <= rank).length, max: ranks.length };
}

/**
 * Référence à envoyer au serveur pour un modèle et un niveau. Le niveau par défaut, ou un
 * niveau que le modèle ne propose pas, ne s'écrit pas : c'est son absence qui le désigne.
 */
export function modelRef(model: Pick<ModelInfo, 'id' | 'providerID' | 'variants'>, variant?: string): ModelRef {
  const ref: ModelRef = { id: model.id, providerID: model.providerID };
  if (variant !== undefined && variantIDs(model).includes(variant)) ref.variant = variant;
  return ref;
}
