/**
 * Tests du client HTTP bas niveau (`src/api/client.ts`) : connexion, authentification,
 * construction des URL et traduction des erreurs.
 *
 * Le réseau est simulé à sa frontière (`fetch`) : aucun test ne sort de la machine.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  authorizationHeader,
  encodePath,
  errorMessage,
  getConnection,
  hasConnection,
  isAbort,
  request,
  requestRaw,
  setConnection,
  websocketUrl,
} from '@/api/client';
import type { RequestOptions, ServerConnection } from '@/api/client';

/* ── Fabriques et outils ──────────────────────────────────────────────────────────────── */

const BASE_URL = 'http://127.0.0.1:54163';

function makeConnection(overrides: Partial<ServerConnection> = {}): ServerConnection {
  return { url: BASE_URL, password: 'secret', ...overrides };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

/** Gèle un objet en profondeur : toute tentative de mutation lève alors une TypeError. */
function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

/** Décode un en-tête `Authorization: Basic …` en texte UTF-8 (« utilisateur:mot de passe »). */
function decodeBasic(header: string | null): string {
  const encoded = /^Basic ([A-Za-z0-9+/]+={0,2})$/.exec(header ?? '')?.[1];
  if (encoded === undefined) throw new Error(`en-tête Basic invalide : ${String(header)}`);
  const bytes = Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0));
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}

/** Requête reçue par le faux `fetch`, sous une forme commode à inspecter. */
interface SentRequest {
  /** URL exacte passée à `fetch`. */
  href: string;
  url: URL;
  method: string | undefined;
  headers: Headers;
  body: BodyInit | null | undefined;
  signal: AbortSignal | null | undefined;
}

interface FetchStub {
  /** Nombre d'appels réseau effectués. */
  calls(): number;
  /** Dernière requête envoyée. */
  sent(): SentRequest;
}

/** Remplace `fetch` par un faux qui consigne les requêtes et répond via `respond`. */
function stubFetch(respond: () => Response | Promise<Response> = () => jsonResponse({})): FetchStub {
  const fetchMock = vi.fn<typeof fetch>(async () => respond());
  vi.stubGlobal('fetch', fetchMock);
  return {
    calls: () => fetchMock.mock.calls.length,
    sent: () => {
      const call = fetchMock.mock.calls.at(-1);
      if (!call) throw new Error("fetch n'a pas été appelé");
      const [input, init] = call;
      const href = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      return {
        href,
        url: new URL(href),
        method: init?.method,
        headers: new Headers(init?.headers),
        body: init?.body,
        signal: init?.signal,
      };
    },
  };
}

/** Erreur levée par un appel synchrone, pour l'inspecter en détail. */
function thrownBy(action: () => unknown): unknown {
  try {
    action();
  } catch (error) {
    return error;
  }
  throw new Error("l'appel aurait dû lever une erreur");
}

/** Erreur d'une promesse rejetée, pour l'inspecter en détail. */
async function rejectionOf(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('la promesse aurait dû être rejetée');
}

function asApiError(error: unknown): ApiError {
  if (!(error instanceof ApiError)) throw new Error(`ApiError attendue, reçu : ${String(error)}`);
  return error;
}

async function apiErrorOf(promise: Promise<unknown>): Promise<ApiError> {
  return asApiError(await rejectionOf(promise));
}

beforeEach(() => {
  setConnection(null);
});

afterEach(() => {
  setConnection(null);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/* ── ApiError ─────────────────────────────────────────────────────────────────────────── */

describe('ApiError', () => {
  it('est une Error nommée « ApiError » qui porte le statut et le tag', () => {
    const error = new ApiError('Session introuvable', 404, 'SessionNotFoundError');

    expect(error).toBeInstanceOf(Error);
    expect(error).toBeInstanceOf(ApiError);
    expect(error.name).toBe('ApiError');
    expect(error.message).toBe('Session introuvable');
    expect(error.status).toBe(404);
    expect(error.tag).toBe('SessionNotFoundError');
  });

  it('laisse le tag indéfini quand il est omis', () => {
    expect(new ApiError('Erreur', 500).tag).toBeUndefined();
  });

  it.each([
    [0, true, false],
    [404, false, true],
    [400, false, false],
    [500, false, false],
  ])('statut %i : isNetwork vaut %s et isNotFound vaut %s', (status, isNetwork, isNotFound) => {
    const error = new ApiError('Erreur', status);

    expect(error.isNetwork).toBe(isNetwork);
    expect(error.isNotFound).toBe(isNotFound);
  });
});

/* ── Connexion ────────────────────────────────────────────────────────────────────────── */

describe('connexion au serveur', () => {
  it("hasConnection est faux tant qu'aucune connexion n'est configurée", () => {
    expect(hasConnection()).toBe(false);
  });

  it('hasConnection suit les appels à setConnection', () => {
    setConnection(makeConnection());
    expect(hasConnection()).toBe(true);

    setConnection(null);
    expect(hasConnection()).toBe(false);
  });

  it('getConnection lève une ApiError de statut 0 sans connexion', () => {
    const error = asApiError(thrownBy(() => getConnection()));

    expect(error.status).toBe(0);
    expect(error.isNetwork).toBe(true);
    expect(error.tag).toBe('NotConnected');
    expect(error.message).not.toBe('');
  });

  it('getConnection lève de nouveau une fois la connexion retirée', () => {
    setConnection(makeConnection());
    setConnection(null);

    expect(() => getConnection()).toThrow(ApiError);
  });

  it.each([
    ['http://127.0.0.1:54163', 'http://127.0.0.1:54163'],
    ['http://127.0.0.1:54163/', 'http://127.0.0.1:54163'],
    ['http://127.0.0.1:54163///', 'http://127.0.0.1:54163'],
    ['https://exemple.test/opencode/', 'https://exemple.test/opencode'],
  ])('setConnection enregistre %s sous la forme %s', (url, expected) => {
    setConnection(makeConnection({ url }));

    expect(getConnection().url).toBe(expected);
  });

  it('setConnection conserve les autres champs de la connexion', () => {
    setConnection({
      url: `${BASE_URL}/`,
      password: 'secret',
      version: '2.4.2',
      cliPath: 'C:\\outils\\opencode-cli.exe',
      pid: 4242,
    });

    expect(getConnection()).toEqual({
      url: BASE_URL,
      password: 'secret',
      version: '2.4.2',
      cliPath: 'C:\\outils\\opencode-cli.exe',
      pid: 4242,
    });
  });

  it("setConnection ne modifie pas l'objet reçu", () => {
    const input = Object.freeze(makeConnection({ url: `${BASE_URL}/` }));

    setConnection(input);

    expect(input).toEqual({ url: `${BASE_URL}/`, password: 'secret' });
    expect(getConnection().url).toBe(BASE_URL);
  });

  it('setConnection remplace la connexion précédente', () => {
    setConnection(makeConnection({ url: 'http://127.0.0.1:1111', password: 'ancien' }));
    setConnection(makeConnection({ url: 'http://127.0.0.1:2222', password: 'nouveau' }));

    expect(getConnection()).toEqual({ url: 'http://127.0.0.1:2222', password: 'nouveau' });
  });
});

/* ── authorizationHeader ──────────────────────────────────────────────────────────────── */

describe('authorizationHeader', () => {
  it('lève une ApiError de statut 0 sans connexion', () => {
    const error = asApiError(thrownBy(() => authorizationHeader()));

    expect(error.status).toBe(0);
  });

  it("produit un en-tête Basic valide pour l'utilisateur « opencode »", () => {
    setConnection(makeConnection({ password: 's3cret' }));

    // base64("opencode:s3cret"), calculé indépendamment.
    expect(authorizationHeader()).toBe('Basic b3BlbmNvZGU6czNjcmV0');
  });

  it.each(['pässwörd', 'мой-пароль', '密码 🔑', 'deux:points:dedans', ' espaces autour ', ''])(
    'encode en UTF-8 le mot de passe %j',
    (password) => {
      setConnection(makeConnection({ password }));

      expect(decodeBasic(authorizationHeader())).toBe(`opencode:${password}`);
    },
  );

  it('suit la connexion courante', () => {
    setConnection(makeConnection({ password: 'premier' }));
    const first = authorizationHeader();
    setConnection(makeConnection({ password: 'second' }));

    expect(decodeBasic(first)).toBe('opencode:premier');
    expect(decodeBasic(authorizationHeader())).toBe('opencode:second');
  });
});

/* ── encodePath ───────────────────────────────────────────────────────────────────────── */

describe('encodePath', () => {
  it.each([
    ['src/api/client.ts', 'src/api/client.ts'],
    // Antislashs Windows : ce sont des séparateurs.
    ['src\\api\\client.ts', 'src/api/client.ts'],
    ['dossier\\sous-dossier/mixte.txt', 'dossier/sous-dossier/mixte.txt'],
    ['C:\\Users\\Zoé\\notes.txt', 'C%3A/Users/Zo%C3%A9/notes.txt'],
    // Espaces et caractères qui changeraient le sens de l'URL.
    ['mon dossier/notes finales.md', 'mon%20dossier/notes%20finales.md'],
    ['ticket #12.md', 'ticket%20%2312.md'],
    ['quoi ?.txt', 'quoi%20%3F.txt'],
    ['100%.txt', '100%25.txt'],
    ['déjà%20encodé.txt', 'd%C3%A9j%C3%A0%2520encod%C3%A9.txt'],
    ['a+b&c=d.txt', 'a%2Bb%26c%3Dd.txt'],
    // Segments vides : slashs en tête, en fin ou doublés.
    ['/racine/fichier.txt', 'racine/fichier.txt'],
    ['dossier/', 'dossier'],
    ['a//b///c', 'a/b/c'],
    ['\\\\serveur\\partage\\f.txt', 'serveur/partage/f.txt'],
    ['', ''],
    ['/', ''],
    ['\\', ''],
    // Accents et caractères hors du plan de base, encodés en UTF-8.
    ['été/çà et là/naïve.txt', '%C3%A9t%C3%A9/%C3%A7%C3%A0%20et%20l%C3%A0/na%C3%AFve.txt'],
    ['日本語/📁.txt', '%E6%97%A5%E6%9C%AC%E8%AA%9E/%F0%9F%93%81.txt'],
  ])('encode %j en %j', (path, expected) => {
    expect(encodePath(path)).toBe(expected);
  });

  const TRICKY_PATHS = [
    'src/api/client.ts',
    'C:\\Users\\Zoé\\Mes documents\\rapport #3 (final) ?.md',
    '/a//b/',
    '100% sûr/50%25.txt',
    'été/日本語/📁 dossier/a+b&c=d;e,f@g',
    "l'apostrophe/et (parenthèses)/~tilde/étoile*.txt",
    '',
  ];

  it.each(TRICKY_PATHS)('se décode segment par segment vers le chemin %j', (path) => {
    const segments = path.split(/[\\/]/).filter((segment) => segment !== '');
    const decoded = encodePath(path)
      .split('/')
      .filter((segment) => segment !== '')
      .map(decodeURIComponent);

    expect(decoded).toEqual(segments);
  });

  it.each(TRICKY_PATHS)("reste dans le chemin de l'URL, sans créer de requête ni de fragment : %j", (path) => {
    const encoded = encodePath(path);
    const url = new URL(`${BASE_URL}/api/fs/read/${encoded}`);

    expect(encoded).not.toMatch(/[\s\\?#]/);
    expect(url.search).toBe('');
    expect(url.hash).toBe('');
    expect(url.pathname).toBe(`/api/fs/read/${encoded}`);
  });
});

/* ── requestRaw ───────────────────────────────────────────────────────────────────────── */

describe('requestRaw', () => {
  beforeEach(() => {
    setConnection(makeConnection());
  });

  describe('URL et paramètres', () => {
    it("appelle l'URL du serveur suivie du chemin, sans « ? » en l'absence de paramètre", async () => {
      const fetchStub = stubFetch();

      await requestRaw('GET', '/api/session');

      expect(fetchStub.calls()).toBe(1);
      expect(fetchStub.sent().href).toBe(`${BASE_URL}/api/session`);
    });

    it("ne double pas le slash quand l'URL configurée en porte un à la fin", async () => {
      setConnection(makeConnection({ url: `${BASE_URL}/` }));
      const fetchStub = stubFetch();

      await requestRaw('GET', '/api/session');

      expect(fetchStub.sent().href).toBe(`${BASE_URL}/api/session`);
    });

    it.each(['GET', 'POST', 'PUT', 'PATCH', 'DELETE'])('transmet la méthode %s', async (method) => {
      const fetchStub = stubFetch();

      await requestRaw(method, '/api/session/ses_1');

      expect(fetchStub.sent().method).toBe(method);
    });

    it('sérialise les nombres et les booléens', async () => {
      const fetchStub = stubFetch();

      await requestRaw('GET', '/api/session', {
        query: { limit: 60, offset: 0, ratio: 0.5, archived: false, pinned: true, order: 'desc' },
      });

      expect(Object.fromEntries(fetchStub.sent().url.searchParams)).toEqual({
        limit: '60',
        offset: '0',
        ratio: '0.5',
        archived: 'false',
        pinned: 'true',
        order: 'desc',
      });
    });

    it('omet les paramètres undefined, null ou vides', async () => {
      const fetchStub = stubFetch();

      await requestRaw('GET', '/api/session', {
        query: { search: undefined, cursor: null, type: '', limit: 10 },
      });

      expect(Object.fromEntries(fetchStub.sent().url.searchParams)).toEqual({ limit: '10' });
    });

    it("n'ajoute aucun « ? » quand tous les paramètres sont omis", async () => {
      const fetchStub = stubFetch();

      await requestRaw('GET', '/api/session', {
        query: { search: undefined, cursor: null, type: '' },
        directory: null,
      });

      expect(fetchStub.sent().href).toBe(`${BASE_URL}/api/session`);
    });

    it('encode les caractères spéciaux des paramètres de façon réversible', async () => {
      const fetchStub = stubFetch();
      const search = 'été & hiver = 100 % ? #fin + début/milieu';

      await requestRaw('GET', '/api/fs/find', { query: { query: search } });

      const { url } = fetchStub.sent();
      expect(url.pathname).toBe('/api/fs/find');
      expect(url.hash).toBe('');
      expect(Object.fromEntries(url.searchParams)).toEqual({ query: search });
    });

    it('ajoute location[directory] quand un dossier est fourni', async () => {
      const fetchStub = stubFetch();
      const directory = 'C:\\Users\\Zoé\\Mes projets\\lutin';

      await requestRaw('GET', '/api/vcs', { directory });

      expect(Object.fromEntries(fetchStub.sent().url.searchParams)).toEqual({ 'location[directory]': directory });
    });

    it.each([[undefined], [null], ['']])('omet location[directory] quand le dossier vaut %j', async (directory) => {
      const fetchStub = stubFetch();

      await requestRaw('GET', '/api/vcs', { directory });

      expect(fetchStub.sent().href).toBe(`${BASE_URL}/api/vcs`);
    });

    it('combine le dossier et les autres paramètres', async () => {
      const fetchStub = stubFetch();

      await requestRaw('GET', '/api/fs/list', { directory: '/home/zoé/projet', query: { path: 'src/api', limit: 40 } });

      expect(Object.fromEntries(fetchStub.sent().url.searchParams)).toEqual({
        'location[directory]': '/home/zoé/projet',
        path: 'src/api',
        limit: '40',
      });
    });
  });

  describe('en-têtes et corps', () => {
    it("envoie l'en-tête Authorization de la connexion", async () => {
      setConnection(makeConnection({ password: 'pässwörd 日本' }));
      const fetchStub = stubFetch();

      await requestRaw('GET', '/api/info');

      expect(decodeBasic(fetchStub.sent().headers.get('Authorization'))).toBe('opencode:pässwörd 日本');
    });

    it('fusionne les en-têtes fournis avec Authorization', async () => {
      const fetchStub = stubFetch();

      await requestRaw('GET', '/api/fs/read/a.txt', { headers: { Range: 'bytes=0-1024', 'x-opencode-ticket': '1' } });

      const { headers } = fetchStub.sent();
      expect(headers.get('Range')).toBe('bytes=0-1024');
      expect(headers.get('x-opencode-ticket')).toBe('1');
      expect(decodeBasic(headers.get('Authorization'))).toBe('opencode:secret');
    });

    it("n'envoie ni corps ni Content-Type quand aucun corps n'est fourni", async () => {
      const fetchStub = stubFetch();

      await requestRaw('POST', '/api/session/ses_1/interrupt', { headers: { 'x-opencode-ticket': '1' } });

      expect(fetchStub.sent().body ?? null).toBeNull();
      expect(fetchStub.sent().headers.has('Content-Type')).toBe(false);
    });

    it('sérialise le corps en JSON et annonce son Content-Type', async () => {
      const fetchStub = stubFetch();
      const body = { text: 'Bonjour à tous 👋', delivery: null, nested: { list: [1, 2, 3] } };

      await requestRaw('POST', '/api/session/ses_1/prompt', { body });

      const sent = fetchStub.sent();
      expect(sent.headers.get('Content-Type')).toBe('application/json');
      expect(typeof sent.body).toBe('string');
      expect(JSON.parse(String(sent.body))).toEqual(body);
    });

    it.each([[null], [0], [false], [''], [{}], [[]]])(
      'envoie aussi un corps « faux » mais défini : %j',
      async (body) => {
        const fetchStub = stubFetch();

        await requestRaw('POST', '/api/session/ses_1/compact', { body });

        expect(fetchStub.sent().body).toBe(JSON.stringify(body));
        expect(fetchStub.sent().headers.get('Content-Type')).toBe('application/json');
      },
    );

    it("transmet le signal d'annulation", async () => {
      const fetchStub = stubFetch();
      const controller = new AbortController();

      await requestRaw('GET', '/api/info', { signal: controller.signal });

      expect(fetchStub.sent().signal).toBe(controller.signal);
    });

    it('ne modifie pas les options reçues', async () => {
      const fetchStub = stubFetch();
      // Gelées en profondeur : la moindre écriture ferait échouer l'appel.
      const options: RequestOptions = deepFreeze({
        query: { limit: 10, search: 'mot', cursor: undefined },
        directory: 'C:\\projets\\lutin',
        body: { title: 'Titre', nested: { list: [1, 2] } },
        headers: { 'X-Test': '1' },
      });

      await requestRaw('POST', '/api/session', options);

      expect(options).toEqual({
        query: { limit: 10, search: 'mot', cursor: undefined },
        directory: 'C:\\projets\\lutin',
        body: { title: 'Titre', nested: { list: [1, 2] } },
        headers: { 'X-Test': '1' },
      });
      expect(fetchStub.sent().headers.get('X-Test')).toBe('1');
      expect(fetchStub.sent().headers.get('Content-Type')).toBe('application/json');
    });
  });

  describe('réponse', () => {
    it('rend la réponse brute, sans la consommer', async () => {
      const response = new Response('contenu partiel', { status: 206, headers: { 'Content-Type': 'text/plain' } });
      stubFetch(() => response);

      const result = await requestRaw('GET', '/api/fs/read/notes.txt');

      expect(result).toBe(response);
      expect(result.bodyUsed).toBe(false);
      expect(await result.text()).toBe('contenu partiel');
    });

    it("échoue sans appeler le réseau quand aucune connexion n'est configurée", async () => {
      setConnection(null);
      const fetchStub = stubFetch();

      const error = await apiErrorOf(requestRaw('GET', '/api/info'));

      expect(error.status).toBe(0);
      expect(error.tag).toBe('NotConnected');
      expect(fetchStub.calls()).toBe(0);
    });
  });

  describe('erreurs', () => {
    it('traduit une réponse non-OK en ApiError portant le statut, le message et le _tag du corps JSON', async () => {
      stubFetch(() => jsonResponse({ _tag: 'SessionNotFoundError', message: 'Session not found: ses_x' }, 404));

      const error = await apiErrorOf(requestRaw('GET', '/api/session/ses_x'));

      expect(error.status).toBe(404);
      expect(error.message).toBe('Session not found: ses_x');
      expect(error.tag).toBe('SessionNotFoundError');
      expect(error.isNotFound).toBe(true);
      expect(error.isNetwork).toBe(false);
    });

    it.each([
      ['du texte brut', 'Service Unavailable'],
      ['du HTML', '<html><body>Bad Gateway</body></html>'],
      ['vide', ''],
      ['du JSON tronqué', '{"_tag":"UnknownError","mess'],
    ])('donne un message générique citant le statut quand le corps est %s', async (_label, body) => {
      stubFetch(() => new Response(body, { status: 503 }));

      const error = await apiErrorOf(requestRaw('GET', '/api/info'));

      expect(error.status).toBe(503);
      expect(error.tag).toBeUndefined();
      expect(error.message).toContain('503');
    });

    it.each([
      ['sans message', { _tag: 'UnknownError' }],
      ['au message vide', { _tag: 'UnknownError', message: '' }],
      ['au message non textuel', { _tag: 'UnknownError', message: { detail: 'interne' } }],
    ])('garde le _tag mais un message générique pour un corps JSON %s', async (_label, body) => {
      stubFetch(() => jsonResponse(body, 500));

      const error = await apiErrorOf(requestRaw('GET', '/api/info'));

      expect(error.status).toBe(500);
      expect(error.tag).toBe('UnknownError');
      expect(error.message).toContain('500');
    });

    it('ignore un _tag qui n’est pas une chaîne', async () => {
      stubFetch(() => jsonResponse({ _tag: 42, message: 'Requête invalide' }, 400));

      const error = await apiErrorOf(requestRaw('POST', '/api/session'));

      expect(error.status).toBe(400);
      expect(error.message).toBe('Requête invalide');
      expect(error.tag).toBeUndefined();
    });

    it.each(['null', '"texte"', '42', '[]', '["_tag","message"]'])(
      "donne un message générique quand le corps JSON n'est pas un objet d'erreur : %s",
      async (body) => {
        stubFetch(() => new Response(body, { status: 422, headers: { 'Content-Type': 'application/json' } }));

        const error = await apiErrorOf(requestRaw('POST', '/api/session'));

        expect(error.status).toBe(422);
        expect(error.tag).toBeUndefined();
        expect(error.message).toContain('422');
      },
    );

    it('traduit un échec réseau en ApiError de statut 0', async () => {
      stubFetch(() => Promise.reject(new TypeError('Failed to fetch')));

      const error = await apiErrorOf(requestRaw('GET', '/api/info'));

      expect(error.status).toBe(0);
      expect(error.isNetwork).toBe(true);
      expect(error.isNotFound).toBe(false);
      expect(error.tag).toBe('NetworkError');
      expect(error.message).not.toBe('');
    });

    it('propage une AbortError telle quelle', async () => {
      const abort = new DOMException('The operation was aborted.', 'AbortError');
      stubFetch(() => Promise.reject(abort));

      const error = await rejectionOf(requestRaw('GET', '/api/info'));

      expect(error).toBe(abort);
    });

    it("laisse reconnaître l'annulation demandée par l'appelant", async () => {
      // Comme le vrai fetch : la requête en attente est rejetée avec la raison du signal.
      const hangingFetch = vi.fn<typeof fetch>(
        (_input, init) =>
          new Promise<Response>((_resolve, reject) => {
            const signal = init?.signal;
            signal?.addEventListener('abort', () => reject(signal.reason));
          }),
      );
      vi.stubGlobal('fetch', hangingFetch);
      const controller = new AbortController();

      const pending = requestRaw('GET', '/api/session/ses_1/diff', { signal: controller.signal });
      controller.abort();
      const error = await rejectionOf(pending);

      expect(isAbort(error)).toBe(true);
      expect(error).not.toBeInstanceOf(ApiError);
    });
  });
});

/* ── request ──────────────────────────────────────────────────────────────────────────── */

describe('request', () => {
  beforeEach(() => {
    setConnection(makeConnection());
  });

  it('rend le corps JSON décodé', async () => {
    stubFetch(() => jsonResponse({ data: { id: 'ses_1', title: 'Été' } }));

    const result = await request<{ data: { id: string; title: string } }>('GET', '/api/session/ses_1');

    expect(result).toEqual({ data: { id: 'ses_1', title: 'Été' } });
  });

  it('construit la requête comme requestRaw', async () => {
    const fetchStub = stubFetch(() => jsonResponse({ data: null }));

    await request('POST', '/api/pty', {
      directory: 'C:\\projets\\lutin',
      query: { limit: 5 },
      body: { title: 'Terminal' },
      headers: { 'x-opencode-ticket': '1' },
    });

    const sent = fetchStub.sent();
    expect(sent.method).toBe('POST');
    expect(sent.url.origin + sent.url.pathname).toBe(`${BASE_URL}/api/pty`);
    expect(Object.fromEntries(sent.url.searchParams)).toEqual({
      'location[directory]': 'C:\\projets\\lutin',
      limit: '5',
    });
    expect(JSON.parse(String(sent.body))).toEqual({ title: 'Terminal' });
    expect(sent.headers.get('Content-Type')).toBe('application/json');
    expect(sent.headers.get('x-opencode-ticket')).toBe('1');
    expect(decodeBasic(sent.headers.get('Authorization'))).toBe('opencode:secret');
  });

  it('rend undefined pour une réponse 204', async () => {
    stubFetch(() => new Response(null, { status: 204 }));

    expect(await request<void>('DELETE', '/api/session/ses_1')).toBeUndefined();
  });

  it.each([200, 201, 202])('rend undefined pour une réponse %i au corps vide', async (status) => {
    stubFetch(() => new Response('', { status }));

    expect(await request<void>('POST', '/api/session/ses_1/shell')).toBeUndefined();
  });

  it.each([
    ['null', null],
    ['0', 0],
    ['false', false],
    ['""', ''],
    ['[]', []],
  ])('rend telle quelle la valeur JSON %s, sans la confondre avec un corps vide', async (text, expected) => {
    stubFetch(() => new Response(text, { status: 200 }));

    expect(await request<unknown>('GET', '/api/model/default')).toEqual(expected);
  });

  it('lève une ApiError « InvalidJson » quand le corps est illisible', async () => {
    stubFetch(() => new Response('<html>oups</html>', { status: 200 }));

    const error = await apiErrorOf(request('GET', '/api/session/ses_1'));

    expect(error.tag).toBe('InvalidJson');
    expect(error.status).toBe(200);
    expect(error.isNetwork).toBe(false);
    // Le message doit permettre de retrouver la requête fautive.
    expect(error.message).toContain('GET');
    expect(error.message).toContain('/api/session/ses_1');
  });

  it('propage les erreurs du serveur traduites par requestRaw', async () => {
    stubFetch(() => jsonResponse({ _tag: 'ForbiddenError', message: 'Accès refusé' }, 403));

    const error = await apiErrorOf(request('GET', '/api/session/ses_1'));

    expect(error.status).toBe(403);
    expect(error.tag).toBe('ForbiddenError');
    expect(error.message).toBe('Accès refusé');
  });

  it('propage une panne réseau comme ApiError de statut 0', async () => {
    stubFetch(() => Promise.reject(new TypeError('Failed to fetch')));

    const error = await apiErrorOf(request('GET', '/api/info'));

    expect(error.isNetwork).toBe(true);
  });

  it('propage une AbortError telle quelle', async () => {
    const abort = new DOMException('The operation was aborted.', 'AbortError');
    stubFetch(() => Promise.reject(abort));

    expect(await rejectionOf(request('GET', '/api/info'))).toBe(abort);
  });

  it("échoue sans appeler le réseau quand aucune connexion n'est configurée", async () => {
    setConnection(null);
    const fetchStub = stubFetch();

    const error = await apiErrorOf(request('GET', '/api/info'));

    expect(error.status).toBe(0);
    expect(fetchStub.calls()).toBe(0);
  });
});

/* ── websocketUrl ─────────────────────────────────────────────────────────────────────── */

describe('websocketUrl', () => {
  it('remplace http par ws', () => {
    setConnection(makeConnection({ url: 'http://127.0.0.1:54163' }));

    expect(websocketUrl('/api/pty/pty_1/connect')).toBe('ws://127.0.0.1:54163/api/pty/pty_1/connect');
  });

  it('remplace https par wss', () => {
    setConnection(makeConnection({ url: 'https://opencode.exemple.test' }));

    expect(websocketUrl('/api/pty/pty_1/connect')).toBe('wss://opencode.exemple.test/api/pty/pty_1/connect');
  });

  it("ne remplace que le schéma, pas un « http » situé plus loin dans l'adresse", () => {
    setConnection(makeConnection({ url: 'http://http-proxy.test:8080/http' }));

    expect(websocketUrl('/api/http')).toBe('ws://http-proxy.test:8080/http/api/http');
  });

  it('ajoute les paramètres, encodés de façon réversible', () => {
    setConnection(makeConnection());
    const directory = 'C:\\Users\\Zoé\\Mes projets\\lutin';

    const url = new URL(
      websocketUrl('/api/pty/pty_1/connect', { 'location[directory]': directory, ticket: 'tkt_a+b/c=', cursor: -1 }),
    );

    expect(url.protocol).toBe('ws:');
    expect(url.host).toBe('127.0.0.1:54163');
    expect(url.pathname).toBe('/api/pty/pty_1/connect');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      'location[directory]': directory,
      ticket: 'tkt_a+b/c=',
      cursor: '-1',
    });
  });

  it('omet les paramètres undefined, null ou vides, mais garde zéro et false', () => {
    setConnection(makeConnection());

    const url = new URL(
      websocketUrl('/api/pty/pty_1/connect', { cursor: 0, replay: false, absent: undefined, nul: null, vide: '' }),
    );

    expect(Object.fromEntries(url.searchParams)).toEqual({ cursor: '0', replay: 'false' });
  });

  it("n'ajoute pas de « ? » sans paramètre utile", () => {
    setConnection(makeConnection());

    expect(websocketUrl('/api/pty/pty_1/connect')).toBe('ws://127.0.0.1:54163/api/pty/pty_1/connect');
    expect(websocketUrl('/api/pty/pty_1/connect', { cursor: undefined })).toBe(
      'ws://127.0.0.1:54163/api/pty/pty_1/connect',
    );
  });

  it("n'embarque jamais le mot de passe dans l'adresse", () => {
    setConnection(makeConnection({ password: 'ultra-confidentiel' }));

    expect(websocketUrl('/api/pty/pty_1/connect', { ticket: 'tkt_1' })).not.toContain('ultra-confidentiel');
  });

  it('ne modifie pas les paramètres reçus', () => {
    setConnection(makeConnection());
    const query = Object.freeze({ ticket: 'tkt_1', cursor: undefined });

    websocketUrl('/api/pty/pty_1/connect', query);

    expect(query).toEqual({ ticket: 'tkt_1', cursor: undefined });
  });

  it('lève une ApiError de statut 0 sans connexion', () => {
    const error = asApiError(thrownBy(() => websocketUrl('/api/pty/pty_1/connect')));

    expect(error.status).toBe(0);
  });
});

/* ── errorMessage ─────────────────────────────────────────────────────────────────────── */

describe('errorMessage', () => {
  it("rend le message d'une ApiError", () => {
    expect(errorMessage(new ApiError('Session introuvable', 404, 'SessionNotFoundError'))).toBe('Session introuvable');
  });

  it("rend le message d'une Error ordinaire ou d'une de ses sous-classes", () => {
    expect(errorMessage(new Error('boum'))).toBe('boum');
    expect(errorMessage(new TypeError('mauvais type'))).toBe('mauvais type');
    expect(errorMessage(new DOMException('Opération annulée', 'AbortError'))).toBe('Opération annulée');
  });

  it.each([
    ['texte brut', 'texte brut'],
    [42, '42'],
    [false, 'false'],
    [null, 'null'],
    [undefined, 'undefined'],
  ])("convertit en texte la valeur %j, qui n'est pas une Error", (value, expected) => {
    expect(errorMessage(value)).toBe(expected);
  });
});

/* ── isAbort ──────────────────────────────────────────────────────────────────────────── */

describe('isAbort', () => {
  it('reconnaît une DOMException « AbortError »', () => {
    expect(isAbort(new DOMException('The operation was aborted.', 'AbortError'))).toBe(true);
  });

  it("reconnaît la raison d'un AbortController annulé", () => {
    const controller = new AbortController();
    controller.abort();

    expect(isAbort(controller.signal.reason)).toBe(true);
  });

  it('ne confond pas une expiration ou une autre DOMException avec une annulation', () => {
    expect(isAbort(new DOMException('Délai dépassé', 'TimeoutError'))).toBe(false);
    expect(isAbort(new DOMException('Erreur réseau', 'NetworkError'))).toBe(false);
  });

  it('rejette les autres erreurs', () => {
    expect(isAbort(new ApiError('Serveur injoignable', 0, 'NetworkError'))).toBe(false);
    expect(isAbort(new Error('boum'))).toBe(false);
    expect(isAbort(new TypeError('Failed to fetch'))).toBe(false);
  });

  it.each([[null], [undefined], ['AbortError'], [0], [{}]])("rejette la valeur %j, qui n'est pas une erreur", (value) => {
    expect(isAbort(value)).toBe(false);
  });
});
