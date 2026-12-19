/**
 * Formulaire « Ajouter un serveur MCP » : validation de la saisie et construction du corps
 * de `PUT /api/experimental/mcp/{nom}`. Logique pure.
 *
 * Les listes (arguments, variables, en-têtes) se saisissent une entrée par ligne : c'est
 * le seul format qui ne demande aucune règle de guillemets, et un chemin Windows avec des
 * espaces (`C:\Program Files\…`) y passe tel quel.
 */
import type { McpConfig } from '@/api/types';

export type McpTransport = 'local' | 'remote';

export interface McpDraft {
  name: string;
  transport: McpTransport;
  /** Programme à lancer (serveur local), pris tel quel. */
  command: string;
  /** Arguments du programme, un par ligne. */
  args: string;
  /** Variables d'environnement, `NOM=valeur` par ligne. */
  environment: string;
  /** Adresse du serveur distant. */
  url: string;
  /** En-têtes HTTP, `Nom: valeur` par ligne. */
  headers: string;
}

export const EMPTY_MCP_DRAFT: McpDraft = {
  name: '',
  transport: 'local',
  command: '',
  args: '',
  environment: '',
  url: '',
  headers: '',
};

export type McpDraftField = keyof McpDraft;
export type McpDraftErrors = Partial<Record<McpDraftField, string>>;

/** Le nom sert d'identifiant dans l'adresse de la route et préfixe les outils du serveur. */
const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const NAME_MAX = 64;
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
/** Caractères admis dans un nom d'en-tête HTTP (« token » de la RFC 9110). */
const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;

/** Lignes non vides, débarrassées des espaces de bord, avec leur numéro (à partir de 1). */
function lines(text: string): { line: number; text: string }[] {
  return text
    .split(/\r?\n/)
    .map((value, index) => ({ line: index + 1, text: value.trim() }))
    .filter((entry) => entry.text.length > 0);
}

/** Arguments d'un serveur local : un par ligne, les lignes vides ignorées. */
export function parseArgs(text: string): string[] {
  return lines(text).map((entry) => entry.text);
}

export interface ParsedPairs {
  pairs: Record<string, string>;
  /** Premier problème rencontré, avec son numéro de ligne ; `null` si tout est lisible. */
  error: string | null;
}

/**
 * Lit des paires `clé<séparateur>valeur`, une par ligne. La valeur peut contenir le
 * séparateur (une URL dans une variable, `Bearer a:b` dans un en-tête) : seul le premier
 * compte. Les espaces autour de la clé et de la valeur sont retirés.
 */
export function parsePairs(text: string, separator: '=' | ':', validKey: RegExp, what: string): ParsedPairs {
  const pairs: Record<string, string> = {};
  const seen = new Set<string>();
  for (const entry of lines(text)) {
    const at = entry.text.indexOf(separator);
    if (at === -1) return { pairs, error: `Ligne ${entry.line} : il manque « ${separator} » entre le nom et la valeur.` };
    const key = entry.text.slice(0, at).trim();
    const value = entry.text.slice(at + 1).trim();
    if (key.length === 0) return { pairs, error: `Ligne ${entry.line} : le nom ${what} est vide.` };
    if (!validKey.test(key)) return { pairs, error: `Ligne ${entry.line} : « ${key} » n’est pas un nom ${what} valable.` };
    // Les en-têtes HTTP ignorent la casse : `Authorization` et `authorization` sont le même.
    const identity = separator === ':' ? key.toLowerCase() : key;
    if (seen.has(identity)) return { pairs, error: `Ligne ${entry.line} : « ${key} » est déjà défini plus haut.` };
    seen.add(identity);
    pairs[key] = value;
  }
  return { pairs, error: null };
}

export const parseEnvironment = (text: string): ParsedPairs => parsePairs(text, '=', ENV_NAME, 'de variable');
export const parseHeaders = (text: string): ParsedPairs => parsePairs(text, ':', HEADER_NAME, 'd’en-tête');

function validateName(name: string): string | undefined {
  const value = name.trim();
  if (value.length === 0) return 'Donnez un nom au serveur.';
  if (value.length > NAME_MAX) return `${NAME_MAX} caractères au plus.`;
  if (!NAME.test(value)) return 'Lettres, chiffres, points, tirets et soulignés seulement, sans espace.';
  return undefined;
}

function validateUrl(text: string): string | undefined {
  const value = text.trim();
  if (value.length === 0) return 'Indiquez l’adresse du serveur.';
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return 'Cette adresse n’est pas lisible : elle doit commencer par https:// ou http://.';
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return 'Seules les adresses https:// et http:// sont acceptées.';
  return undefined;
}

/** Problèmes de la saisie, champ par champ. Un objet vide : le formulaire peut partir. */
export function validateMcpDraft(draft: McpDraft): McpDraftErrors {
  const errors: McpDraftErrors = {};
  const name = validateName(draft.name);
  if (name) errors.name = name;
  if (draft.transport === 'local') {
    if (draft.command.trim().length === 0) errors.command = 'Indiquez le programme à lancer.';
    const environment = parseEnvironment(draft.environment).error;
    if (environment) errors.environment = environment;
  } else {
    const url = validateUrl(draft.url);
    if (url) errors.url = url;
    const headers = parseHeaders(draft.headers).error;
    if (headers) errors.headers = headers;
  }
  return errors;
}

export function hasErrors(errors: McpDraftErrors): boolean {
  return Object.keys(errors).length > 0;
}

/** Vrai si un serveur porte déjà ce nom : l'envoi le remplacera. */
export function replacesExisting(draft: McpDraft, names: readonly string[]): boolean {
  const name = draft.name.trim();
  return name.length > 0 && names.includes(name);
}

/**
 * Configuration à envoyer. Suppose une saisie validée : les lignes illisibles sont alors
 * absentes. Les champs vides sont omis plutôt qu'envoyés vides.
 */
export function buildMcpConfig(draft: McpDraft): McpConfig {
  if (draft.transport === 'local') {
    const environment = parseEnvironment(draft.environment).pairs;
    return {
      type: 'local',
      command: [draft.command.trim(), ...parseArgs(draft.args)],
      ...(Object.keys(environment).length > 0 ? { environment } : {}),
    };
  }
  const headers = parseHeaders(draft.headers).pairs;
  return {
    type: 'remote',
    url: draft.url.trim(),
    ...(Object.keys(headers).length > 0 ? { headers } : {}),
  };
}

/** Ordre des champs dans le formulaire : le premier en erreur reçoit le focus. */
const FIELD_ORDER: readonly McpDraftField[] = ['name', 'command', 'args', 'environment', 'url', 'headers'];

export function firstInvalidField(errors: McpDraftErrors): McpDraftField | null {
  return FIELD_ORDER.find((field) => errors[field] !== undefined) ?? null;
}
