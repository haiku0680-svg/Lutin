/**
 * Fournisseurs et modèles tels que la section « Modèles et fournisseurs » les présente :
 * regroupés, triés, filtrés. Logique pure.
 */
import type { ModelInfo, ModelRef } from '@/api/types';
import { matchesQuery } from '@/features/settings/text-search';
import type { Tone } from '@/ui/badge';

export type Activation = 'auto' | 'enabled' | 'disabled' | 'unknown';

/**
 * Ce que les réglages retiennent d'un fournisseur. Le serveur renvoie aussi ses en-têtes
 * HTTP et ses réglages de connexion, qui peuvent porter des identifiants : ils sont
 * écartés ici, dès la lecture, pour ne jamais pouvoir atteindre l'écran.
 */
export interface ProviderEntry {
  id: string;
  name: string;
  activation: Activation;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

const nonEmpty = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;

function toActivation(value: unknown): Activation {
  return value === 'auto' || value === 'enabled' || value === 'disabled' ? value : 'unknown';
}

/** Lit la réponse de `GET /api/provider` sans rien supposer de sa forme. */
export function readProviders(data: unknown): ProviderEntry[] {
  if (!Array.isArray(data)) return [];
  const seen = new Set<string>();
  const providers: ProviderEntry[] = [];
  for (const item of data) {
    if (!isRecord(item)) continue;
    const id = nonEmpty(item.id);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    providers.push({ id, name: nonEmpty(item.name) ?? id, activation: toActivation(item.activation) });
  }
  return providers;
}

export interface ModelEntry {
  id: string;
  name: string;
  providerID: string;
  /** Taille de la fenêtre de contexte en jetons, si le serveur la donne. */
  context: number | null;
  status: string;
  isDefault: boolean;
}

export interface ProviderGroup extends ProviderEntry {
  models: ModelEntry[];
  hasDefault: boolean;
  /** Faux : fournisseur absent de la liste du serveur, mais dont des modèles existent. */
  listed: boolean;
}

/**
 * Deux références désignent-elles le même modèle ? Le même identifiant existe chez plusieurs
 * fournisseurs : les deux champs doivent correspondre. La variante ne compte pas.
 */
export function isSameModel(a: ModelRef | null | undefined, b: ModelRef | null | undefined): boolean {
  if (!a || !b) return false;
  return a.id === b.id && a.providerID === b.providerID;
}

/**
 * Lit la fiche d'un modèle sans rien supposer de sa forme : les types décrivent la réponse
 * attendue, le serveur réel peut omettre des champs. `null` si la fiche est inutilisable.
 */
export function readModel(model: unknown, defaultModel?: ModelRef | null): ModelEntry | null {
  if (!isRecord(model)) return null;
  const id = nonEmpty(model.id);
  const providerID = nonEmpty(model.providerID);
  if (!id || !providerID) return null;
  const context = isRecord(model.limit) ? model.limit.context : undefined;
  return {
    id,
    name: nonEmpty(model.name) ?? id,
    providerID,
    context: typeof context === 'number' && Number.isFinite(context) && context > 0 ? context : null,
    status: nonEmpty(model.status) ?? 'active',
    isDefault: isSameModel({ id, providerID }, defaultModel),
  };
}

const ACTIVATION_RANK: Record<Activation, number> = { enabled: 0, auto: 0, unknown: 1, disabled: 2 };

/**
 * Range les modèles sous leur fournisseur. Les fournisseurs actifs passent devant les
 * désactivés, puis l'ordre est alphabétique ; les modèles gardent l'ordre du serveur
 * (du plus récent au plus ancien).
 */
export function groupModels(
  providers: readonly ProviderEntry[],
  models: readonly ModelInfo[],
  defaultModel: ModelRef | null | undefined,
): ProviderGroup[] {
  const groups = new Map<string, ProviderGroup>();
  for (const provider of providers) {
    groups.set(provider.id, { ...provider, models: [], hasDefault: false, listed: true });
  }
  for (const model of models) {
    const entry = readModel(model, defaultModel);
    if (!entry) continue;
    let group = groups.get(entry.providerID);
    if (!group) {
      group = { id: entry.providerID, name: entry.providerID, activation: 'unknown', models: [], hasDefault: false, listed: false };
      groups.set(entry.providerID, group);
    }
    group.models.push(entry);
    if (entry.isDefault) group.hasDefault = true;
  }
  return [...groups.values()].sort(
    (a, b) =>
      ACTIVATION_RANK[a.activation] - ACTIVATION_RANK[b.activation] ||
      a.name.localeCompare(b.name, 'fr', { sensitivity: 'base' }),
  );
}

/**
 * Applique le filtre de recherche. Un fournisseur qui correspond garde tous ses modèles ;
 * sinon seuls ses modèles correspondants restent, et il disparaît s'il n'en a aucun.
 */
export function filterGroups(groups: readonly ProviderGroup[], query: string): ProviderGroup[] {
  if (query.trim().length === 0) return [...groups];
  const result: ProviderGroup[] = [];
  for (const group of groups) {
    if (matchesQuery(query, group.name, group.id)) {
      result.push(group);
      continue;
    }
    const models = group.models.filter((model) => matchesQuery(query, model.name, model.id));
    if (models.length > 0) result.push({ ...group, models });
  }
  return result;
}

export function countModels(groups: readonly ProviderGroup[]): number {
  return groups.reduce((total, group) => total + group.models.length, 0);
}

export interface BadgeFacts {
  label: string;
  tone: Tone;
  /** Précision affichée en infobulle. */
  hint: string;
}

const ACTIVATION_FACTS: Record<Activation, BadgeFacts> = {
  enabled: { label: 'Activé', tone: 'ok', hint: 'Fournisseur activé dans votre configuration' },
  auto: { label: 'Automatique', tone: 'info', hint: 'Fournisseur activé automatiquement par OpenCode' },
  disabled: { label: 'Désactivé', tone: 'neutral', hint: 'Fournisseur désactivé dans votre configuration' },
  unknown: { label: 'Inconnu', tone: 'neutral', hint: 'État d’activation non communiqué par le serveur' },
};

export function activationFacts(activation: Activation): BadgeFacts {
  return ACTIVATION_FACTS[activation];
}

const MODEL_STATUS_FACTS: Record<string, BadgeFacts> = {
  alpha: { label: 'Alpha', tone: 'info', hint: 'Modèle expérimental' },
  beta: { label: 'Bêta', tone: 'info', hint: 'Modèle en préversion' },
  deprecated: { label: 'Obsolète', tone: 'warn', hint: 'Modèle en fin de vie : il sera retiré' },
};

/** Étiquette d'un modèle qui n'est pas simplement « actif » ; `null` pour le cas courant. */
export function modelStatusFacts(status: string): BadgeFacts | null {
  // `hasOwn` : un état inattendu nommé comme une propriété d'objet ne doit rien trouver.
  return Object.hasOwn(MODEL_STATUS_FACTS, status) ? (MODEL_STATUS_FACTS[status] ?? null) : null;
}
