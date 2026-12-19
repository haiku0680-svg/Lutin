/**
 * Vie d'un terminal côté serveur : création du processus, connexion à son flux, reprise
 * après une coupure, fin du processus, suppression.
 *
 * Aucun affichage ici (voir `terminal-session.ts`) : la sortie est remise à `onOutput`,
 * les changements d'état à `onChange`. Le serveur est atteint à travers un `PtyTransport`,
 * remplaçable dans les tests.
 *
 * Reprise sans perte ni doublon : le curseur compte ce qui a déjà été remis à `onOutput`.
 * Après une coupure, on demande au serveur de rejouer à partir de là, ni avant, ni après.
 */
import { ApiError, errorMessage } from '@/api/client';
import { api } from '@/api/endpoints';
import type { PtyInfo } from '@/api/types';
import { advanceCursor, decodeFrame, ptyFate, type PtyFate } from '@/features/terminal/pty-protocol';
import { nextAttempt, reconnectDelay } from '@/features/terminal/reconnect';
import { shellLabel } from '@/features/terminal/terminal-titles';
import { formatDuration } from '@/lib/format';

export type ConnectionPhase =
  /** Le serveur lance le processus. */
  | 'creating'
  /** Le processus existe, la première connexion s'ouvre. */
  | 'connecting'
  | 'open'
  /** Connexion perdue alors que le processus tourne encore : on y retourne. */
  | 'reconnecting'
  /** Le processus est terminé. */
  | 'exited'
  /** Le serveur ne connaît plus ce terminal (il a redémarré, ou l'a supprimé). */
  | 'lost'
  /** Le processus n'a pas pu être lancé. */
  | 'failed';

export interface ConnectionState {
  phase: ConnectionPhase;
  ptyID: string | null;
  /** Commande réellement lancée par le serveur, connue une fois le processus créé. */
  command: string | null;
  exitCode: number | null;
  /** Message présentable à l'utilisateur quand `phase` vaut `failed`. */
  error: string | null;
  /** Numéro de la tentative de reconnexion en cours ; 0 hors reconnexion. */
  attempt: number;
}

export interface SocketHandlers {
  onOpen: () => void;
  onMessage: (data: unknown) => void;
  onClose: () => void;
}

export interface PtySocket {
  send: (data: string) => void;
  /** Ferme la connexion ; plus aucun des `SocketHandlers` n'est appelé ensuite. */
  close: () => void;
}

/** Ce dont la connexion a besoin du serveur. */
export interface PtyTransport {
  create: (directory: string, body: { title: string; command?: string; args?: string[] }) => Promise<PtyInfo>;
  list: (directory: string) => Promise<PtyInfo[]>;
  resize: (directory: string, id: string, size: { rows: number; cols: number }) => Promise<unknown>;
  rename: (directory: string, id: string, title: string) => Promise<unknown>;
  remove: (directory: string, id: string) => Promise<void>;
  connectUrl: (directory: string, id: string, options: { cursor?: number }) => Promise<string>;
  /** Ouvre le flux. Les `handlers` ne sont jamais appelés avant le retour de la fonction. */
  openSocket: (url: string, handlers: SocketHandlers) => PtySocket;
}

function openWebSocket(url: string, handlers: SocketHandlers): PtySocket {
  const socket = new WebSocket(url);
  // Les messages de contrôle arrivent en binaire : un tampon se décode sans attendre, un Blob non.
  socket.binaryType = 'arraybuffer';
  socket.onopen = () => handlers.onOpen();
  socket.onmessage = (event: MessageEvent<unknown>) => handlers.onMessage(event.data);
  // Un événement `error` est toujours suivi de `close` : inutile de l'écouter.
  socket.onclose = () => handlers.onClose();

  return {
    send: (data) => {
      if (socket.readyState === WebSocket.OPEN) socket.send(data);
    },
    close: () => {
      socket.onmessage = null;
      socket.onclose = null;
      if (socket.readyState === WebSocket.CONNECTING) {
        // Fermer une connexion en cours d'ouverture fait écrire une erreur au navigateur :
        // on la laisse aboutir, pour la refermer aussitôt.
        socket.onopen = () => socket.close();
        return;
      }
      socket.onopen = null;
      socket.close();
    },
  };
}

export const serverTransport: PtyTransport = { ...api.pty, openSocket: openWebSocket };

/**
 * Au-delà, on cesse d'attendre la création. Constaté sur Windows : le serveur peut ne
 * jamais répondre pour un shell qu'il liste pourtant (`bash` du lanceur WSL), et l'écran
 * d'ouverture tournerait alors sans fin.
 */
export const CREATE_TIMEOUT_MS = 20_000;

/** La création n'a pas abouti dans le délai imparti. */
export class CreateTimeoutError extends Error {
  constructor() {
    super('Délai de création du terminal dépassé');
    this.name = 'CreateTimeoutError';
  }
}

/** Message d'échec de création, plus parlant que le « 500 » générique du serveur. */
export function creationErrorMessage(error: unknown, command: string | null): string {
  const shell = command ? `« ${shellLabel(command)} »` : 'le shell';
  if (error instanceof CreateTimeoutError) {
    return `Le serveur n’a pas lancé ${shell} en ${formatDuration(CREATE_TIMEOUT_MS)}.`;
  }
  if (error instanceof ApiError && error.status >= 500) {
    return `Le serveur n’a pas pu lancer ${shell} (erreur ${error.status}).`;
  }
  return errorMessage(error);
}

const isNotFound = (error: unknown): boolean => error instanceof ApiError && error.isNotFound;

interface Size {
  cols: number;
  rows: number;
}

export interface PtyConnectionOptions {
  directory: string;
  title: string;
  /** Shell demandé ; `null` laisse le serveur lancer le sien. */
  command: string | null;
  args?: string[];
  onOutput: (text: string) => void;
  onChange: (state: ConnectionState) => void;
  /** Un nouveau processus remplace l'ancien : l'affichage doit repartir de zéro. */
  onReset: () => void;
  transport?: PtyTransport;
}

export class PtyConnection {
  private readonly directory: string;
  private readonly command: string | null;
  private readonly args?: string[];
  private readonly transport: PtyTransport;
  private readonly onOutput: (text: string) => void;
  private readonly onChange: (state: ConnectionState) => void;
  private readonly onReset: () => void;

  private title: string;
  private current: ConnectionState = {
    phase: 'creating',
    ptyID: null,
    command: null,
    exitCode: null,
    error: null,
    attempt: 0,
  };
  private socket: PtySocket | null = null;
  /** Position, dans la sortie du processus, de ce qui a déjà été remis à `onOutput`. */
  private cursor = 0;
  private attempts = 0;
  private openedAt: number | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  /** Change à chaque relance et à la fermeture : les réponses d'une époque révolue sont ignorées. */
  private epoch = 0;
  private started = false;
  private disposed = false;
  private wantedSize: Size | null = null;
  private sentSize: Size | null = null;
  private resizing = false;

  constructor(options: PtyConnectionOptions) {
    this.directory = options.directory;
    this.command = options.command;
    this.args = options.args;
    this.title = options.title;
    this.transport = options.transport ?? serverTransport;
    this.onOutput = options.onOutput;
    this.onChange = options.onChange;
    this.onReset = options.onReset;
  }

  get state(): ConnectionState {
    return this.current;
  }

  /** Lance le processus et s'y connecte. Sans effet au second appel. */
  start(): void {
    if (this.started || this.disposed) return;
    this.started = true;
    void this.create(this.epoch);
  }

  /** Envoie une saisie au processus. Perdue si la connexion n'est pas ouverte. */
  send(data: string): void {
    if (this.current.phase === 'open') this.socket?.send(data);
  }

  /** Taille de l'affichage, à répercuter sur le processus dès que possible. */
  resize(cols: number, rows: number): void {
    if (!Number.isInteger(cols) || !Number.isInteger(rows) || cols < 1 || rows < 1) return;
    if (this.wantedSize?.cols === cols && this.wantedSize.rows === rows) return;
    this.wantedSize = { cols, rows };
    this.pushSize();
  }

  /** Renomme le terminal côté serveur. Rejette si le serveur refuse. */
  async rename(title: string): Promise<void> {
    const id = this.current.ptyID;
    if (id && this.current.phase !== 'lost') {
      try {
        await this.transport.rename(this.directory, id, title);
      } catch (error) {
        // Terminal disparu entre-temps : le titre servira à sa relance.
        if (!isNotFound(error)) throw error;
      }
    }
    this.title = title;
  }

  /** Abrège l'attente avant la prochaine tentative de reconnexion. */
  reconnectNow(): void {
    if (this.disposed || this.retryTimer === null) return;
    this.clearRetry();
    void this.connect(this.epoch);
  }

  /** Remplace le processus (terminé, perdu ou jamais lancé) par un neuf. */
  restart(): void {
    if (this.disposed) return;
    const { ptyID, phase } = this.current;
    this.epoch += 1;
    this.clearRetry();
    this.closeSocket();
    this.cursor = 0;
    this.attempts = 0;
    this.openedAt = null;
    this.sentSize = null;
    this.resizing = false;
    // Un processus terminé reste listé par le serveur tant qu'on ne le supprime pas.
    if (ptyID && phase !== 'lost') void this.discard(ptyID);
    this.onReset();
    void this.create(this.epoch);
  }

  /**
   * Ferme la connexion et supprime le processus côté serveur. Rejette si la suppression
   * échoue : le processus y survit peut-être, à l'appelant de le signaler.
   */
  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    this.epoch += 1;
    this.clearRetry();
    this.closeSocket();
    const { ptyID, phase } = this.current;
    // Sans identifiant, la création est encore en vol : `create` supprimera le processus à son arrivée.
    if (!ptyID || phase === 'lost') return;
    try {
      await this.transport.remove(this.directory, ptyID);
    } catch (error) {
      if (!isNotFound(error)) throw error;
    }
  }

  private stale(epoch: number): boolean {
    return this.disposed || epoch !== this.epoch;
  }

  private set(patch: Partial<ConnectionState>): void {
    this.current = { ...this.current, ...patch };
    this.onChange(this.current);
  }

  private clearRetry(): void {
    if (this.retryTimer !== null) clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }

  private closeSocket(): void {
    this.socket?.close();
    this.socket = null;
  }

  /** Supprime un processus dont plus personne ne veut ; un échec ne mérite qu'une trace. */
  private async discard(id: string): Promise<void> {
    try {
      await this.transport.remove(this.directory, id);
    } catch (error) {
      if (!isNotFound(error)) console.warn('[terminal] suppression impossible :', errorMessage(error));
    }
  }

  private async create(epoch: number): Promise<void> {
    this.set({ phase: 'creating', ptyID: null, command: null, exitCode: null, error: null, attempt: 0 });

    const pending = this.transport.create(
      this.directory,
      this.command ? { title: this.title, command: this.command, ...(this.args ? { args: this.args } : {}) } : { title: this.title },
    );
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new CreateTimeoutError()), CREATE_TIMEOUT_MS);
    });
    let info: PtyInfo;
    try {
      info = await Promise.race([pending, deadline]);
    } catch (error) {
      if (error instanceof CreateTimeoutError) {
        // Une réponse tardive apporterait un processus que plus personne n'attend.
        pending.then(
          (late) => {
            const lateID: unknown = (late as Partial<PtyInfo> | null)?.id;
            if (typeof lateID === 'string' && lateID.length > 0) void this.discard(lateID);
          },
          () => undefined,
        );
      }
      if (!this.stale(epoch)) this.set({ phase: 'failed', error: creationErrorMessage(error, this.command) });
      return;
    } finally {
      clearTimeout(timer);
    }

    // La réponse vient du réseau : sans identifiant, il n'y a rien à quoi se connecter.
    const id: unknown = (info as Partial<PtyInfo> | null)?.id;
    if (typeof id !== 'string' || id.length === 0) {
      if (!this.stale(epoch)) this.set({ phase: 'failed', error: 'Réponse inattendue du serveur à la création du terminal.' });
      return;
    }
    if (this.stale(epoch)) {
      // Onglet fermé pendant la création : ce processus n'a plus de propriétaire.
      void this.discard(id);
      return;
    }

    this.set({ phase: 'connecting', ptyID: id, command: typeof info.command === 'string' ? info.command : null });
    this.pushSize();
    void this.connect(epoch);
  }

  private async connect(epoch: number): Promise<void> {
    const id = this.current.ptyID;
    if (!id) return;
    this.closeSocket();

    let url: string;
    try {
      // Sans curseur, le serveur rejoue tout ce qu'il a gardé : c'est ce qu'on veut la première fois.
      url = await this.transport.connectUrl(this.directory, id, this.cursor > 0 ? { cursor: this.cursor } : {});
    } catch (error) {
      if (this.stale(epoch)) return;
      if (isNotFound(error)) this.set({ phase: 'lost', attempt: 0 });
      else this.retryLater(epoch, null);
      return;
    }
    if (this.stale(epoch)) return;

    const live = (): boolean => this.socket === socket && !this.stale(epoch);
    const socket: PtySocket = this.transport.openSocket(url, {
      onOpen: () => {
        if (!live()) return;
        this.openedAt = Date.now();
        this.set({ phase: 'open', attempt: 0 });
        this.pushSize();
      },
      onMessage: (data) => {
        if (!live()) return;
        const frame = decodeFrame(data);
        this.cursor = advanceCursor(this.cursor, frame);
        if (frame.kind === 'output' && frame.text.length > 0) this.onOutput(frame.text);
      },
      onClose: () => {
        if (!live()) return;
        this.socket = null;
        void this.afterClose(epoch);
      },
    });
    this.socket = socket;
  }

  /** La connexion vient de tomber : le processus est-il terminé, disparu, ou seulement hors de portée ? */
  private async afterClose(epoch: number): Promise<void> {
    const openForMs = this.openedAt === null ? null : Date.now() - this.openedAt;
    this.openedAt = null;
    const id = this.current.ptyID;
    if (!id) return;

    let fate: PtyFate;
    try {
      fate = ptyFate(await this.transport.list(this.directory), id);
    } catch (error) {
      if (this.stale(epoch)) return;
      // Le serveur ne répond plus du tout : même traitement qu'une coupure, on y retournera.
      console.warn('[terminal] état du processus inconnu :', errorMessage(error));
      this.retryLater(epoch, openForMs);
      return;
    }
    if (this.stale(epoch)) return;

    if (fate.state === 'exited') this.set({ phase: 'exited', exitCode: fate.exitCode, attempt: 0 });
    else if (fate.state === 'missing') this.set({ phase: 'lost', attempt: 0 });
    else this.retryLater(epoch, openForMs);
  }

  private retryLater(epoch: number, openForMs: number | null): void {
    this.attempts = nextAttempt(this.attempts, openForMs);
    this.set({ phase: 'reconnecting', attempt: this.attempts });
    this.clearRetry();
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      if (!this.stale(epoch)) void this.connect(epoch);
    }, reconnectDelay(this.attempts));
  }

  private isAlive(): boolean {
    const { phase } = this.current;
    return phase === 'connecting' || phase === 'open' || phase === 'reconnecting';
  }

  /** Répercute la taille voulue sur le processus, une requête à la fois (la dernière taille gagne). */
  private pushSize(): void {
    const id = this.current.ptyID;
    const size = this.wantedSize;
    if (!id || !size || this.resizing || !this.isAlive()) return;
    if (this.sentSize?.cols === size.cols && this.sentSize.rows === size.rows) return;

    const epoch = this.epoch;
    this.resizing = true;
    void this.transport
      .resize(this.directory, id, { rows: size.rows, cols: size.cols })
      .then(
        () => {
          if (!this.stale(epoch)) this.sentSize = size;
        },
        (error: unknown) => {
          if (!this.stale(epoch)) console.warn('[terminal] redimensionnement refusé :', errorMessage(error));
        },
      )
      .finally(() => {
        if (this.stale(epoch)) return;
        this.resizing = false;
        // Une taille demandée entre-temps part à son tour ; un refus, lui, n'est pas rejoué en boucle.
        if (this.wantedSize !== size) this.pushSize();
      });
  }
}
