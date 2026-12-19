/**
 * Tests de la vie d'un terminal côté serveur (`pty-connection.ts`) : ouverture, reprise
 * après coupure, fin du processus, taille, renommage, fermeture.
 *
 * Le serveur est simulé à sa frontière (`PtyTransport`) et se comporte comme le vrai : il
 * garde la sortie de chaque processus, la rejoue à partir du curseur demandé, puis annonce
 * sa position. Le temps passe par des minuteries factices.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/api/client';
import type { PtyInfo } from '@/api/types';
import {
  CREATE_TIMEOUT_MS,
  creationErrorMessage,
  PtyConnection,
  type ConnectionState,
  type PtySocket,
  type PtyTransport,
  type SocketHandlers,
} from '@/features/terminal/pty-connection';
import { STABLE_CONNECTION_MS } from '@/features/terminal/reconnect';

const DIRECTORY = 'C:\\projets\\fournil';

function controlFrame(cursor: number): ArrayBuffer {
  const body = new TextEncoder().encode(JSON.stringify({ cursor }));
  const bytes = new Uint8Array(body.length + 1);
  bytes.set(body, 1);
  return bytes.buffer;
}

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason: unknown) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, resolve, reject };
}

class FakeSocket implements PtySocket {
  readonly sent: string[] = [];
  closedByClient = false;
  private accepted = false;
  private gone = false;

  constructor(
    readonly id: string,
    readonly cursor: number | undefined,
    private readonly handlers: SocketHandlers,
    private readonly server: FakeServer,
  ) {}

  send = (data: string): void => {
    this.sent.push(data);
  };

  close = (): void => {
    this.closedByClient = true;
  };

  /** Connexion établie et toujours debout : le serveur y diffuse la sortie du processus. */
  get live(): boolean {
    return this.accepted && !this.gone && !this.closedByClient;
  }

  /** Le serveur accepte la connexion : rejeu depuis le curseur demandé, puis sa position. */
  accept(): void {
    this.accepted = true;
    this.handlers.onOpen();
    const produced = this.server.outputOf(this.id);
    const replay = produced.slice(this.cursor ?? 0);
    if (replay.length > 0) this.handlers.onMessage(replay);
    this.handlers.onMessage(controlFrame(produced.length));
  }

  emit(data: unknown): void {
    this.handlers.onMessage(data);
  }

  /** La connexion tombe (coupure, refus, ou fermeture par le serveur). */
  drop(): void {
    this.gone = true;
    this.handlers.onClose();
  }
}

class FakeServer implements PtyTransport {
  readonly ptys = new Map<string, PtyInfo>();
  readonly created: { directory: string; body: { title: string; command?: string } }[] = [];
  readonly connects: { id: string; cursor: number | undefined }[] = [];
  readonly sockets: FakeSocket[] = [];
  readonly resizes: { id: string; rows: number; cols: number }[] = [];
  readonly renames: { id: string; title: string }[] = [];
  readonly removed: string[] = [];

  /** Pannes à simuler : la prochaine requête du type concerné échoue avec cette erreur. */
  createError: unknown = null;
  listError: unknown = null;
  connectError: unknown = null;
  removeError: unknown = null;
  renameError: unknown = null;
  resizeError: unknown = null;
  /** Posé : les requêtes concernées restent en vol jusqu'à ce que le test les libère. */
  createGate: Deferred<void> | null = null;
  resizeGate: Deferred<void> | null = null;
  /** Posé : remplace la réponse de la prochaine création (réponse mal formée). */
  createResponse: unknown = undefined;

  private readonly output = new Map<string, string>();
  private serial = 0;

  create = async (directory: string, body: { title: string; command?: string }): Promise<PtyInfo> => {
    this.created.push({ directory, body });
    if (this.createGate) await this.createGate.promise;
    if (this.createError) throw this.createError;
    if (this.createResponse !== undefined) return this.createResponse as PtyInfo;
    this.serial += 1;
    const info: PtyInfo = {
      id: `pty_${this.serial}`,
      title: body.title,
      command: body.command ?? 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
      args: [],
      cwd: directory,
      status: 'running',
      pid: 1000 + this.serial,
    };
    this.ptys.set(info.id, info);
    this.output.set(info.id, '');
    return info;
  };

  list = async (): Promise<PtyInfo[]> => {
    if (this.listError) throw this.listError;
    return [...this.ptys.values()];
  };

  resize = async (_directory: string, id: string, size: { rows: number; cols: number }): Promise<unknown> => {
    this.resizes.push({ id, ...size });
    if (this.resizeGate) await this.resizeGate.promise;
    if (this.resizeError) throw this.resizeError;
    return this.ptys.get(id);
  };

  rename = async (_directory: string, id: string, title: string): Promise<unknown> => {
    this.renames.push({ id, title });
    if (this.renameError) throw this.renameError;
    return this.ptys.get(id);
  };

  remove = async (_directory: string, id: string): Promise<void> => {
    this.removed.push(id);
    if (this.removeError) throw this.removeError;
    this.ptys.delete(id);
  };

  connectUrl = async (_directory: string, id: string, options: { cursor?: number }): Promise<string> => {
    this.connects.push({ id, cursor: options.cursor });
    if (this.connectError) throw this.connectError;
    return `ws://test/${id}#${this.connects.length - 1}`;
  };

  openSocket = (url: string, handlers: SocketHandlers): PtySocket => {
    const request = this.connects[Number(url.slice(url.indexOf('#') + 1))];
    if (!request) throw new Error(`URL inconnue du faux serveur : ${url}`);
    const socket = new FakeSocket(request.id, request.cursor, handlers, this);
    this.sockets.push(socket);
    return socket;
  };

  outputOf(id: string): string {
    return this.output.get(id) ?? '';
  }

  get lastSocket(): FakeSocket {
    const socket = this.sockets[this.sockets.length - 1];
    if (!socket) throw new Error('Aucune connexion ouverte sur le faux serveur.');
    return socket;
  }

  /** Le processus écrit : la sortie est gardée, et diffusée aux connexions vivantes. */
  produce(id: string, text: string): void {
    this.output.set(id, this.outputOf(id) + text);
    for (const socket of this.sockets) {
      if (socket.id === id && socket.live) socket.emit(text);
    }
  }

  /** Le processus se termine : le serveur le marque et ferme ses connexions. */
  exit(id: string, exitCode?: number): void {
    const info = this.ptys.get(id);
    if (info) this.ptys.set(id, { ...info, status: 'exited', exitCode });
    for (const socket of this.sockets) {
      if (socket.id === id && socket.live) socket.drop();
    }
  }
}

const flush = (): Promise<unknown> => vi.advanceTimersByTimeAsync(0);

interface Harness {
  server: FakeServer;
  connection: PtyConnection;
  output: string[];
  states: ConnectionState[];
  resets: () => number;
  phases: () => string[];
}

function harness(options: { title?: string; command?: string | null } = {}): Harness {
  const server = new FakeServer();
  const output: string[] = [];
  const states: ConnectionState[] = [];
  let resets = 0;
  const connection = new PtyConnection({
    directory: DIRECTORY,
    title: options.title ?? 'powershell',
    command: options.command ?? null,
    transport: server,
    onOutput: (text) => output.push(text),
    onChange: (state) => states.push(state),
    onReset: () => {
      resets += 1;
    },
  });
  return { server, connection, output, states, resets: () => resets, phases: () => states.map((state) => state.phase) };
}

/** Terminal ouvert et connecté, prêt pour le scénario du test. */
async function opened(options: { title?: string; command?: string | null } = {}): Promise<Harness> {
  const test = harness(options);
  test.connection.start();
  await flush();
  test.server.lastSocket.accept();
  return test;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('ouverture', () => {
  it('crée le processus dans le dossier, avec le titre et le shell demandés', async () => {
    const { server, connection } = harness({ title: 'bash', command: 'C:\\Program Files\\Git\\bin\\bash.exe' });

    connection.start();
    await flush();

    expect(server.created).toEqual([
      { directory: DIRECTORY, body: { title: 'bash', command: 'C:\\Program Files\\Git\\bin\\bash.exe' } },
    ]);
  });

  it('laisse le serveur choisir son shell quand aucun n’est demandé', async () => {
    const { server, connection } = harness();

    connection.start();
    await flush();

    expect(server.created[0]?.body).toEqual({ title: 'powershell' });
  });

  it('se connecte sans curseur la première fois, pour recevoir tout l’historique', async () => {
    const { server, connection } = harness();

    connection.start();
    await flush();

    expect(server.connects).toEqual([{ id: 'pty_1', cursor: undefined }]);
  });

  it('passe par la création, la connexion, puis l’ouverture', async () => {
    const { states, phases, connection } = await opened();

    expect(phases()).toEqual(['creating', 'connecting', 'open']);
    expect(connection.state).toEqual(states[states.length - 1]);
    expect(connection.state).toMatchObject({ ptyID: 'pty_1', exitCode: null, error: null, attempt: 0 });
  });

  it('rapporte la commande réellement lancée par le serveur', async () => {
    const { connection } = await opened();

    expect(connection.state.command).toBe('C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe');
  });

  it('remet la sortie du processus telle quelle, dans l’ordre', async () => {
    const { server, output } = await opened();

    server.produce('pty_1', 'PS C:\\projets\\fournil> ');
    server.produce('pty_1', '\u001b[32mdir\u001b[0m\r\n');

    expect(output).toEqual(['PS C:\\projets\\fournil> ', '\u001b[32mdir\u001b[0m\r\n']);
  });

  it('rejoue à l’ouverture ce que le processus a écrit avant la connexion', async () => {
    const { server, connection, output } = harness();
    connection.start();
    await flush();
    server.produce('pty_1', 'Windows PowerShell\r\n');

    server.lastSocket.accept();

    expect(output.join('')).toBe('Windows PowerShell\r\n');
  });

  it('ne lance qu’un processus, même si le démarrage est demandé deux fois', async () => {
    const { server, connection } = harness();

    connection.start();
    connection.start();
    await flush();

    expect(server.created).toHaveLength(1);
  });

  it('transmet la saisie une fois la connexion ouverte', async () => {
    const { server, connection } = await opened();

    connection.send('git status\r');

    expect(server.lastSocket.sent).toEqual(['git status\r']);
  });

  it('ne transmet pas la saisie tant que la connexion n’est pas ouverte', async () => {
    const { server, connection } = harness();
    connection.start();
    await flush();

    connection.send('trop tôt');

    expect(server.lastSocket.sent).toEqual([]);
  });
});

describe('échec de création', () => {
  it('passe en échec avec le message du serveur quand il refuse', async () => {
    const { server, connection } = harness();
    server.createError = new ApiError('Mode démonstration : les terminaux ne s’ouvrent que dans le projet de démonstration.', 403, 'GuardBlocked');

    connection.start();
    await flush();

    expect(connection.state).toMatchObject({
      phase: 'failed',
      ptyID: null,
      error: 'Mode démonstration : les terminaux ne s’ouvrent que dans le projet de démonstration.',
    });
    expect(server.connects).toEqual([]);
  });

  it('passe en échec quand le serveur est injoignable', async () => {
    const { server, connection } = harness();
    server.createError = new ApiError('Serveur OpenCode injoignable.', 0, 'NetworkError');

    connection.start();
    await flush();

    expect(connection.state).toMatchObject({ phase: 'failed', error: 'Serveur OpenCode injoignable.' });
  });

  it('cesse d’attendre une création qui ne répond jamais', async () => {
    const { server, connection } = harness({ command: 'C:\\Windows\\System32\\bash.exe' });
    server.createGate = deferred<void>();

    connection.start();
    await vi.advanceTimersByTimeAsync(CREATE_TIMEOUT_MS - 1);
    expect(connection.state.phase).toBe('creating');

    await vi.advanceTimersByTimeAsync(1);
    expect(connection.state).toMatchObject({ phase: 'failed', ptyID: null });
    expect(connection.state.error).toContain('« bash »');
    expect(server.connects).toEqual([]);
  });

  it('supprime le processus d’une création arrivée après le délai', async () => {
    const { server, connection } = harness();
    const gate = deferred<void>();
    server.createGate = gate;

    connection.start();
    await vi.advanceTimersByTimeAsync(CREATE_TIMEOUT_MS);
    gate.resolve();
    await flush();

    expect(connection.state.phase).toBe('failed');
    expect(server.removed).toEqual(['pty_1']);
    expect(server.connects).toEqual([]);
  });

  it('refuse une réponse sans identifiant de terminal', async () => {
    const { server, connection } = harness();
    server.createResponse = { title: 'powershell' };

    connection.start();
    await flush();

    expect(connection.state.phase).toBe('failed');
    expect(connection.state.error).toContain('Réponse inattendue');
    expect(server.connects).toEqual([]);
  });

  it('retente la création sur demande, puis se connecte', async () => {
    const { server, connection, phases } = harness();
    server.createError = new ApiError('Serveur OpenCode injoignable.', 0, 'NetworkError');
    connection.start();
    await flush();

    server.createError = null;
    connection.restart();
    await flush();
    server.lastSocket.accept();

    expect(server.created).toHaveLength(2);
    expect(phases()).toEqual(['creating', 'failed', 'creating', 'connecting', 'open']);
    expect(connection.state.error).toBeNull();
    expect(server.removed).toEqual([]);
  });
});

describe('creationErrorMessage', () => {
  it('nomme le shell que le serveur n’a pas pu lancer', () => {
    const error = new ApiError('Server failed to handle the request. Check server logs for details.', 500, 'UnknownError');

    expect(creationErrorMessage(error, 'C:\\Program Files\\Git\\bin\\bash.exe')).toBe(
      'Le serveur n’a pas pu lancer « bash » (erreur 500).',
    );
  });

  it('parle du shell par défaut quand aucun n’était demandé', () => {
    expect(creationErrorMessage(new ApiError('Bad Gateway', 502), null)).toBe(
      'Le serveur n’a pas pu lancer le shell (erreur 502).',
    );
  });

  it('garde le message du serveur pour un refus explicite', () => {
    expect(creationErrorMessage(new ApiError('Dossier interdit.', 403, 'GuardBlocked'), null)).toBe('Dossier interdit.');
  });

  it('garde le message d’une erreur qui ne vient pas de l’API', () => {
    expect(creationErrorMessage(new Error('panne'), null)).toBe('panne');
  });
});

describe('reprise après une coupure', () => {
  it('signale la reconnexion puis reprend au curseur de ce qui a déjà été reçu', async () => {
    const { server, connection } = await opened();
    server.produce('pty_1', 'abc');
    server.produce('pty_1', 'dé');

    server.lastSocket.drop();
    await flush();

    expect(connection.state).toMatchObject({ phase: 'reconnecting', attempt: 1 });
    await vi.advanceTimersByTimeAsync(500);
    expect(server.connects[1]).toEqual({ id: 'pty_1', cursor: 5 });
  });

  it('ne perd rien et ne répète rien de ce qui a été écrit pendant la coupure', async () => {
    const { server, connection, output } = await opened();
    server.produce('pty_1', 'avant la coupure\r\n');

    server.lastSocket.drop();
    await flush();
    server.produce('pty_1', 'pendant la coupure\r\n');
    await vi.advanceTimersByTimeAsync(500);
    server.lastSocket.accept();
    server.produce('pty_1', 'après la reprise\r\n');

    expect(output.join('')).toBe('avant la coupure\r\npendant la coupure\r\naprès la reprise\r\n');
    expect(connection.state).toMatchObject({ phase: 'open', attempt: 0 });
  });

  it('compte en unités UTF-16, comme le serveur', async () => {
    const { server } = await opened();
    server.produce('pty_1', 'é€\u{1f600}');

    server.lastSocket.drop();
    await flush();
    await vi.advanceTimersByTimeAsync(500);

    expect(server.connects[1]?.cursor).toBe(4);
  });

  it('se fie au curseur annoncé par le serveur plutôt qu’à son propre compte', async () => {
    const { server } = await opened();
    // Le serveur n'a gardé que la fin d'un long historique : il annonce une position plus lointaine.
    server.lastSocket.emit(controlFrame(10_000));
    server.lastSocket.emit('xy');

    server.lastSocket.drop();
    await flush();
    await vi.advanceTimersByTimeAsync(500);

    expect(server.connects[1]?.cursor).toBe(10_002);
  });

  it('ignore les trames binaires inconnues sans décaler le curseur', async () => {
    const { server, output } = await opened();
    server.produce('pty_1', 'abc');
    server.lastSocket.emit(new Uint8Array([0x07, 0x01, 0x02]).buffer);

    server.lastSocket.drop();
    await flush();
    await vi.advanceTimersByTimeAsync(500);

    expect(output).toEqual(['abc']);
    expect(server.connects[1]?.cursor).toBe(3);
  });

  it('attend de plus en plus longtemps tant que la connexion ne revient pas', async () => {
    const { server, connection } = await opened();
    server.lastSocket.drop();
    await flush();

    const waits: number[] = [];
    for (let round = 0; round < 6; round += 1) {
      const before = server.connects.length;
      let waited = 0;
      while (server.connects.length === before) {
        await vi.advanceTimersByTimeAsync(100);
        waited += 100;
      }
      waits.push(waited);
      // La connexion s'établit puis retombe aussitôt : pas de quoi repartir d'une attente courte.
      server.lastSocket.drop();
      await flush();
    }

    expect(waits).toEqual([500, 1000, 2000, 4000, 8000, 8000]);
    expect(connection.state).toMatchObject({ phase: 'reconnecting', attempt: 7 });
  });

  it('repart d’une attente courte après une connexion restée stable', async () => {
    const { server, connection } = await opened();
    server.lastSocket.drop();
    await flush();
    await vi.advanceTimersByTimeAsync(500);
    server.lastSocket.drop();
    await flush();
    expect(connection.state.attempt).toBe(2);
    await vi.advanceTimersByTimeAsync(1000);
    server.lastSocket.accept();

    await vi.advanceTimersByTimeAsync(STABLE_CONNECTION_MS);
    server.lastSocket.drop();
    await flush();

    expect(connection.state).toMatchObject({ phase: 'reconnecting', attempt: 1 });
  });

  it('retente quand le serveur ne répond plus du tout', async () => {
    const { server, connection } = await opened();
    server.listError = new ApiError('Serveur OpenCode injoignable.', 0, 'NetworkError');
    server.connectError = new ApiError('Serveur OpenCode injoignable.', 0, 'NetworkError');

    server.lastSocket.drop();
    await flush();
    expect(connection.state).toMatchObject({ phase: 'reconnecting', attempt: 1 });
    await vi.advanceTimersByTimeAsync(500);
    expect(connection.state).toMatchObject({ phase: 'reconnecting', attempt: 2 });

    // Le serveur revient : la tentative suivante aboutit.
    server.listError = null;
    server.connectError = null;
    await vi.advanceTimersByTimeAsync(1000);
    server.lastSocket.accept();

    expect(connection.state).toMatchObject({ phase: 'open', attempt: 0 });
  });

  it('abrège l’attente quand on demande à se reconnecter tout de suite', async () => {
    const { server, connection } = await opened();
    server.lastSocket.drop();
    await flush();
    await vi.advanceTimersByTimeAsync(500);
    server.lastSocket.drop();
    await flush();
    const before = server.connects.length;

    connection.reconnectNow();
    await flush();

    expect(server.connects).toHaveLength(before + 1);
    // La tentative différée est annulée : elle ne s'ajoute pas à celle-ci.
    await vi.advanceTimersByTimeAsync(10_000);
    expect(server.connects).toHaveLength(before + 1);
  });

  it('ne fait rien si l’on demande une reconnexion alors que rien n’est en attente', async () => {
    const { server, connection } = await opened();

    connection.reconnectNow();
    await flush();

    expect(server.connects).toHaveLength(1);
  });

  it('ne transmet pas la saisie pendant la reconnexion', async () => {
    const { server, connection } = await opened();
    const first = server.lastSocket;
    first.drop();
    await flush();

    connection.send('perdu');

    expect(first.sent).toEqual([]);
  });

  it('ignore ce qu’émettrait encore une connexion déjà remplacée', async () => {
    const { server, output, connection } = await opened();
    const first = server.lastSocket;
    first.drop();
    await flush();
    await vi.advanceTimersByTimeAsync(500);
    server.lastSocket.accept();

    first.emit('fantôme');
    first.drop();
    await flush();

    expect(output).toEqual([]);
    expect(connection.state.phase).toBe('open');
  });
});

describe('fin du processus', () => {
  it('annonce le code de sortie et ne tente pas de se reconnecter', async () => {
    const { server, connection } = await opened();

    server.exit('pty_1', 3);
    await flush();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(connection.state).toMatchObject({ phase: 'exited', exitCode: 3, attempt: 0 });
    expect(server.connects).toHaveLength(1);
  });

  it('accepte une fin sans code de sortie connu', async () => {
    const { server, connection } = await opened();

    server.exit('pty_1');
    await flush();

    expect(connection.state).toMatchObject({ phase: 'exited', exitCode: null });
  });

  it('constate la fin du processus survenue pendant une coupure', async () => {
    const { server, connection } = await opened();
    server.listError = new ApiError('Serveur OpenCode injoignable.', 0, 'NetworkError');
    server.lastSocket.drop();
    await flush();
    server.listError = null;
    const info = server.ptys.get('pty_1');
    if (info) server.ptys.set('pty_1', { ...info, status: 'exited', exitCode: 1 });

    // Le serveur accepte la connexion à un terminal terminé, puis la referme sans rien rejouer.
    await vi.advanceTimersByTimeAsync(500);
    server.lastSocket.drop();
    await flush();

    expect(connection.state).toMatchObject({ phase: 'exited', exitCode: 1 });
  });

  it('annonce la perte quand le serveur ne connaît plus le terminal', async () => {
    const { server, connection } = await opened();
    server.ptys.delete('pty_1');

    server.lastSocket.drop();
    await flush();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(connection.state.phase).toBe('lost');
    expect(server.connects).toHaveLength(1);
  });

  it('annonce la perte quand le ticket de connexion est refusé par un 404', async () => {
    const { server, connection } = await opened();
    server.lastSocket.drop();
    await flush();
    server.connectError = new ApiError('PTY session not found: pty_1', 404, 'PtyNotFoundError');

    await vi.advanceTimersByTimeAsync(500);

    expect(connection.state).toMatchObject({ phase: 'lost', attempt: 0 });
  });

  it('relance : supprime l’ancien processus, vide l’affichage et repart sans curseur', async () => {
    const { server, connection, resets, output } = await opened();
    server.produce('pty_1', 'ancien');
    server.exit('pty_1', 0);
    await flush();

    connection.restart();
    await flush();
    server.lastSocket.accept();
    server.produce('pty_2', 'nouveau');

    expect(server.removed).toEqual(['pty_1']);
    expect(resets()).toBe(1);
    expect(server.connects[1]).toEqual({ id: 'pty_2', cursor: undefined });
    expect(connection.state).toMatchObject({ phase: 'open', ptyID: 'pty_2', exitCode: null });
    expect(output).toEqual(['ancien', 'nouveau']);
  });

  it('relance après une perte sans redemander une suppression inutile', async () => {
    const { server, connection } = await opened();
    server.ptys.delete('pty_1');
    server.lastSocket.drop();
    await flush();

    connection.restart();
    await flush();

    expect(server.removed).toEqual([]);
    expect(connection.state).toMatchObject({ phase: 'connecting', ptyID: 'pty_2' });
  });

  it('relance avec le même titre et le même shell', async () => {
    const { server, connection } = await opened({ title: 'serveur de dev', command: '/usr/bin/zsh' });
    server.exit('pty_1', 0);
    await flush();

    connection.restart();
    await flush();

    expect(server.created[1]?.body).toEqual({ title: 'serveur de dev', command: '/usr/bin/zsh' });
  });
});

describe('taille', () => {
  it('répercute sur le processus la taille connue avant sa création', async () => {
    const { server, connection } = harness();
    connection.resize(100, 30);

    connection.start();
    await flush();

    expect(server.resizes).toEqual([{ id: 'pty_1', rows: 30, cols: 100 }]);
  });

  it('répercute un changement de taille en cours de route', async () => {
    const { server, connection } = await opened();

    connection.resize(120, 40);
    await flush();

    expect(server.resizes).toEqual([{ id: 'pty_1', rows: 40, cols: 120 }]);
  });

  it('n’envoie qu’une requête à la fois et finit sur la dernière taille demandée', async () => {
    const { server, connection } = await opened();
    server.resizeGate = deferred<void>();

    connection.resize(90, 20);
    connection.resize(91, 20);
    connection.resize(92, 21);
    await flush();
    expect(server.resizes).toHaveLength(1);

    server.resizeGate.resolve();
    server.resizeGate = null;
    await flush();

    expect(server.resizes).toEqual([
      { id: 'pty_1', rows: 20, cols: 90 },
      { id: 'pty_1', rows: 21, cols: 92 },
    ]);
  });

  it('ne renvoie pas une taille déjà appliquée', async () => {
    const { server, connection } = await opened();
    connection.resize(80, 24);
    await flush();

    connection.resize(80, 24);
    await flush();

    expect(server.resizes).toHaveLength(1);
  });

  it('ne rejoue pas en boucle un redimensionnement refusé, mais le retente à la reconnexion', async () => {
    const { server, connection } = await opened();
    server.resizeError = new ApiError('refus', 500);

    connection.resize(80, 24);
    await flush();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(server.resizes).toHaveLength(1);

    server.resizeError = null;
    server.lastSocket.drop();
    await flush();
    await vi.advanceTimersByTimeAsync(500);
    server.lastSocket.accept();
    await flush();

    expect(server.resizes).toHaveLength(2);
  });

  it('donne sa taille au nouveau processus après une relance', async () => {
    const { server, connection } = await opened();
    connection.resize(100, 30);
    await flush();
    server.exit('pty_1', 0);
    await flush();

    connection.restart();
    await flush();

    expect(server.resizes[1]).toEqual({ id: 'pty_2', rows: 30, cols: 100 });
  });

  it('n’envoie rien à un processus terminé', async () => {
    const { server, connection } = await opened();
    server.exit('pty_1', 0);
    await flush();

    connection.resize(132, 43);
    await flush();

    expect(server.resizes).toEqual([]);
  });

  it.each<[number, number]>([
    [0, 24],
    [80, 0],
    [-5, 24],
    [80.5, 24],
    [Number.NaN, 24],
  ])('ignore une taille invalide : %d × %d', async (cols, rows) => {
    const { server, connection } = await opened();

    connection.resize(cols, rows);
    await flush();

    expect(server.resizes).toEqual([]);
  });
});

describe('renommage', () => {
  it('renomme le terminal côté serveur', async () => {
    const { server, connection } = await opened();

    await connection.rename('serveur de dev');

    expect(server.renames).toEqual([{ id: 'pty_1', title: 'serveur de dev' }]);
  });

  it('garde le nouveau titre pour la relance', async () => {
    const { server, connection } = await opened();
    await connection.rename('serveur de dev');
    server.exit('pty_1', 0);
    await flush();

    connection.restart();
    await flush();

    expect(server.created[1]?.body.title).toBe('serveur de dev');
  });

  it('propage le refus du serveur et garde l’ancien titre', async () => {
    const { server, connection } = await opened();
    server.renameError = new ApiError('refus', 500);

    await expect(connection.rename('refusé')).rejects.toThrow('refus');

    server.exit('pty_1', 0);
    await flush();
    connection.restart();
    await flush();
    expect(server.created[1]?.body.title).toBe('powershell');
  });

  it('tolère un terminal que le serveur ne connaît plus', async () => {
    const { server, connection } = await opened();
    server.renameError = new ApiError('PTY session not found: pty_1', 404, 'PtyNotFoundError');

    await expect(connection.rename('plus tard')).resolves.toBeUndefined();
  });

  it('retient le titre sans rien demander au serveur tant que le processus n’existe pas', async () => {
    const { server, connection } = harness();
    server.createError = new ApiError('Serveur OpenCode injoignable.', 0, 'NetworkError');
    connection.start();
    await flush();

    await connection.rename('hors ligne');
    server.createError = null;
    connection.restart();
    await flush();

    expect(server.renames).toEqual([]);
    expect(server.created[1]?.body.title).toBe('hors ligne');
  });
});

describe('fermeture', () => {
  it('ferme la connexion et supprime le processus', async () => {
    const { server, connection } = await opened();
    const socket = server.lastSocket;

    await connection.dispose();

    expect(socket.closedByClient).toBe(true);
    expect(server.removed).toEqual(['pty_1']);
  });

  it('supprime aussi un processus terminé, que le serveur garderait listé', async () => {
    const { server, connection } = await opened();
    server.exit('pty_1', 0);
    await flush();

    await connection.dispose();

    expect(server.removed).toEqual(['pty_1']);
  });

  it('supprime le processus arrivé après coup quand on ferme pendant sa création', async () => {
    const { server, connection, phases } = harness();
    server.createGate = deferred<void>();
    connection.start();
    await flush();

    await connection.dispose();
    expect(server.removed).toEqual([]);
    server.createGate.resolve();
    await flush();

    expect(server.removed).toEqual(['pty_1']);
    expect(server.connects).toEqual([]);
    expect(phases()).toEqual(['creating']);
  });

  it('n’émet plus rien après la fermeture', async () => {
    const { server, connection, output, states } = await opened();
    const socket = server.lastSocket;
    const before = states.length;

    await connection.dispose();
    socket.emit('trop tard');
    socket.drop();
    await flush();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(output).toEqual([]);
    expect(states).toHaveLength(before);
    expect(server.connects).toHaveLength(1);
  });

  it('annule la reconnexion en attente', async () => {
    const { server, connection } = await opened();
    server.lastSocket.drop();
    await flush();

    await connection.dispose();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(server.connects).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('ne lance rien si l’on ferme avant de démarrer, ni après', async () => {
    const { server, connection } = harness();

    await connection.dispose();
    connection.start();
    connection.restart();
    connection.reconnectNow();
    await flush();

    expect(server.created).toEqual([]);
    expect(server.removed).toEqual([]);
  });

  it('ne supprime qu’une fois, même fermée deux fois', async () => {
    const { server, connection } = await opened();

    await connection.dispose();
    await connection.dispose();

    expect(server.removed).toEqual(['pty_1']);
  });

  it('tolère un processus que le serveur a déjà supprimé', async () => {
    const { server, connection } = await opened();
    server.removeError = new ApiError('PTY session not found: pty_1', 404, 'PtyNotFoundError');

    await expect(connection.dispose()).resolves.toBeUndefined();
  });

  it('propage un échec de suppression, le processus ayant pu survivre', async () => {
    const { server, connection } = await opened();
    server.removeError = new ApiError('Serveur OpenCode injoignable.', 0, 'NetworkError');

    await expect(connection.dispose()).rejects.toThrow('Serveur OpenCode injoignable.');
  });

  it('ne demande pas la suppression d’un terminal déjà perdu', async () => {
    const { server, connection } = await opened();
    server.ptys.delete('pty_1');
    server.lastSocket.drop();
    await flush();

    await connection.dispose();

    expect(server.removed).toEqual([]);
  });
});
