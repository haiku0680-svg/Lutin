/**
 * Client HTTP bas niveau du serveur OpenCode local.
 *
 * Le serveur écoute sur 127.0.0.1, exige une authentification Basic (utilisateur
 * `opencode`) et n'accepte en CORS que les origines de Lutin. La connexion (URL + mot de
 * passe) est fournie au démarrage par le backend Rust, voir `platform/backend.ts`.
 */

export interface ServerConnection {
  /** Ex. `http://127.0.0.1:54163`, sans slash final. */
  url: string;
  password: string;
  version?: string;
  cliPath?: string;
  pid?: number;
}

/** Erreur d'appel à l'API. `status` vaut 0 quand le serveur est injoignable. */
export class ApiError extends Error {
  readonly status: number;
  readonly tag: string | undefined;

  constructor(message: string, status: number, tag?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.tag = tag;
  }

  get isNetwork(): boolean {
    return this.status === 0;
  }

  get isNotFound(): boolean {
    return this.status === 404;
  }
}

export type QueryValue = string | number | boolean | null | undefined;

export interface RequestOptions {
  query?: Record<string, QueryValue>;
  /**
   * Dossier de travail visé (la « location » d'OpenCode), transmis en
   * `location[directory]=…`. Omis, le serveur utilise son dossier par défaut.
   */
  directory?: string | null;
  body?: unknown;
  signal?: AbortSignal;
  headers?: Record<string, string>;
}

let connection: ServerConnection | null = null;

export function setConnection(next: ServerConnection | null): void {
  connection = next ? { ...next, url: next.url.replace(/\/+$/, '') } : null;
}

export function hasConnection(): boolean {
  return connection !== null;
}

export function getConnection(): ServerConnection {
  if (!connection) {
    throw new ApiError("Le serveur OpenCode n'est pas encore démarré.", 0, 'NotConnected');
  }
  return connection;
}

function basicAuth(password: string): string {
  // btoa n'accepte que du Latin-1 : on passe par les octets UTF-8 pour ne jamais lever.
  const bytes = new TextEncoder().encode(`opencode:${password}`);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return `Basic ${btoa(binary)}`;
}

/** Valeur de l'en-tête `Authorization` pour la connexion courante. */
export function authorizationHeader(): string {
  return basicAuth(getConnection().password);
}

function buildQuery(options: RequestOptions): string {
  const params = new URLSearchParams();
  if (options.directory) params.set('location[directory]', options.directory);
  for (const [key, value] of Object.entries(options.query ?? {})) {
    if (value === undefined || value === null || value === '') continue;
    params.set(key, String(value));
  }
  const text = params.toString();
  return text ? `?${text}` : '';
}

/** Encode un chemin relatif segment par segment (les `/` restent des séparateurs). */
export function encodePath(path: string): string {
  return path
    .replace(/\\/g, '/')
    .split('/')
    .filter((segment) => segment.length > 0)
    .map(encodeURIComponent)
    .join('/');
}

async function readError(response: Response): Promise<ApiError> {
  let tag: string | undefined;
  let message = `Le serveur OpenCode a répondu ${response.status}.`;
  try {
    const body: unknown = await response.json();
    if (body && typeof body === 'object') {
      const record = body as Record<string, unknown>;
      if (typeof record._tag === 'string') tag = record._tag;
      if (typeof record.message === 'string' && record.message.length > 0) message = record.message;
    }
  } catch {
    // Corps absent ou non JSON : le message générique construit plus haut suffit.
  }
  return new ApiError(message, response.status, tag);
}

/** Exécute une requête et renvoie la réponse brute. Lève {@link ApiError} si elle échoue. */
export async function requestRaw(method: string, path: string, options: RequestOptions = {}): Promise<Response> {
  const { url, password } = getConnection();
  const headers: Record<string, string> = { Authorization: basicAuth(password), ...options.headers };
  let body: string | undefined;
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(options.body);
  }

  let response: Response;
  try {
    response = await fetch(`${url}${path}${buildQuery(options)}`, {
      method,
      headers,
      body,
      signal: options.signal,
    });
  } catch (cause) {
    // Une annulation volontaire doit rester reconnaissable par l'appelant.
    if (cause instanceof DOMException && cause.name === 'AbortError') throw cause;
    throw new ApiError('Serveur OpenCode injoignable.', 0, 'NetworkError');
  }

  if (!response.ok) throw await readError(response);
  return response;
}

/** Exécute une requête JSON. Les réponses 204 renvoient `undefined`. */
export async function request<T>(method: string, path: string, options: RequestOptions = {}): Promise<T> {
  const response = await requestRaw(method, path, options);
  if (response.status === 204) return undefined as T;
  const text = await response.text();
  if (text.length === 0) return undefined as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new ApiError(`Réponse illisible du serveur pour ${method} ${path}.`, response.status, 'InvalidJson');
  }
}

/** Construit une URL WebSocket vers le serveur (l'authentification passe par un ticket). */
export function websocketUrl(path: string, query: Record<string, QueryValue> = {}): string {
  const { url } = getConnection();
  return `${url.replace(/^http/, 'ws')}${path}${buildQuery({ query })}`;
}

/** Message d'erreur présentable à l'utilisateur, quelle que soit la nature de l'erreur. */
export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return String(error);
}

/** Vrai si l'erreur est une annulation volontaire (AbortController). */
export function isAbort(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError';
}
