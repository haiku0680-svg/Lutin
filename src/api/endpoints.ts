/**
 * Routes typées de l'API OpenCode v2. Une fonction par opération utilisée par Lutin ;
 * les fonctionnalités n'appellent jamais `request` directement.
 *
 * Convention : `directory` est le chemin absolu du dossier de travail (la « location »).
 */
import { encodePath, request, requestRaw, websocketUrl } from '@/api/client';
import type {
  AgentInfo,
  AttemptStatus,
  CommandAttempt,
  CommandInfo,
  ConfigEntry,
  ConfigPatch,
  Delivery,
  FileDiff,
  FormAnswer,
  FormInfo,
  FsEntry,
  InboxItem,
  InboxUserItem,
  IntegrationInfo,
  McpConfig,
  McpServer,
  MessageID,
  ModelInfo,
  OAuthAttempt,
  ModelRef,
  Page,
  PermissionReply,
  PermissionRequest,
  Project,
  PromptAttachments,
  ProviderInfo,
  PtyInfo,
  SavedPermission,
  ServerInfo,
  SessionID,
  SessionInfo,
  SessionMessage,
  SessionMessageType,
  SessionStats,
  ShellOption,
  SkillInfo,
  VcsDiffMode,
  VcsFileStatus,
  VcsInfo,
} from '@/api/types';

interface Data<T> {
  data: T;
}

const unwrap = <T>(response: Data<T>): T => response.data;

/** Le serveur renvoie des chemins Windows (`a\b\`) : on normalise en `a/b`. */
function normalizeEntry(entry: FsEntry): FsEntry {
  return { type: entry.type, path: entry.path.replace(/\\/g, '/').replace(/\/+$/, '') };
}

export interface TextFile {
  text: string;
  /** Vrai si seul le début du fichier a été lu (voir `maxBytes`). */
  truncated: boolean;
  /** Taille totale en octets ; `null` quand le fichier est tronqué (taille inconnue). */
  size: number | null;
  mime: string | null;
}

export const api = {
  server: {
    info: (signal?: AbortSignal) => request<ServerInfo>('GET', '/api/info', { signal }),
    shells: () => request<ShellOption[]>('GET', '/api/config/shell'),
  },

  config: {
    /** Sources de configuration pour un dossier, de la moins prioritaire à la plus prioritaire. */
    get: (directory?: string | null, signal?: AbortSignal) =>
      request<ConfigEntry[]>('GET', '/api/config', { directory, signal }),

    /**
     * Modifie le document de configuration global le plus prioritaire (le fichier
     * `opencode.json` de l'utilisateur). En 2.4.2, seul le shell est accepté.
     */
    update: (patch: ConfigPatch) => request<void>('PATCH', '/api/experimental/config', { body: patch }),
  },

  projects: {
    list: () => request<Project[]>('GET', '/api/project'),
  },

  worktrees: {
    create: (body: { projectID: string; from: string; name: string }) =>
      request<{ directory: string }>('POST', '/api/worktree', { body }),
  },

  models: {
    list: (directory?: string | null) =>
      request<Data<ModelInfo[]>>('GET', '/api/model', { directory }).then(unwrap),
    default: (directory?: string | null) =>
      request<Data<ModelInfo | null>>('GET', '/api/model/default', { directory }).then(unwrap),
  },

  providers: {
    list: (directory?: string | null) =>
      request<Data<ProviderInfo[]>>('GET', '/api/provider', { directory }).then(unwrap),
  },

  agents: {
    list: (directory?: string | null) =>
      request<Data<AgentInfo[]>>('GET', '/api/agent', { directory }).then(unwrap),
  },

  commands: {
    list: (directory?: string | null) =>
      request<Data<CommandInfo[]>>('GET', '/api/command', { directory }).then(unwrap),
  },

  skills: {
    list: (directory?: string | null) =>
      request<Data<SkillInfo[]>>('GET', '/api/skill', { directory }).then(unwrap),
  },

  mcp: {
    list: (directory?: string | null) =>
      request<Data<McpServer[]>>('GET', '/api/mcp', { directory }).then(unwrap),

    // Ces quatre routes agissent sur le serveur en cours d'exécution, pas sur les fichiers
    // de configuration : un redémarrage d'OpenCode revient à ce que déclare la configuration.

    /** Ajoute un serveur (ou remplace celui qui porte ce nom) et le connecte aussitôt. */
    add: (directory: string | null, name: string, config: McpConfig) =>
      request<void>('PUT', `/api/experimental/mcp/${encodeURIComponent(name)}`, { directory, body: { config } }),

    /** Arrête un serveur et le retire jusqu'au prochain redémarrage. */
    remove: (directory: string | null, name: string) =>
      request<void>('DELETE', `/api/experimental/mcp/${encodeURIComponent(name)}`, { directory }),

    /** Connecte un serveur, même désactivé dans la configuration. */
    connect: (directory: string | null, name: string) =>
      request<void>('POST', `/api/experimental/mcp/${encodeURIComponent(name)}/connect`, { directory }),

    /** Déconnecte un serveur : ses outils disparaissent jusqu'à sa reconnexion. */
    disconnect: (directory: string | null, name: string) =>
      request<void>('POST', `/api/experimental/mcp/${encodeURIComponent(name)}/disconnect`, { directory }),
  },

  integrations: {
    /** Intégrations connues (fournisseurs, serveurs MCP authentifiés) et leurs méthodes de connexion. */
    list: (directory?: string | null, signal?: AbortSignal) =>
      request<Data<IntegrationInfo[]>>('GET', '/api/integration', { directory, signal }).then(unwrap),

    get: (directory: string | null, id: string, signal?: AbortSignal) =>
      request<Data<IntegrationInfo>>('GET', `/api/integration/${encodeURIComponent(id)}`, { directory, signal }).then(
        unwrap,
      ),

    /** Enregistre une clé d'API (et les réponses au formulaire de la méthode, s'il y en a un). */
    connectKey: (directory: string | null, id: string, body: { key: string; answer?: FormAnswer | null }) =>
      request<void>('POST', `/api/integration/${encodeURIComponent(id)}/connect/key`, { directory, body }),

    /** Référence des identifiants gérés par un autre outil (profil AWS, gcloud…). */
    connectExternal: (directory: string | null, id: string, body: { methodID: string; answer?: FormAnswer | null }) =>
      request<void>('POST', `/api/integration/${encodeURIComponent(id)}/connect/external`, { directory, body }),

    oauth: {
      start: (directory: string | null, id: string, body: { methodID: string; answer?: FormAnswer | null }) =>
        request<Data<OAuthAttempt>>('POST', `/api/integration/${encodeURIComponent(id)}/connect/oauth`, {
          directory,
          body,
        }).then(unwrap),

      status: (directory: string | null, id: string, attemptID: string, signal?: AbortSignal) =>
        request<Data<AttemptStatus>>(
          'GET',
          `/api/integration/${encodeURIComponent(id)}/connect/oauth/${encodeURIComponent(attemptID)}`,
          { directory, signal },
        ).then(unwrap),

      /** Mode `code` : transmet le code affiché par le fournisseur (ou l'adresse de retour). */
      complete: (directory: string | null, id: string, attemptID: string, code: string) =>
        request<void>(
          'POST',
          `/api/integration/${encodeURIComponent(id)}/connect/oauth/${encodeURIComponent(attemptID)}/complete`,
          { directory, body: { code } },
        ),

      cancel: (directory: string | null, id: string, attemptID: string) =>
        request<void>(
          'DELETE',
          `/api/integration/${encodeURIComponent(id)}/connect/oauth/${encodeURIComponent(attemptID)}`,
          { directory },
        ),
    },

    command: {
      start: (directory: string | null, id: string, methodID: string) =>
        request<Data<CommandAttempt>>('POST', `/api/integration/${encodeURIComponent(id)}/connect/command`, {
          directory,
          body: { methodID },
        }).then(unwrap),

      status: (directory: string | null, id: string, attemptID: string, signal?: AbortSignal) =>
        request<Data<AttemptStatus>>(
          'GET',
          `/api/integration/${encodeURIComponent(id)}/connect/command/${encodeURIComponent(attemptID)}`,
          { directory, signal },
        ).then(unwrap),

      cancel: (directory: string | null, id: string, attemptID: string) =>
        request<void>(
          'DELETE',
          `/api/integration/${encodeURIComponent(id)}/connect/command/${encodeURIComponent(attemptID)}`,
          { directory },
        ),
    },
  },

  credentials: {
    // `GET /api/credential` renvoie les secrets en clair : Lutin ne l'appelle pas. Les
    // connexions se lisent sur les intégrations, sans leur valeur.

    /** Oublie un identifiant enregistré (clé, jeton OAuth…). */
    remove: (id: string) => request<void>('DELETE', `/api/credential/${encodeURIComponent(id)}`),
  },

  sessions: {
    /**
     * Sessions racines (hors sous-agents), triées par dernière activité décroissante.
     *
     * Pagination : repasser `cursor.next` de la page précédente. Le curseur porte déjà
     * l'ordre et les filtres (le serveur refuse `order` avec un curseur). `cursor.next`
     * peut être présent sur la dernière page : la fin se reconnaît à une page plus
     * courte que `limit`.
     */
    list: (params: { limit?: number; cursor?: string; search?: string; directory?: string; archived?: boolean } = {}) =>
      request<Page<SessionInfo>>('GET', '/api/session', {
        query: params.cursor
          ? { limit: params.limit ?? 100, cursor: params.cursor }
          : {
              limit: params.limit ?? 100,
              order: 'desc',
              parentID: 'null',
              search: params.search,
              directory: params.directory,
              archived: params.archived === undefined ? undefined : String(params.archived),
            },
      }),

    /** Sous-sessions (sous-agents, forks) d'une session. */
    children: (parentID: SessionID) =>
      request<Page<SessionInfo>>('GET', '/api/session', { query: { parentID, order: 'asc', limit: 100 } }),

    /** Identifiants des sessions dont l'agent tourne en ce moment. */
    active: (signal?: AbortSignal) => request<Data<Record<SessionID, unknown>>>('GET', '/api/session/active', { signal }).then((r) => Object.keys(r.data)),

    export: (id: SessionID) =>
      request<Data<{ info: SessionInfo; messages: SessionMessage[] }>>('GET', `/api/experimental/session/${id}/export`).then(unwrap),

    get: (id: SessionID) => request<Data<SessionInfo>>('GET', `/api/session/${id}`).then(unwrap),

    create: (body: { directory: string; title?: string; agent?: string; model?: ModelRef }) =>
      request<Data<SessionInfo>>('POST', '/api/session', {
        body: {
          location: { directory: body.directory },
          title: body.title ?? null,
          agent: body.agent ?? null,
          model: body.model ?? null,
        },
      }).then(unwrap),

    update: (id: SessionID, patch: { title?: string; archived?: boolean }) =>
      request<void>('PATCH', `/api/session/${id}`, { body: patch }),

    remove: (id: SessionID) => request<void>('DELETE', `/api/session/${id}`),

    fork: (id: SessionID, before?: MessageID) =>
      request<Data<SessionInfo>>('POST', `/api/session/${id}/fork`, { body: { before: before ?? null } }).then(unwrap),

    /**
     * Envoie un message. La réponse arrive dès que le message est en file : la suite se
     * suit par les événements `session.*`. `delivery` n'a de sens que si l'agent tourne :
     * `steer` l'injecte avant le prochain appel au modèle, `queue` attend la fin du tour.
     * Les fichiers joints sont lus par le serveur à partir de leur `uri` (`file:///…`).
     */
    prompt: (id: SessionID, body: { text: string; delivery?: Delivery; id?: MessageID } & PromptAttachments, signal?: AbortSignal) =>
      request<Data<InboxUserItem>>('POST', `/api/session/${id}/prompt`, {
        body: {
          id: body.id,
          text: body.text,
          delivery: body.delivery ?? null,
          files: body.files?.length ? body.files : undefined,
          agents: body.agents?.length ? body.agents : undefined,
          skills: body.skills?.length ? body.skills : undefined,
        },
        signal,
      }).then(unwrap),

    generate: (id: SessionID, prompt: string, signal?: AbortSignal) =>
      request<Data<{ text: string; cost: number }>>('POST', `/api/session/${id}/generate`, { body: { prompt }, signal }).then(unwrap),

    /** Lance une commande nommée (`/init`, `/review`…). */
    command: (id: SessionID, body: { name: string; text: string; delivery?: Delivery }) =>
      request<void>('POST', `/api/session/${id}/command`, {
        body: { name: body.name, text: body.text, delivery: body.delivery ?? null },
      }),

    /** Exécute une commande shell dans le dossier de la session (préfixe `!`). */
    shell: (id: SessionID, command: string) => request<void>('POST', `/api/session/${id}/shell`, { body: { command } }),

    compact: (id: SessionID) => request<unknown>('POST', `/api/session/${id}/compact`, { body: {} }),

    /** Arrête l'agent. Renvoie `false` si rien ne tournait. */
    interrupt: (id: SessionID, signal?: AbortSignal) =>
      request<{ interrupted: boolean }>('POST', `/api/session/${id}/interrupt`, { signal }).then((r) => r.interrupted),

    switchModel: (id: SessionID, model: ModelRef, signal?: AbortSignal) =>
      request<void>('POST', `/api/session/${id}/model`, { body: { model }, signal }),

    switchAgent: (id: SessionID, agent: string) => request<void>('POST', `/api/session/${id}/agent`, { body: { agent } }),

    /**
     * Page de messages, les plus récents d'abord par défaut (`order: 'desc'`).
     *
     * Pagination : repasser `cursor.next` pour obtenir les messages suivants dans le même
     * ordre (donc plus anciens en `desc`). Le curseur porte l'ordre : le serveur refuse
     * `order` avec un curseur. La fin se reconnaît à une page plus courte que `limit`.
     */
    messages: (
      id: SessionID,
      params: { limit?: number; order?: 'asc' | 'desc'; cursor?: string; type?: SessionMessageType } = {},
      signal?: AbortSignal,
    ) =>
      request<Page<SessionMessage>>('GET', `/api/session/${id}/message`, {
        signal,
        query: {
          limit: params.limit ?? 60,
          order: params.cursor ? undefined : (params.order ?? 'desc'),
          cursor: params.cursor,
          type: params.type,
        },
      }),

    message: (id: SessionID, messageID: MessageID) =>
      request<Data<SessionMessage>>('GET', `/api/session/${id}/message/${messageID}`).then(unwrap),

    /** Messages envoyés mais pas encore remis à l'agent. */
    inbox: (id: SessionID, signal?: AbortSignal) => request<Data<InboxItem[]>>('GET', `/api/session/${id}/inbox`, { signal }).then(unwrap),

    cancelInbox: (id: SessionID, inboxID: MessageID, signal?: AbortSignal) =>
      request<void>('DELETE', `/api/session/${id}/inbox/${inboxID}`, { signal }),

    /**
     * Diff des fichiers modifiés par un tour. Sans bornes : le dernier tour.
     * `from`/`to` sont des identifiants de messages utilisateur.
     */
    diff: (id: SessionID, params: { from?: MessageID; to?: MessageID; context?: number } = {}, signal?: AbortSignal) =>
      request<Data<FileDiff[]>>('GET', `/api/session/${id}/diff`, { query: { ...params }, signal }).then(unwrap),

    permissions: (id: SessionID) =>
      request<Data<PermissionRequest[]>>('GET', `/api/session/${id}/permission`).then(unwrap),

    replyPermission: (id: SessionID, requestID: string, decision: PermissionReply, message?: string) =>
      request<void>('POST', `/api/session/${id}/permission/${requestID}/reply`, {
        body: { decision, message: message ?? null },
      }),

    /** Questions de l'agent en attente de réponse. */
    forms: (id: SessionID) => request<Data<FormInfo[]>>('GET', `/api/session/${id}/form`).then(unwrap),

    replyForm: (id: SessionID, formID: string, answer: FormAnswer) =>
      request<void>('POST', `/api/session/${id}/form/${formID}/reply`, { body: { answer } }),

    /** Refuse de répondre ; `message` est transmis à l'agent. */
    cancelForm: (id: SessionID, formID: string, message?: string) =>
      request<void>('DELETE', `/api/session/${id}/form/${formID}`, { query: { message } }),

    /** Prépare l'annulation de tout ce qui suit `messageID` (fichiers compris si `files`). */
    stageRevert: (id: SessionID, messageID: MessageID, files = true) =>
      request<unknown>('POST', `/api/session/${id}/revert/stage`, { body: { messageID, files } }),
    commitRevert: (id: SessionID) => request<void>('POST', `/api/session/${id}/revert/commit`),
    clearRevert: (id: SessionID) => request<void>('DELETE', `/api/session/${id}/revert`),
  },

  permissions: {
    /** Demandes en attente, toutes sessions confondues, pour un dossier. */
    pending: (directory?: string | null) =>
      request<Data<PermissionRequest[]>>('GET', '/api/permission/request', { directory }).then(unwrap),

    /** Autorisations « Toujours autoriser » du projet du dossier (ou du dossier par défaut). */
    saved: (directory?: string | null, signal?: AbortSignal) =>
      request<Data<SavedPermission[]>>('GET', '/api/permission/saved', { directory, signal }).then(unwrap),

    /** Échoue (409) si le projet a déjà une autorisation identique. */
    updateSaved: (id: string, patch: { action?: string; resource?: string }) =>
      request<Data<SavedPermission>>('PATCH', `/api/permission/saved/${encodeURIComponent(id)}`, { body: patch }).then(
        unwrap,
      ),

    removeSaved: (id: string) => request<void>('DELETE', `/api/permission/saved/${encodeURIComponent(id)}`),
  },

  fs: {
    /** Enfants directs de `path` (relatif à `directory`, vide = racine). */
    list: (directory: string, path = '', signal?: AbortSignal) =>
      request<Data<FsEntry[]>>('GET', '/api/fs/list', { directory, query: { path }, signal }).then((r) =>
        r.data.map(normalizeEntry),
      ),

    /** Recherche floue récursive, classée par pertinence. */
    find: (directory: string, query: string, options: { type?: 'file' | 'directory'; limit?: number } = {}, signal?: AbortSignal) =>
      request<Data<FsEntry[]>>('GET', '/api/fs/find', {
        directory,
        query: { query, type: options.type, limit: options.limit ?? 40 },
        signal,
      }).then((r) => r.data.map(normalizeEntry)),

    /** Réponse brute d'un fichier (pour les images ou les téléchargements). */
    raw: (directory: string, path: string, signal?: AbortSignal) =>
      requestRaw('GET', `/api/fs/read/${encodePath(path)}`, { directory, signal }),

    /**
     * Lit un fichier texte. Au-delà de `maxBytes`, seul le début est demandé (en-tête
     * Range) pour ne pas charger un fichier énorme dans l'interface.
     */
    readText: async (directory: string, path: string, options: { maxBytes?: number; signal?: AbortSignal } = {}): Promise<TextFile> => {
      const maxBytes = options.maxBytes ?? 512 * 1024;
      const response = await requestRaw('GET', `/api/fs/read/${encodePath(path)}`, {
        directory,
        signal: options.signal,
        // Le serveur n'expose pas `Content-Range` en CORS : on demande un octet de plus que
        // la limite, et s'il arrive c'est que le fichier est plus long.
        headers: { Range: `bytes=0-${maxBytes}` },
      });
      const buffer = await response.arrayBuffer();
      const truncated = buffer.byteLength > maxBytes;
      return {
        text: new TextDecoder('utf-8').decode(truncated ? buffer.slice(0, maxBytes) : buffer),
        truncated,
        size: truncated ? null : buffer.byteLength,
        mime: response.headers.get('Content-Type'),
      };
    },
  },

  vcs: {
    info: (directory: string, signal?: AbortSignal) =>
      request<Data<VcsInfo>>('GET', '/api/vcs', { directory, signal }).then(unwrap),

    /** Fichiers modifiés non validés. Liste vide hors dépôt. */
    status: (directory: string, signal?: AbortSignal) =>
      request<Data<VcsFileStatus[]>>('GET', '/api/vcs/status', { directory, signal }).then(unwrap),

    /**
     * `working` : HEAD → copie de travail ; `branch` : base de la branche → copie de
     * travail ; `committed` : base de la branche → HEAD.
     */
    diff: (directory: string, mode: VcsDiffMode, signal?: AbortSignal) =>
      request<Data<FileDiff[]>>('GET', '/api/vcs/diff', { directory, query: { mode, untracked: 'files' }, signal }).then(unwrap),
  },

  pty: {
    list: (directory: string) => request<Data<PtyInfo[]>>('GET', '/api/pty', { directory }).then(unwrap),

    create: (directory: string, body: { title?: string; command?: string; args?: string[]; cwd?: string } = {}) =>
      request<Data<PtyInfo>>('POST', '/api/pty', { directory, body }).then(unwrap),

    // Un terminal appartient à la « location » où il a été créé : toutes les routes
    // reprennent donc le même `directory`, sinon le serveur répond 404.
    resize: (directory: string, id: string, size: { rows: number; cols: number }) =>
      request<Data<PtyInfo>>('PUT', `/api/pty/${id}`, { directory, body: { size } }).then(unwrap),

    rename: (directory: string, id: string, title: string) =>
      request<Data<PtyInfo>>('PUT', `/api/pty/${id}`, { directory, body: { title } }).then(unwrap),

    remove: (directory: string, id: string) => request<void>('DELETE', `/api/pty/${id}`, { directory }),

    /**
     * URL WebSocket d'un terminal. Un ticket à usage unique (60 s) remplace
     * l'authentification Basic, que le navigateur ne sait pas envoyer sur un WebSocket.
     *
     * Protocole : les trames texte reçues sont la sortie brute du terminal ; les trames
     * binaires commençant par l'octet 0x00 sont des messages de contrôle JSON
     * (`{"cursor": n}`) à ignorer à l'affichage. On écrit dans le terminal en envoyant
     * des trames texte. `cursor: -1` ne rejoue pas l'historique.
     */
    connectUrl: async (directory: string, id: string, options: { cursor?: number } = {}): Promise<string> => {
      const response = await request<Data<{ ticket: string; expires_in: number }>>('POST', `/api/pty/${id}/connect-token`, {
        directory,
        // Sans cet en-tête le serveur refuse d'émettre un ticket (protection CSRF).
        headers: { 'x-opencode-ticket': '1' },
      });
      return websocketUrl(`/api/pty/${id}/connect`, {
        'location[directory]': directory,
        ticket: response.data.ticket,
        cursor: options.cursor,
      });
    },
  },

  stats: {
    /** Statistiques d'usage agrégées sur une période (`from`/`to` en millisecondes). */
    get: (params: { from?: number; to?: number; project?: string } = {}, signal?: AbortSignal) =>
      request<Data<SessionStats>>('GET', '/api/experimental/session/stats', {
        query: {
          from: params.from,
          to: params.to,
          project: params.project,
          tools: 'detail',
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        },
        signal,
      }).then(unwrap),
  },
};

export type Api = typeof api;
