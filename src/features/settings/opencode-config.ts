/**
 * Configuration d'OpenCode telle que `GET /api/config` la donne : une pile de documents,
 * du moins prioritaire au plus prioritaire. Lecture des valeurs effectives et du choix du
 * shell. Logique pure.
 */
import type { PermissionEffect } from '@/api/types';
import type { Tone } from '@/ui/badge';

export interface ConfigDocument {
  /** Fichier d'où vient le document ; `null` pour une source sans fichier (variable d'environnement…). */
  path: string | null;
  info: Record<string, unknown>;
}

export interface ConfigSources {
  /** Du moins prioritaire au plus prioritaire, comme le serveur les donne. */
  documents: ConfigDocument[];
  /** Dossiers où OpenCode cherche agents, commandes et compétences. */
  directories: string[];
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const text = (value: unknown): string | null =>
  typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;

export function readConfigSources(data: unknown): ConfigSources {
  const sources: ConfigSources = { documents: [], directories: [] };
  if (!Array.isArray(data)) return sources;
  for (const entry of data) {
    if (!isRecord(entry)) continue;
    if (entry.type === 'document' && isRecord(entry.info)) {
      sources.documents.push({ path: text(entry.path), info: entry.info });
    } else if (entry.type === 'directory') {
      const path = text(entry.path);
      if (path && !sources.directories.includes(path)) sources.directories.push(path);
    }
  }
  return sources;
}

export interface Effective<T> {
  value: T;
  /** Fichier qui fixe la valeur. */
  path: string | null;
}

/** Valeur retenue : celle du document le plus prioritaire qui la définit. */
export function effectiveValue<T>(
  documents: readonly ConfigDocument[],
  read: (info: Record<string, unknown>) => T | null,
): Effective<T> | null {
  for (let index = documents.length - 1; index >= 0; index -= 1) {
    const document = documents[index];
    if (!document) continue;
    const value = read(document.info);
    if (value !== null) return { value, path: document.path };
  }
  return null;
}

export const readShell = (info: Record<string, unknown>): string | null => text(info.shell);
export const readDefaultAgent = (info: Record<string, unknown>): string | null => text(info.default_agent);

/** Modèle par défaut, en `fournisseur/modèle`, éventuellement suivi de sa variante. */
export function readDefaultModel(info: Record<string, unknown>): string | null {
  const model = info.model;
  if (typeof model === 'string') return text(model);
  if (!isRecord(model)) return null;
  const provider = text(model.providerID);
  const id = text(model.model);
  if (!provider || !id) return null;
  const variant = text(model.variant);
  return variant ? `${provider}/${id} · ${variant}` : `${provider}/${id}`;
}

export interface RuleRow {
  action: string;
  resource: string;
  effect: PermissionEffect;
  path: string | null;
}

const EFFECTS: readonly PermissionEffect[] = ['allow', 'ask', 'deny'];

/**
 * Règles d'autorisation de tous les documents, dans l'ordre où OpenCode les applique : la
 * dernière qui correspond l'emporte, donc celles des documents prioritaires viennent après.
 */
export function permissionRules(documents: readonly ConfigDocument[]): RuleRow[] {
  const rows: RuleRow[] = [];
  for (const document of documents) {
    const rules = document.info.permissions;
    if (!Array.isArray(rules)) continue;
    for (const rule of rules) {
      if (!isRecord(rule)) continue;
      const action = text(rule.action);
      const resource = typeof rule.resource === 'string' ? rule.resource : null;
      const effect = EFFECTS.find((candidate) => candidate === rule.effect);
      if (!action || resource === null || !effect) continue;
      rows.push({ action, resource, effect, path: document.path });
    }
  }
  return rows;
}

export interface EffectFacts {
  label: string;
  tone: Tone;
}

const EFFECT_FACTS: Record<PermissionEffect, EffectFacts> = {
  allow: { label: 'Autorisé', tone: 'ok' },
  ask: { label: 'Sur demande', tone: 'warn' },
  deny: { label: 'Refusé', tone: 'err' },
};

export function effectFacts(effect: PermissionEffect): EffectFacts {
  return EFFECT_FACTS[effect];
}

export interface ShellChoice {
  /** Valeur écrite dans la configuration : le nom du shell, ou son chemin si le nom est ambigu. */
  value: string;
  label: string;
  path: string;
}

/**
 * Shells proposés au choix : ceux que le serveur juge utilisables. OpenCode accepte un nom
 * (`pwsh`) comme un chemin ; le nom est plus lisible dans le fichier, et reste valable si le
 * programme change de place. Deux shells du même nom sont désignés par leur chemin.
 */
export function shellChoices(options: unknown): ShellChoice[] {
  if (!Array.isArray(options)) return [];
  const usable: { name: string; path: string }[] = [];
  for (const option of options) {
    if (!isRecord(option) || option.acceptable !== true) continue;
    const path = text(option.path);
    if (!path || usable.some((shell) => shell.path.toLowerCase() === path.toLowerCase())) continue;
    usable.push({ name: text(option.name) ?? path, path });
  }
  return usable.map((shell) => {
    const ambiguous = usable.some((other) => other !== shell && other.name.toLowerCase() === shell.name.toLowerCase());
    return { value: ambiguous ? shell.path : shell.name, label: shell.name, path: shell.path };
  });
}

/** Choix qui correspond à la valeur de la configuration (par nom ou par chemin), s'il y en a un. */
export function matchShell(choices: readonly ShellChoice[], configured: string | null): ShellChoice | null {
  if (configured === null) return null;
  const wanted = configured.toLowerCase();
  return (
    choices.find((choice) => choice.value.toLowerCase() === wanted) ??
    choices.find((choice) => choice.path.toLowerCase() === wanted || choice.label.toLowerCase() === wanted) ??
    null
  );
}
