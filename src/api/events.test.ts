/**
 * Tests du flux d'événements (`src/api/events.ts`) : découpe SSE, validation des charges et
 * maintien de la connexion (reconnexion, attente croissante, chien de garde, arrêt).
 *
 * Le réseau est simulé à sa frontière (`fetch` et le corps de la réponse) et le temps par
 * des minuteries factices : aucun test n'attend réellement ni ne touche au réseau.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';
import { setConnection } from '@/api/client';
import { openEventStream, parseServerEvent, SseParser } from '@/api/events';
import type { EventStreamHandlers, StreamStatus } from '@/api/events';
import type { EventOf, ServerEvent } from '@/api/types';

/* ── Fabriques d'événements ───────────────────────────────────────────────────────────── */

function sessionRenamed(title: string, sessionID = 'ses_1'): EventOf<'session.renamed'> {
  return { id: `evt_renamed_${title}`, type: 'session.renamed', data: { sessionID, title } };
}

function textDelta(delta: string, ordinal = 0): EventOf<'session.text.delta'> {
  return {
    id: `evt_delta_${ordinal}`,
    type: 'session.text.delta',
    data: { sessionID: 'ses_1', assistantMessageID: 'msg_1', ordinal, delta },
  };
}

/** Trame SSE telle que le serveur l'émet : champs `id:` et `event:`, puis la charge JSON. */
function frame(event: ServerEvent): string {
  return `id: ${event.id}\nevent: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
}

/* ── SseParser ────────────────────────────────────────────────────────────────────────── */

/** Flux de référence mêlant tout ce que le serveur peut émettre… */
const SAMPLE_STREAM = [
  ': heartbeat\n\n',
  'id: evt_1\nevent: session.renamed\ndata: {"type":"session.renamed"}\n\n',
  'data: première\r\ndata: seconde\r\n\r\n',
  'data:sans espace\n\n',
  'event: ping\nid: 7\nretry: 1000\n\n',
  'data: dernier\n\n',
].join('');

/** …et les charges qu'un lecteur correct doit en tirer, quel que soit le découpage. */
const SAMPLE_PAYLOADS = ['{"type":"session.renamed"}', 'première\nseconde', 'sans espace', 'dernier'];

describe('SseParser', () => {
  it("rend la charge d'un événement complet", () => {
    const parser = new SseParser();

    expect(parser.push('data: {"type":"server.connected"}\n\n')).toEqual(['{"type":"server.connected"}']);
  });

  it("n'émet rien tant que la ligne vide finale n'est pas arrivée", () => {
    const parser = new SseParser();

    expect(parser.push('data: bonjour')).toEqual([]);
    expect(parser.push('\n')).toEqual([]);
    expect(parser.push('\n')).toEqual(['bonjour']);
  });

  it("n'émet chaque événement qu'une seule fois", () => {
    const parser = new SseParser();
    parser.push('data: unique\n\n');

    expect(parser.push('')).toEqual([]);
    expect(parser.push('\n\n')).toEqual([]);
    expect(parser.push('data: suivant\n\n')).toEqual(['suivant']);
  });

  it('recolle une ligne coupée entre plusieurs morceaux', () => {
    const parser = new SseParser();

    expect(parser.push('da')).toEqual([]);
    expect(parser.push('ta: {"type":"ses')).toEqual([]);
    expect(parser.push('sion.renamed"}\n')).toEqual([]);
    expect(parser.push('\n')).toEqual(['{"type":"session.renamed"}']);
  });

  it('donne le même résultat quel que soit le point de coupure', () => {
    for (let cut = 0; cut <= SAMPLE_STREAM.length; cut += 1) {
      const parser = new SseParser();
      const payloads = [...parser.push(SAMPLE_STREAM.slice(0, cut)), ...parser.push(SAMPLE_STREAM.slice(cut))];

      expect(payloads, `coupure après ${cut} caractères`).toEqual(SAMPLE_PAYLOADS);
    }
  });

  it('recolle un flux livré caractère par caractère', () => {
    const parser = new SseParser();
    const payloads: string[] = [];
    for (const char of SAMPLE_STREAM) payloads.push(...parser.push(char));

    expect(payloads).toEqual(SAMPLE_PAYLOADS);
  });

  it('accepte les fins de ligne CRLF', () => {
    const parser = new SseParser();

    expect(parser.push('id: evt_1\r\ndata: {"a":1}\r\n\r\n')).toEqual(['{"a":1}']);
  });

  it('accepte un CRLF coupé entre deux morceaux', () => {
    const parser = new SseParser();

    expect(parser.push('data: un\r')).toEqual([]);
    expect(parser.push('\n\r')).toEqual([]);
    expect(parser.push('\n')).toEqual(['un']);
  });

  it('joint plusieurs lignes « data: » par un saut de ligne', () => {
    const parser = new SseParser();

    expect(parser.push('data: ligne 1\ndata: ligne 2\ndata: ligne 3\n\n')).toEqual(['ligne 1\nligne 2\nligne 3']);
  });

  it('ignore les commentaires « : heartbeat »', () => {
    const parser = new SseParser();

    expect(parser.push(': heartbeat\n\n')).toEqual([]);
    expect(parser.push(': heartbeat\ndata: utile\n: autre commentaire\n\n')).toEqual(['utile']);
  });

  it('ignore les champs id:, event: et retry:', () => {
    const parser = new SseParser();

    expect(parser.push('id: evt_1\nevent: session.renamed\nretry: 3000\ndata: charge\n\n')).toEqual(['charge']);
    // Un bloc sans ligne « data: » n'est pas un événement, même si « data: » figure dans un autre champ.
    expect(parser.push('id: evt_2\nevent: data: ping\n\n')).toEqual([]);
  });

  it("rend dans l'ordre plusieurs événements reçus dans un même morceau", () => {
    const parser = new SseParser();

    expect(parser.push('data: un\n\ndata: deux\n\ndata: trois\n\n')).toEqual(['un', 'deux', 'trois']);
  });

  it("garde pour l'appel suivant l'événement inachevé en fin de morceau", () => {
    const parser = new SseParser();

    expect(parser.push('data: un\n\ndata: de')).toEqual(['un']);
    expect(parser.push('ux\n\n')).toEqual(['deux']);
  });

  it('accepte une ligne data sans espace après les deux-points', () => {
    const parser = new SseParser();

    expect(parser.push('data:{"a":1}\n\n')).toEqual(['{"a":1}']);
  });

  it("ne retire qu'une seule espace après les deux-points", () => {
    const parser = new SseParser();

    expect(parser.push('data:   indenté  \n\n')).toEqual(['  indenté  ']);
  });

  it('conserve les deux-points et le mot « data: » présents dans la charge', () => {
    const parser = new SseParser();

    expect(parser.push('data: {"texte":"data: a: b"}\n\n')).toEqual(['{"texte":"data: a: b"}']);
  });

  it("n'émet pas d'événement pour des lignes vides répétées", () => {
    const parser = new SseParser();

    expect(parser.push('\n\n\n')).toEqual([]);
    expect(parser.push('data: un\n\n\n\n')).toEqual(['un']);
  });

  it('rend à chaque appel un nouveau tableau, sans retoucher les précédents', () => {
    const parser = new SseParser();
    const first = parser.push('data: un\n\n');
    const second = parser.push('data: deux\n\n');

    expect(first).toEqual(['un']);
    expect(second).toEqual(['deux']);
    expect(second).not.toBe(first);
  });

  it('ne partage aucun état entre deux instances', () => {
    const one = new SseParser();
    const other = new SseParser();
    one.push('data: moitié');

    expect(other.push('data: autre\n\n')).toEqual(['autre']);
    expect(one.push(' complète\n\n')).toEqual(['moitié complète']);
  });
});

/* ── parseServerEvent ─────────────────────────────────────────────────────────────────── */

/** Ce que la console donnerait à lire pour ces appels : chaque argument en texte, erreurs comprises. */
function consoleText(spy: MockInstance<typeof console.warn>): string {
  return spy.mock.calls
    .flat()
    .map((argument: unknown) => (argument instanceof Error ? String(argument) : JSON.stringify(argument)))
    .join(' ');
}

describe('parseServerEvent', () => {
  beforeEach(() => {
    // Les charges illisibles sont signalées par un avertissement : on le tait pendant les tests.
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each(['', 'pas du json', '{"type":"server.connected"', "{'type':'server.connected'}", 'undefined'])(
    'rend null pour le JSON invalide %j',
    (payload) => {
      expect(parseServerEvent(payload)).toBeNull();
    },
  );

  it('signale une charge illisible sans la recopier dans la console', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    // Jeton nu : l'erreur de JSON.parse cite alors le texte fautif, et la consigner le ferait fuiter.
    expect(parseServerEvent('{"type":"session.renamed","jeton":s3cr3t}')).toBeNull();

    // L'événement perdu laisse une trace…
    expect(warn).toHaveBeenCalledTimes(1);
    // …mais pas son contenu : une charge peut porter le texte d'une conversation.
    expect(consoleText(warn)).not.toContain('s3cr3t');
  });

  it.each(['null', '42', '"session.renamed"', 'true', '[]', '[{"type":"session.renamed","data":{}}]'])(
    "rend null pour la valeur %s, qui n'est pas un objet événement",
    (payload) => {
      expect(parseServerEvent(payload)).toBeNull();
    },
  );

  it.each([
    '{}',
    '{"id":"evt_1","data":{}}',
    '{"type":null,"data":{}}',
    '{"type":42,"data":{}}',
    '{"type":["session.renamed"],"data":{}}',
    '{"Type":"session.renamed","data":{}}',
  ])("rend null quand le type manque ou n'est pas une chaîne : %s", (payload) => {
    expect(parseServerEvent(payload)).toBeNull();
  });

  it('normalise un data absent en objet vide', () => {
    expect(parseServerEvent('{"id":"evt_1","type":"server.connected"}')).toEqual({
      id: 'evt_1',
      type: 'server.connected',
      data: {},
    });
  });

  it('normalise un data null en objet vide', () => {
    expect(parseServerEvent('{"id":"evt_1","type":"server.connected","data":null}')).toEqual({
      id: 'evt_1',
      type: 'server.connected',
      data: {},
    });
  });

  it.each([[0], [false], [''], [[]]])('laisse intact un data défini, même « faux » : %j', (data) => {
    const payload = JSON.stringify({ id: 'evt_1', type: 'server.connected', data });

    expect(parseServerEvent(payload)).toEqual({ id: 'evt_1', type: 'server.connected', data });
  });

  it('rend un événement valide tel quel', () => {
    const event: EventOf<'session.created'> = {
      id: 'evt_42',
      type: 'session.created',
      created: 1_764_806_400_000,
      location: { directory: 'C:\\projets\\lutin' },
      data: {
        sessionID: 'ses_1',
        projectID: 'prj_1',
        location: { directory: 'C:\\projets\\lutin' },
        title: 'Été à Paris',
      },
    };

    expect(parseServerEvent(JSON.stringify(event))).toEqual(event);
  });

  it('conserve les champs que ce client ne connaît pas', () => {
    const payload = '{"id":"evt_1","type":"session.renamed","metadata":{"origine":"cli"},"data":{"sessionID":"ses_1","title":"T","futur":true}}';

    expect(parseServerEvent(payload)).toEqual({
      id: 'evt_1',
      type: 'session.renamed',
      metadata: { origine: 'cli' },
      data: { sessionID: 'ses_1', title: 'T', futur: true },
    });
  });
});

/* ── openEventStream ──────────────────────────────────────────────────────────────────── */

const BASE_URL = 'http://127.0.0.1:4096';
const PASSWORD = 'mot-de-passe-de-test';

/** Valeurs documentées du flux : attente minimale et maximale, silence toléré. */
const BACKOFF_MIN_MS = 500;
const BACKOFF_MAX_MS = 8_000;
const SILENCE_TIMEOUT_MS = 45_000;

/** Flux SSE accepté par le faux serveur, que le test alimente à la main. */
interface LiveStream {
  /** Envoie du texte, encodé en UTF-8, comme un morceau reçu du réseau. */
  send(text: string): void;
  /** Envoie des octets bruts (pour couper un caractère en deux). */
  sendBytes(bytes: Uint8Array): void;
  /** Le serveur ferme proprement le flux. */
  end(): void;
  /** La connexion casse pendant la lecture. */
  fail(error: Error): void;
}

/** Requête reçue par le faux serveur ; le test décide de son issue. */
interface Attempt {
  readonly url: string;
  readonly headers: Headers;
  readonly signal: AbortSignal;
  /** Vrai tant que la requête ou son flux est en cours : ni terminé, ni annulé. */
  isLive(): boolean;
  /** Répond 200 avec un flux SSE ouvert. */
  accept(): LiveStream;
  /** Répond par une réponse complète (refus, réponse sans corps…). */
  respond(response: Response): void;
  /** Fait échouer la requête, comme une panne réseau. */
  fail(error: Error): void;
}

interface FakeServer {
  readonly attempts: Attempt[];
  /** Dernière requête reçue. */
  last(): Attempt;
  /** Requêtes encore en cours. */
  live(): Attempt[];
}

/**
 * Remplace `fetch` par un faux serveur. Il respecte le contrat du vrai `fetch` face à
 * l'annulation : le signal rejette la requête en attente et casse le flux déjà ouvert.
 */
function installFakeServer(): FakeServer {
  const attempts: Attempt[] = [];
  const encoder = new TextEncoder();

  const fakeFetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> =>
    new Promise<Response>((resolve, reject) => {
      const signal = init?.signal ?? new AbortController().signal;
      let state: 'pending' | 'streaming' | 'settled' = 'pending';
      const body: { controller?: ReadableStreamDefaultController<Uint8Array> } = {};

      const onAbort = (): void => {
        if (state === 'pending') reject(signal.reason);
        if (state === 'streaming') body.controller?.error(signal.reason);
        state = 'settled';
      };
      if (signal.aborted) onAbort();
      else signal.addEventListener('abort', onAbort, { once: true });

      attempts.push({
        url: typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
        headers: new Headers(init?.headers),
        signal,
        isLive: () => state !== 'settled',
        accept: () => {
          const stream = new ReadableStream<Uint8Array>({
            start(controller) {
              body.controller = controller;
            },
          });
          state = 'streaming';
          resolve(new Response(stream, { status: 200, headers: { 'Content-Type': 'text/event-stream' } }));
          return {
            send: (text) => body.controller?.enqueue(encoder.encode(text)),
            sendBytes: (bytes) => body.controller?.enqueue(bytes),
            end: () => {
              state = 'settled';
              body.controller?.close();
            },
            fail: (error) => {
              state = 'settled';
              body.controller?.error(error);
            },
          };
        },
        respond: (response) => {
          state = 'settled';
          resolve(response);
        },
        fail: (error) => {
          state = 'settled';
          reject(error);
        },
      });
    });

  vi.stubGlobal('fetch', vi.fn<typeof fetch>(fakeFetch));

  return {
    attempts,
    last: () => {
      const attempt = attempts.at(-1);
      if (!attempt) throw new Error("le faux serveur n'a reçu aucune requête");
      return attempt;
    },
    live: () => attempts.filter((attempt) => attempt.isLive()),
  };
}

/** Décode un en-tête `Authorization: Basic …` en texte UTF-8 (« utilisateur:mot de passe »). */
function decodeBasic(header: string | null): string {
  const encoded = /^Basic ([A-Za-z0-9+/]+={0,2})$/.exec(header ?? '')?.[1];
  if (encoded === undefined) throw new Error(`en-tête Basic invalide : ${String(header)}`);
  const bytes = Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0));
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}

/** Laisse aboutir toutes les promesses en attente sans faire avancer l'horloge. */
async function flush(): Promise<void> {
  await vi.advanceTimersByTimeAsync(0);
}

describe('openEventStream', () => {
  let server: FakeServer;
  let warn: MockInstance<typeof console.warn>;
  const stops: (() => void)[] = [];

  interface Recorder {
    statuses: StreamStatus[];
    events: ServerEvent[];
    stop: () => void;
  }

  /** Ouvre le flux en consignant tout ce que reçoivent les abonnés. */
  function startStream(extra: Partial<EventStreamHandlers> = {}): Recorder {
    const statuses: StreamStatus[] = [];
    const events: ServerEvent[] = [];
    const stop = openEventStream({
      onEvent: (event) => {
        events.push(event);
        extra.onEvent?.(event);
      },
      onStatus: (status) => {
        statuses.push(status);
        extra.onStatus?.(status);
      },
    });
    stops.push(stop);
    return { statuses, events, stop };
  }

  /** Ouvre le flux et fait accepter la première requête par le serveur. */
  async function startOpenStream(): Promise<Recorder & { stream: LiveStream }> {
    const recorder = startStream();
    await flush();
    const stream = server.last().accept();
    await flush();
    return { ...recorder, stream };
  }

  /** Vérifie que la tentative suivante part exactement `delay` ms plus tard : ni avant, ni après. */
  async function expectRetryAfter(delay: number): Promise<void> {
    const before = server.attempts.length;
    await vi.advanceTimersByTimeAsync(delay - 1);
    expect(server.attempts, `tentative partie avant ${delay} ms`).toHaveLength(before);
    await vi.advanceTimersByTimeAsync(1);
    expect(server.attempts, `aucune tentative au bout de ${delay} ms`).toHaveLength(before + 1);
  }

  beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-01-15T12:00:00Z') });
    // Chaque coupure est signalée par un avertissement : on le tait pendant les tests.
    warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    server = installFakeServer();
    setConnection({ url: BASE_URL, password: PASSWORD });
  });

  afterEach(async () => {
    // Aucun flux ne doit survivre au test : ses minuteries et ses requêtes fuiraient dans le suivant.
    for (const stop of stops.splice(0)) stop();
    await flush();
    setConnection(null);
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  describe('connexion', () => {
    it('signale « connecting » dès le départ, puis « open » quand le serveur accepte le flux', async () => {
      const { statuses } = startStream();
      expect(statuses).toEqual(['connecting']);

      await flush();
      expect(server.attempts).toHaveLength(1);
      expect(statuses).toEqual(['connecting']);

      server.last().accept();
      await flush();
      expect(statuses).toEqual(['connecting', 'open']);
    });

    it("interroge /api/event en envoyant l'en-tête Authorization de la connexion", async () => {
      setConnection({ url: `${BASE_URL}/`, password: 'pässwörd 日本' });
      startStream();
      await flush();

      const attempt = server.last();
      expect(attempt.url).toBe(`${BASE_URL}/api/event`);
      expect(decodeBasic(attempt.headers.get('Authorization'))).toBe('opencode:pässwörd 日本');
      expect(attempt.headers.get('Accept')).toBe('text/event-stream');
      expect(attempt.signal.aborted).toBe(false);
    });

    it("n'ouvre qu'une seule requête tant que le flux reste ouvert", async () => {
      const { stream, statuses } = await startOpenStream();

      // Dix minutes de vie normale : un battement toutes les 15 s.
      for (let beat = 0; beat < 40; beat += 1) {
        await vi.advanceTimersByTimeAsync(15_000);
        stream.send(': heartbeat\n\n');
        await flush();
      }

      expect(server.attempts).toHaveLength(1);
      expect(statuses).toEqual(['connecting', 'open']);
    });
  });

  describe('événements', () => {
    it("livre les événements à onEvent dans leur ordre d'arrivée", async () => {
      const { stream, events } = await startOpenStream();
      const first = sessionRenamed('Premier');
      const second = textDelta('Bonjour', 0);
      const third = textDelta(' le monde', 1);

      stream.send(frame(first));
      await flush();
      expect(events).toEqual([first]);

      stream.send(frame(second) + frame(third));
      await flush();
      expect(events).toEqual([first, second, third]);
    });

    it('recolle un événement réparti sur plusieurs morceaux réseau', async () => {
      const { stream, events } = await startOpenStream();
      const event = textDelta('un texte assez long pour être coupé');
      const text = frame(event);

      stream.send(text.slice(0, 10));
      await flush();
      stream.send(text.slice(10, 60));
      await flush();
      expect(events).toEqual([]);

      stream.send(text.slice(60));
      await flush();
      expect(events).toEqual([event]);
    });

    it('décode un caractère multi-octet coupé entre deux morceaux', async () => {
      const { stream, events } = await startOpenStream();
      const event = textDelta('déjà vu 🌍 !');
      const bytes = new TextEncoder().encode(frame(event));
      // 0xF0 ouvre la séquence de quatre octets de l'émoji : on coupe en son milieu.
      const cut = bytes.indexOf(0xf0) + 2;

      stream.sendBytes(bytes.slice(0, cut));
      await flush();
      expect(events).toEqual([]);

      stream.sendBytes(bytes.slice(cut));
      await flush();
      expect(events).toEqual([event]);
    });

    it('normalise en objet vide le data absent des événements système', async () => {
      const { stream, events } = await startOpenStream();

      stream.send('data: {"id":"evt_1","type":"server.connected"}\n\n');
      await flush();

      expect(events).toEqual([{ id: 'evt_1', type: 'server.connected', data: {} }]);
    });

    it('ignore battements et charges illisibles sans interrompre le flux', async () => {
      const { stream, events, statuses } = await startOpenStream();
      const event = sessionRenamed('Toujours là');

      stream.send(': heartbeat\n\n');
      stream.send("data: ceci n'est pas du JSON\n\n");
      stream.send('data: {"id":"evt_sans_type","data":{}}\n\n');
      stream.send('data: 42\n\n');
      stream.send(frame(event));
      await flush();

      expect(events).toEqual([event]);
      expect(statuses).toEqual(['connecting', 'open']);
      expect(server.attempts).toHaveLength(1);
    });
  });

  describe('reconnexion', () => {
    it('repasse en « connecting » à la fin du flux, puis rouvre une requête 500 ms plus tard', async () => {
      const { stream, statuses, events } = await startOpenStream();

      stream.end();
      await flush();
      expect(statuses).toEqual(['connecting', 'open', 'connecting']);

      await expectRetryAfter(BACKOFF_MIN_MS);

      // Chaque réouverture est signalée : c'est le moment où l'appelant resynchronise son état.
      const reopened = server.last().accept();
      await flush();
      expect(statuses).toEqual(['connecting', 'open', 'connecting', 'open']);

      const event = sessionRenamed('Après la coupure');
      reopened.send(frame(event));
      await flush();
      expect(events).toEqual([event]);
    });

    it('espace les tentatives de 500 ms, 1 s, 2 s, 4 s, puis plafonne à 8 s', async () => {
      const { statuses } = startStream();
      await flush();

      for (const delay of [500, 1_000, 2_000, 4_000, BACKOFF_MAX_MS, BACKOFF_MAX_MS, BACKOFF_MAX_MS]) {
        server.last().fail(new TypeError('fetch failed'));
        await flush();
        await expectRetryAfter(delay);
      }

      // Aucune tentative n'a abouti : le flux n'a jamais été annoncé ouvert.
      expect(new Set(statuses)).toEqual(new Set<StreamStatus>(['connecting']));
    });

    it("repart de l'attente minimale après une ouverture réussie", async () => {
      startStream();
      await flush();
      for (const delay of [500, 1_000, 2_000]) {
        server.last().fail(new TypeError('fetch failed'));
        await flush();
        await expectRetryAfter(delay);
      }

      const stream = server.last().accept();
      await flush();
      stream.end();
      await flush();
      await expectRetryAfter(BACKOFF_MIN_MS);

      // …et la progression reprend depuis le début.
      server.last().fail(new TypeError('fetch failed'));
      await flush();
      await expectRetryAfter(1_000);
    });

    it.each([401, 404, 500, 503])(
      'retente après une réponse %i, sans signaler « open » ni lire son corps',
      async (status) => {
        const { statuses, events } = startStream();
        await flush();
        const refusal = (): Response =>
          new Response('data: {"id":"evt_1","type":"server.connected","data":{}}\n\n', { status });

        server.last().respond(refusal());
        await flush();
        await expectRetryAfter(500);

        // Un refus ne remet pas l'attente à zéro : elle continue de croître.
        server.last().respond(refusal());
        await flush();
        await expectRetryAfter(1_000);

        expect(new Set(statuses)).toEqual(new Set<StreamStatus>(['connecting']));
        expect(events).toEqual([]);
      },
    );

    it('retente quand la réponse est acceptée mais sans corps', async () => {
      const { statuses } = startStream();
      await flush();

      server.last().respond(new Response(null, { status: 200 }));
      await flush();

      expect(statuses).not.toContain('open');
      await expectRetryAfter(BACKOFF_MIN_MS);
    });

    it('se reconnecte quand la connexion casse en cours de lecture, en consignant la cause', async () => {
      const { stream, statuses, events } = await startOpenStream();
      const event = sessionRenamed('Avant la panne');
      stream.send(frame(event));
      await flush();

      stream.fail(new TypeError('network error'));
      await flush();

      expect(events).toEqual([event]);
      expect(statuses).toEqual(['connecting', 'open', 'connecting']);
      // Une coupure subie laisse une trace, avec sa cause : c'est tout ce qui permet de la diagnostiquer.
      expect(warn).toHaveBeenCalledTimes(1);
      expect(consoleText(warn)).toContain('network error');
      await expectRetryAfter(BACKOFF_MIN_MS);
    });

    it("ne livre pas un événement tronqué par la coupure et ne le recolle pas à la connexion suivante", async () => {
      const { stream, events } = await startOpenStream();
      stream.send('id: evt_1\ndata: {"id":"evt_1","type":"session.renamed","data":{"sessionID":"ses_1",');
      await flush();
      stream.end();
      await flush();
      await vi.advanceTimersByTimeAsync(BACKOFF_MIN_MS);

      const event = sessionRenamed('Entier');
      const reopened = server.last().accept();
      await flush();
      reopened.send(frame(event));
      await flush();

      expect(events).toEqual([event]);
    });

    it('utilise à chaque tentative la connexion courante', async () => {
      const { stream } = await startOpenStream();

      // Le serveur a redémarré sur un autre port, avec un autre mot de passe.
      setConnection({ url: 'http://127.0.0.1:5000', password: 'nouveau' });
      stream.end();
      await flush();
      await vi.advanceTimersByTimeAsync(BACKOFF_MIN_MS);

      expect(server.attempts).toHaveLength(2);
      expect(server.last().url).toBe('http://127.0.0.1:5000/api/event');
      expect(decodeBasic(server.last().headers.get('Authorization'))).toBe('opencode:nouveau');
    });
  });

  describe('sans connexion configurée', () => {
    it("n'appelle jamais le réseau mais continue de programmer des tentatives", async () => {
      setConnection(null);
      const { statuses } = startStream();

      await vi.advanceTimersByTimeAsync(60_000);

      expect(server.attempts).toHaveLength(0);
      expect(new Set(statuses)).toEqual(new Set<StreamStatus>(['connecting']));
      expect(vi.getTimerCount()).toBe(1);
    });

    it('se connecte à la première tentative qui suit la configuration de la connexion', async () => {
      setConnection(null);
      const { statuses } = startStream();
      await flush();

      setConnection({ url: BASE_URL, password: PASSWORD });
      await vi.advanceTimersByTimeAsync(BACKOFF_MIN_MS - 1);
      expect(server.attempts).toHaveLength(0);
      await vi.advanceTimersByTimeAsync(1);
      expect(server.attempts).toHaveLength(1);
      expect(server.last().url).toBe(`${BASE_URL}/api/event`);

      server.last().accept();
      await flush();
      expect(statuses.at(-1)).toBe('open');
    });

    it('patiente sans appel réseau quand la connexion disparaît, puis reprend dès son retour', async () => {
      const { stream, statuses } = await startOpenStream();

      setConnection(null);
      stream.end();
      await flush();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(server.attempts).toHaveLength(1);
      expect(statuses.at(-1)).toBe('connecting');

      setConnection({ url: BASE_URL, password: PASSWORD });
      await vi.advanceTimersByTimeAsync(BACKOFF_MAX_MS);
      expect(server.attempts).toHaveLength(2);
    });
  });

  describe('chien de garde', () => {
    it('abandonne le flux après 45 s de silence, puis se reconnecte', async () => {
      const { statuses } = await startOpenStream();
      const attempt = server.last();

      await vi.advanceTimersByTimeAsync(SILENCE_TIMEOUT_MS - 1);
      expect(attempt.signal.aborted).toBe(false);
      expect(statuses).toEqual(['connecting', 'open']);

      await vi.advanceTimersByTimeAsync(1);
      expect(attempt.signal.aborted).toBe(true);
      expect(statuses).toEqual(['connecting', 'open', 'connecting']);

      await expectRetryAfter(BACKOFF_MIN_MS);
    });

    it("repousse l'échéance à chaque morceau reçu, même un simple battement", async () => {
      const { stream } = await startOpenStream();
      const attempt = server.last();

      await vi.advanceTimersByTimeAsync(30_000);
      stream.send(': heartbeat\n\n');
      await flush();

      await vi.advanceTimersByTimeAsync(SILENCE_TIMEOUT_MS - 1);
      expect(attempt.signal.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(attempt.signal.aborted).toBe(true);
    });

    it('abandonne une requête restée 45 s sans réponse, puis retente', async () => {
      const { statuses } = startStream();
      await flush();
      const attempt = server.last();

      await vi.advanceTimersByTimeAsync(SILENCE_TIMEOUT_MS - 1);
      expect(attempt.signal.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(attempt.signal.aborted).toBe(true);

      expect(statuses).not.toContain('open');
      await expectRetryAfter(BACKOFF_MIN_MS);
    });

    it("n'interrompt pas la connexion suivante avec l'échéance d'une connexion terminée", async () => {
      const { stream } = await startOpenStream();

      // La première connexion se termine au bout de 40 s ; la suivante s'ouvre à 40,5 s.
      await vi.advanceTimersByTimeAsync(40_000);
      stream.end();
      await flush();
      await vi.advanceTimersByTimeAsync(BACKOFF_MIN_MS);
      const second = server.last();
      second.accept();
      await flush();
      expect(server.attempts).toHaveLength(2);

      // À 45 s, l'échéance de la première connexion ne doit plus rien annuler…
      await vi.advanceTimersByTimeAsync(4_500);
      expect(second.signal.aborted).toBe(false);

      // …la seconde a droit à ses propres 45 s de silence.
      await vi.advanceTimersByTimeAsync(SILENCE_TIMEOUT_MS - 4_500 - 1);
      expect(second.signal.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(second.signal.aborted).toBe(true);
    });
  });

  describe('arrêt', () => {
    it('émet « closed » et annule la requête en attente de réponse', async () => {
      const { statuses, stop } = startStream();
      await flush();
      const attempt = server.last();
      expect(attempt.signal.aborted).toBe(false);

      stop();

      expect(statuses).toEqual(['connecting', 'closed']);
      expect(attempt.signal.aborted).toBe(true);
    });

    it('émet « closed », annule le flux ouvert et ne se reconnecte plus', async () => {
      const { statuses, events, stop } = await startOpenStream();
      const attempt = server.last();

      stop();
      expect(statuses).toEqual(['connecting', 'open', 'closed']);
      expect(attempt.signal.aborted).toBe(true);

      await vi.advanceTimersByTimeAsync(10 * 60_000);
      expect(server.attempts).toHaveLength(1);
      expect(statuses).toEqual(['connecting', 'open', 'closed']);
      expect(events).toEqual([]);
      expect(vi.getTimerCount()).toBe(0);
    });

    it('annule la tentative programmée pendant une attente', async () => {
      const { statuses, stop } = startStream();
      await flush();
      server.last().fail(new TypeError('fetch failed'));
      await flush();
      expect(vi.getTimerCount()).toBe(1);

      stop();
      expect(statuses.at(-1)).toBe('closed');
      expect(vi.getTimerCount()).toBe(0);

      await vi.advanceTimersByTimeAsync(10 * 60_000);
      expect(server.attempts).toHaveLength(1);
      expect(statuses.at(-1)).toBe('closed');
    });

    it("s'arrête aussi quand aucune connexion n'est configurée", async () => {
      setConnection(null);
      const { statuses, stop } = startStream();
      await vi.advanceTimersByTimeAsync(2_000);

      stop();
      setConnection({ url: BASE_URL, password: PASSWORD });
      await vi.advanceTimersByTimeAsync(10 * 60_000);

      expect(statuses.at(-1)).toBe('closed');
      expect(statuses.filter((status) => status === 'closed')).toHaveLength(1);
      expect(server.attempts).toHaveLength(0);
      expect(vi.getTimerCount()).toBe(0);
    });

    it("ne signale pas l'arrêt volontaire comme une interruption du flux", async () => {
      const { stop } = await startOpenStream();

      stop();
      await flush();

      expect(warn).not.toHaveBeenCalled();
    });
  });

  describe('robustesse', () => {
    it("ne laisse pas de requête orpheline quand un abonné lève une exception", async () => {
      let failures = 1;
      const { stop } = startStream({
        onEvent: () => {
          if (failures > 0) {
            failures -= 1;
            throw new Error('abonné défaillant');
          }
        },
      });
      await flush();
      const stream = server.last().accept();
      await flush();

      stream.send(frame(sessionRenamed('Titre')));
      await flush();
      await vi.advanceTimersByTimeAsync(BACKOFF_MAX_MS);

      // L'abonné a bien reçu l'événement et levé son exception : sans cela, la suite ne prouverait rien.
      expect(failures).toBe(0);

      // Que le flux survive à l'exception ou qu'il soit rouvert, une seule requête doit rester en vie…
      expect(server.live()).toHaveLength(1);

      // …et l'arrêt doit pouvoir tout annuler.
      stop();
      expect(server.live()).toHaveLength(0);
    });

    it("ne laisse pas de requête orpheline quand onStatus lève une exception à l'ouverture", async () => {
      let failures = 1;
      const { stop } = startStream({
        onStatus: (status) => {
          if (status === 'open' && failures > 0) {
            failures -= 1;
            throw new Error('abonné défaillant');
          }
        },
      });
      await flush();
      // La réponse est acceptée mais l'abonné échoue avant la première lecture : personne ne la lira.
      server.last().accept();
      await flush();
      await vi.advanceTimersByTimeAsync(BACKOFF_MAX_MS);

      expect(failures).toBe(0);
      expect(server.live()).toHaveLength(1);

      stop();
      expect(server.live()).toHaveLength(0);
    });

    it("continue de retenter quand onStatus lève une exception à l'annonce d'une nouvelle tentative", async () => {
      let failures = 0;
      const { stop } = startStream({
        onStatus: (status) => {
          if (status === 'connecting' && failures > 0) {
            failures -= 1;
            throw new Error('abonné défaillant');
          }
        },
      });
      await flush();
      const stream = server.last().accept();
      await flush();

      // Le flux se termine et l'abonné échoue à cet instant précis : plus aucune requête n'est en
      // cours, si bien que sans nouvelle tentative le flux resterait éteint pour de bon.
      failures = 1;
      stream.end();
      await flush();
      expect(failures).toBe(0);
      // Personne ne peut recevoir cette exception : elle doit au moins laisser une trace.
      expect(warn).toHaveBeenCalledTimes(1);
      expect(consoleText(warn)).toContain('abonné défaillant');

      await expectRetryAfter(BACKOFF_MIN_MS);
      expect(server.live()).toHaveLength(1);

      stop();
      expect(server.live()).toHaveLength(0);
    });
  });
});
