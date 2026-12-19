/**
 * Intégrations d'OpenCode : ce qui se connecte avec des identifiants (fournisseurs de
 * modèles, serveurs MCP protégés par OAuth). Lecture des réponses du serveur, choix d'une
 * méthode de connexion et suivi d'une tentative. Logique pure.
 */
import type {
  ApiNumber,
  AttemptStatus,
  AttemptTime,
  FormField,
  FormInfo,
  IntegrationMethod,
} from '@/api/types';

export type ConnectionKind = 'credential' | 'env';

export interface ConnectionRow {
  kind: ConnectionKind;
  /** Identifiant de l'identifiant enregistré, ou nom de la variable d'environnement. */
  id: string;
  label: string;
  /** Problème signalé par le serveur (jeton expiré…), sinon `null`. */
  problem: string | null;
}

export interface IntegrationRow {
  id: string;
  name: string;
  methods: IntegrationMethod[];
  connections: ConnectionRow[];
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

const text = (value: unknown): string | null =>
  typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;

const isStringArray = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === 'string');

/** Les champs de formulaire sont repris tels quels : le composant des formulaires sait les lire. */
function readForm(value: unknown): FormField[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.filter((field): field is FormField => isRecord(field) && typeof field.key === 'string' && typeof field.type === 'string');
}

function readMethod(value: unknown): IntegrationMethod | null {
  if (!isRecord(value)) return null;
  const form = readForm(value.form);
  const id = text(value.id);
  const label = text(value.label);
  switch (value.type) {
    case 'key':
      return { type: 'key', ...(label ? { label } : {}), ...(form ? { form } : {}) };
    case 'env':
      return isStringArray(value.names) && value.names.length > 0 ? { type: 'env', names: value.names } : null;
    case 'oauth':
    case 'external':
      return id ? { type: value.type, id, label: label ?? id, ...(form ? { form } : {}) } : null;
    case 'command':
      return id && isStringArray(value.command) ? { type: 'command', id, label: label ?? id, command: value.command } : null;
    default:
      // Une méthode apparue dans une version plus récente : on ne sait pas la mener, on l'ignore.
      return null;
  }
}

const METHOD_NAMES: Record<string, string> = {
  key: 'clé d’API',
  oauth: 'connexion au compte',
  external: 'identifiants externes',
};

function readConnection(value: unknown): ConnectionRow | null {
  if (!isRecord(value)) return null;
  const problem = isRecord(value.status) ? text(value.status.message) ?? 'Une nouvelle connexion est nécessaire.' : null;
  if (value.type === 'credential') {
    const id = text(value.id);
    if (!id) return null;
    const method = typeof value.method === 'string' ? METHOD_NAMES[value.method] : undefined;
    return { kind: 'credential', id, label: text(value.label) ?? method ?? 'Identifiant enregistré', problem };
  }
  if (value.type === 'env') {
    const name = text(value.name);
    return name ? { kind: 'env', id: name, label: `Variable ${name}`, problem } : null;
  }
  return null;
}

export function readIntegration(value: unknown): IntegrationRow | null {
  if (!isRecord(value)) return null;
  const id = text(value.id);
  if (!id) return null;
  const methods = Array.isArray(value.methods) ? value.methods.map(readMethod).filter((method) => method !== null) : [];
  const connections = Array.isArray(value.connections)
    ? value.connections.map(readConnection).filter((connection) => connection !== null)
    : [];
  return { id, name: text(value.name) ?? id, methods, connections };
}

/** Lit la réponse de `GET /api/integration`. L'ordre du serveur (alphabétique) est gardé. */
export function readIntegrations(data: unknown): IntegrationRow[] {
  if (!Array.isArray(data)) return [];
  const seen = new Set<string>();
  const rows: IntegrationRow[] = [];
  for (const item of data) {
    const row = readIntegration(item);
    if (!row || seen.has(row.id)) continue;
    seen.add(row.id);
    rows.push(row);
  }
  return rows;
}

export function connectedIntegrations(rows: readonly IntegrationRow[]): IntegrationRow[] {
  return rows.filter((row) => row.connections.length > 0);
}

/**
 * Intégrations dont le nom ou l'identifiant contient le texte cherché ; celles qui
 * commencent par lui passent devant. Les plus de 300 fournisseurs du catalogue rendent
 * ce classement indispensable : « open » doit montrer OpenAI avant « Arcee (open…) ».
 */
export function searchIntegrations(rows: readonly IntegrationRow[], query: string): IntegrationRow[] {
  const needle = query.trim().toLocaleLowerCase('fr');
  if (needle.length === 0) return [...rows];
  const starts: IntegrationRow[] = [];
  const contains: IntegrationRow[] = [];
  for (const row of rows) {
    const name = row.name.toLocaleLowerCase('fr');
    const id = row.id.toLocaleLowerCase('fr');
    if (name.startsWith(needle) || id.startsWith(needle)) starts.push(row);
    else if (name.includes(needle) || id.includes(needle)) contains.push(row);
  }
  return [...starts, ...contains];
}

/** Méthodes que Lutin sait mener de bout en bout. Les variables d'environnement s'expliquent seulement. */
export function interactiveMethods(row: IntegrationRow): IntegrationMethod[] {
  return row.methods.filter((method) => method.type !== 'env');
}

export function envNames(row: IntegrationRow): string[] {
  return row.methods.flatMap((method) => (method.type === 'env' ? method.names : []));
}

/** Clé stable d'une méthode dans une liste : la méthode « clé » n'a pas d'identifiant. */
export function methodKey(method: IntegrationMethod): string {
  if (method.type === 'key' || method.type === 'env') return method.type;
  return `${method.type}:${method.id}`;
}

export function methodLabel(method: IntegrationMethod): string {
  switch (method.type) {
    case 'key':
      return method.label ?? 'Clé d’API';
    case 'env':
      return 'Variable d’environnement';
    default:
      return method.label;
  }
}

/** Ce que la méthode va demander, en une phrase. */
export function methodHint(method: IntegrationMethod): string {
  switch (method.type) {
    case 'key':
      return 'Vous collez une clé fournie par le service ; elle est enregistrée par OpenCode.';
    case 'oauth':
      return 'Vous vous connectez à votre compte dans le navigateur.';
    case 'external':
      return 'OpenCode utilise des identifiants déjà configurés dans un autre outil.';
    case 'command':
      return `OpenCode lance « ${method.command.join(' ')} » sur votre machine.`;
    case 'env':
      return `Définissez ${method.names.join(' ou ')} avant de lancer OpenCode.`;
  }
}

export function methodFields(method: IntegrationMethod): FormField[] {
  return method.type === 'key' || method.type === 'oauth' || method.type === 'external' ? (method.form ?? []) : [];
}

/**
 * Les formulaires des méthodes ont la forme de ceux que l'agent pose dans une
 * conversation : on les habille pour réutiliser la même logique de validation.
 */
export function methodForm(method: IntegrationMethod): FormInfo {
  return { id: methodKey(method), sessionID: '', title: methodLabel(method), fields: methodFields(method) };
}

export type AttemptPhase = 'waiting' | 'done' | 'failed' | 'expired';

export interface AttemptState {
  phase: AttemptPhase;
  /** Message du serveur : la progression d'une commande, ou la raison d'un échec. */
  message: string | null;
}

export function readAttemptStatus(status: AttemptStatus): AttemptState {
  switch (status.status) {
    case 'pending':
      return { phase: 'waiting', message: text(status.message) };
    case 'complete':
      return { phase: 'done', message: null };
    case 'failed':
      return { phase: 'failed', message: text(status.message) ?? 'La connexion a échoué.' };
    case 'expired':
      return { phase: 'expired', message: 'Le délai est dépassé : recommencez la connexion.' };
  }
}

const finite = (value: ApiNumber): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);

/** Millisecondes avant l'expiration d'une tentative ; `null` si elle n'expire pas. */
export function remainingTime(time: AttemptTime, now: number): number | null {
  const expires = finite(time.expires);
  return expires === null ? null : Math.max(0, expires - now);
}

/** Intervalle entre deux interrogations de l'état : vif au début, plus calme ensuite. */
export function pollDelay(elapsed: number): number {
  if (elapsed < 10_000) return 1_000;
  if (elapsed < 60_000) return 2_000;
  return 4_000;
}
