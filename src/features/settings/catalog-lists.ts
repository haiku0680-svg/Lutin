/**
 * Agents, commandes et compétences tels que les réglages les listent. Ces noms et ces
 * descriptions viennent de la configuration de l'utilisateur : rien n'est supposé de leur
 * forme ni de leur longueur. Logique pure.
 */
import { matchesQuery } from '@/features/settings/text-search';
import { formatModelRef } from '@/lib/format';
import { basename, dirname, normalizePath } from '@/lib/path';

export interface CatalogEntry {
  /** Identifiant stable dans sa liste (clé de rendu). */
  id: string;
  name: string;
  description: string | null;
}

export interface AgentEntry extends CatalogEntry {
  /** Modèle imposé par l'agent, s'il en a un : « fournisseur/modèle ». */
  model: string | null;
  /** Couleur choisie dans la configuration, vérifiée par `safeSwatchColor`. */
  color: string | null;
}

export interface SkillEntry extends CatalogEntry {
  /** Vrai pour une compétence livrée avec OpenCode (elle n'a pas de fichier sur le disque). */
  builtin: boolean;
  /** Dossier qui contient la compétence, pour celles qui viennent du disque. */
  folder: string | null;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

const nonEmpty = (value: unknown): string | null =>
  typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;

/**
 * OpenCode accepte aussi un nom de couleur du thème à la place d'un code hexadécimal : il est
 * traduit vers le jeton correspondant, pour que la pastille suive le thème de Lutin.
 */
const THEME_SWATCHES: Record<string, string> = {
  primary: 'var(--accent)',
  accent: 'var(--accent)',
  secondary: 'var(--think)',
  success: 'var(--ok)',
  warning: 'var(--warn)',
  error: 'var(--err)',
  info: 'var(--info)',
};

/**
 * Couleur d'agent sûre à poser dans un style : une notation hexadécimale ou un nom de
 * couleur du thème connu. Toute autre valeur CSS (`url(…)`, `var(…)`…) est refusée, car
 * elle vient d'un fichier de configuration et pourrait déclencher une requête ou casser
 * l'affichage.
 */
export function safeSwatchColor(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const color = value.trim().toLowerCase();
  if (Object.hasOwn(THEME_SWATCHES, color)) return THEME_SWATCHES[color] ?? null;
  return /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/.test(color) ? color : null;
}

function readModel(value: unknown): string | null {
  if (!isRecord(value)) return null;
  const id = nonEmpty(value.id);
  const providerID = nonEmpty(value.providerID);
  if (!id || !providerID) return null;
  return formatModelRef({ id, providerID, variant: nonEmpty(value.variant) ?? undefined });
}

/** Schéma des compétences intégrées à OpenCode : `skill://nom/SKILL.md`. */
const BUILTIN_SKILL = /^skill:\/\//i;

/** D'où vient une compétence, d'après le chemin que donne le serveur. */
export function skillOrigin(path: unknown): { builtin: boolean; folder: string | null } {
  const value = nonEmpty(path);
  if (!value) return { builtin: false, folder: null };
  if (BUILTIN_SKILL.test(value)) return { builtin: true, folder: null };
  // Le serveur désigne le fichier `SKILL.md` : c'est son dossier qui porte le nom de la compétence.
  const normalized = normalizePath(value);
  const folder = basename(normalized).toLowerCase() === 'skill.md' ? dirname(normalized) : normalized;
  return { builtin: false, folder: folder.length > 0 ? folder : normalized };
}

function readEntries<T extends CatalogEntry>(
  data: unknown,
  idKey: 'id' | 'name',
  build: (item: Record<string, unknown>, base: CatalogEntry) => T,
): T[] {
  if (!Array.isArray(data)) return [];
  const seen = new Set<string>();
  const entries: T[] = [];
  for (const item of data) {
    if (!isRecord(item)) continue;
    const id = nonEmpty(item[idKey]);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    entries.push(build(item, { id, name: nonEmpty(item.name) ?? id, description: nonEmpty(item.description) }));
  }
  return entries;
}

export function readAgents(data: unknown): AgentEntry[] {
  return readEntries(data, 'id', (item, base) => ({
    ...base,
    model: readModel(item.model),
    color: safeSwatchColor(item.color),
  }));
}

/** Une commande n'a pas d'identifiant propre : son nom en tient lieu. */
export function readCommands(data: unknown): CatalogEntry[] {
  return readEntries(data, 'name', (_item, base) => base);
}

/**
 * Lit la réponse de `GET /api/skill`. Le contenu complet de chaque compétence (des dizaines
 * de kilo-octets) n'est pas retenu : seuls le nom, la description et l'origine s'affichent.
 */
export function readSkills(data: unknown): SkillEntry[] {
  return readEntries(data, 'id', (item, base) => ({ ...base, ...skillOrigin(item.path) }));
}

/** Entrées dont le nom ou la description correspond à la recherche. */
export function filterEntries<T extends CatalogEntry>(entries: readonly T[], query: string): T[] {
  if (query.trim().length === 0) return [...entries];
  return entries.filter((entry) => matchesQuery(query, entry.name, entry.id, entry.description));
}
