/**
 * Flux d'événements du serveur (`GET /api/event`, Server-Sent Events).
 *
 * `EventSource` ne sait pas envoyer d'en-tête d'authentification : le flux est donc lu
 * avec `fetch` et découpé à la main. Le flux est volatil par contrat (les événements émis
 * pendant une coupure sont perdus) : à chaque (re)connexion, `onStatus('open')` invite
 * l'appelant à resynchroniser son état par l'API REST.
 */
import { authorizationHeader, getConnection, hasConnection } from '@/api/client';
import type { ServerEvent } from '@/api/types';

/** Découpe incrémentale d'un flux SSE : rend la charge `data:` de chaque événement complet. */
export class SseParser {
  private buffer = '';
  private dataLines: string[] = [];

  push(chunk: string): string[] {
    this.buffer += chunk;
    const events: string[] = [];
    let newline = this.buffer.indexOf('\n');
    while (newline !== -1) {
      const line = this.buffer.slice(0, newline).replace(/\r$/, '');
      this.buffer = this.buffer.slice(newline + 1);
      if (line === '') {
        // Ligne vide : fin d'un événement.
        if (this.dataLines.length > 0) {
          events.push(this.dataLines.join('\n'));
          this.dataLines = [];
        }
      } else if (line.startsWith('data:')) {
        this.dataLines.push(line.slice(5).replace(/^ /, ''));
      }
      // Les commentaires (`: heartbeat`) et les champs `id:`/`event:` ne nous servent pas.
      newline = this.buffer.indexOf('\n');
    }
    return events;
  }
}

/** Valide la forme minimale d'un événement venu du réseau avant de le typer. */
export function parseServerEvent(payload: string): ServerEvent | null {
  let value: unknown;
  try {
    value = JSON.parse(payload);
  } catch {
    console.warn('[événements] charge JSON illisible ignorée');
    return null;
  }
  if (!value || typeof value !== 'object') return null;
  const record = value as Record<string, unknown>;
  if (typeof record.type !== 'string') return null;
  // `data` peut manquer sur certains événements système : on le normalise en objet vide
  // pour que les consommateurs puissent déstructurer sans garde.
  if (record.data === undefined || record.data === null) record.data = {};
  return record as unknown as ServerEvent;
}

export type StreamStatus = 'connecting' | 'open' | 'closed';

export interface EventStreamHandlers {
  onEvent: (event: ServerEvent) => void;
  onStatus: (status: StreamStatus) => void;
}

/** Le serveur émet un battement toutes les 15 s : trois battements manqués = flux mort. */
const SILENCE_TIMEOUT_MS = 45_000;
const BACKOFF_MIN_MS = 500;
const BACKOFF_MAX_MS = 8_000;

/**
 * Ouvre le flux et le maintient ouvert (reconnexion avec attente croissante) jusqu'à
 * l'appel de la fonction renvoyée.
 */
export function openEventStream(handlers: EventStreamHandlers): () => void {
  let stopped = false;
  let controller: AbortController | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let backoff = BACKOFF_MIN_MS;

  const scheduleRetry = (): void => {
    if (stopped) return;
    try {
      handlers.onStatus('connecting');
    } catch (error) {
      // Plus rien n'est en cours à cet instant : si l'exception d'un abonné empêchait de programmer
      // la tentative, le flux resterait éteint pour de bon. On la signale et on retente quand même.
      console.warn('[événements] abonné en erreur :', error instanceof Error ? error.message : error);
    }
    retryTimer = setTimeout(() => void run(), backoff);
    backoff = Math.min(backoff * 2, BACKOFF_MAX_MS);
  };

  const run = async (): Promise<void> => {
    if (stopped) return;
    if (!hasConnection()) {
      scheduleRetry();
      return;
    }
    const { url } = getConnection();
    controller = new AbortController();
    const signal = controller.signal;
    let watchdog: ReturnType<typeof setTimeout> | undefined;
    const armWatchdog = (): void => {
      clearTimeout(watchdog);
      watchdog = setTimeout(() => controller?.abort(), SILENCE_TIMEOUT_MS);
    };

    try {
      armWatchdog();
      const response = await fetch(`${url}/api/event`, {
        headers: { Authorization: authorizationHeader(), Accept: 'text/event-stream' },
        signal,
      });
      if (!response.ok || !response.body) throw new Error(`flux refusé (${response.status})`);

      handlers.onStatus('open');
      backoff = BACKOFF_MIN_MS;

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      const parser = new SseParser();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        armWatchdog();
        for (const payload of parser.push(decoder.decode(value, { stream: true }))) {
          const event = parseServerEvent(payload);
          if (event) handlers.onEvent(event);
        }
      }
    } catch (error) {
      // Coupure réseau, serveur arrêté ou chien de garde : dans tous les cas on retente.
      if (!stopped) console.warn('[événements] flux interrompu :', error instanceof Error ? error.message : error);
    } finally {
      clearTimeout(watchdog);
      // Une sortie qui ne vient pas du réseau (un abonné qui lève une exception) laisserait
      // la requête ouverte sans lecteur, hors d'atteinte de l'arrêt : on la libère toujours.
      controller.abort();
    }
    scheduleRetry();
  };

  handlers.onStatus('connecting');
  void run();

  return () => {
    stopped = true;
    clearTimeout(retryTimer);
    controller?.abort();
    handlers.onStatus('closed');
  };
}
