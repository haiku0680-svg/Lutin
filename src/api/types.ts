/**
 * Types de l'API HTTP du serveur OpenCode v2 (`opencode-cli serve`), limités à ce que Lutin
 * utilise. Ils sont transcrits de la spécification OpenAPI 2.4.2 conservée dans
 * `docs/api/openapi-2.4.2.json` ; `node scripts/describe-api.cjs` permet de l'interroger.
 *
 * Toutes les dates sont des millisecondes depuis l'époque Unix. Les coûts sont en dollars.
 */

export type SessionID = string;
export type MessageID = string;
export type ProjectID = string;

/* ── Briques communes ─────────────────────────────────────────────────────────────────── */

export interface ModelRef {
  id: string;
  providerID: string;
  variant?: string;
}

export interface TokenUsage {
  input: number;
  output: number;
  reasoning: number;
  cache: { read: number; write: number };
}

export interface LocationRef {
  /** Chemin absolu du dossier de travail. */
  directory: string;
  workspaceID?: string;
}

export interface StructuredError {
  type: string;
  message: string;
  status?: number;
  retryAfterMs?: number;
}

export type Outcome = 'succeeded' | 'failed' | 'interrupted';
export type Delivery = 'steer' | 'queue';

/* ── Serveur, projets, modèles, agents ────────────────────────────────────────────────── */

export interface ServerInfo {
  version: string;
  pid: number;
  hostname?: string | null;
  urls: string[];
  paths: { tmp: string };
  capabilities?: { persistentPty?: boolean | null } | null;
}

export interface Project {
  id: ProjectID;
  /** Chemin absolu canonique du projet. */
  canonical: string;
  vcs?: string;
  name?: string;
  icon?: { url?: string; override?: string; color?: string };
  time: { created: number; updated: number; active: number; archived?: number };
  sandboxes: string[];
}

export interface ModelCost {
  tier?: { type: 'context'; size: number };
  /** Dollars par million de jetons. */
  input: number;
  output: number;
  cache: { read: number; write: number };
}

export interface ModelInfo {
  /** Identifiant à utiliser dans un {@link ModelRef} (peut différer de `modelID`, ex. variante « fast »). */
  id: string;
  modelID: string;
  providerID: string;
  name: string;
  family?: string;
  type?: string;
  variants: { id: string }[];
  capabilities: { tools: boolean; input: string[]; output: string[]; temperature?: boolean };
  time: { released: number };
  cost: ModelCost[];
  status: 'alpha' | 'beta' | 'deprecated' | 'active';
  enabled: boolean;
  limit: { context: number; input?: number; output: number };
}

export interface ProviderInfo {
  id: string;
  name: string;
  activation: 'auto' | 'enabled' | 'disabled';
  package: string;
  integrationID?: string;
}

export interface AgentInfo {
  id: string;
  name: string;
  description?: string;
  mode: 'subagent' | 'primary' | 'all';
  hidden: boolean;
  color?: string;
  model?: ModelRef;
}

export interface CommandInfo {
  name: string;
  description?: string;
}

export interface SkillInfo {
  id: string;
  name: string;
  description?: string;
  path: string;
}

export type McpStatus =
  | { status: 'connected' }
  | { status: 'pending' }
  | { status: 'disabled' }
  | { status: 'failed'; error: string }
  | { status: 'needs_auth'; error: string };

export interface McpServer {
  name: string;
  status: McpStatus;
  title?: string;
  /** Intégration qui porte l'authentification du serveur (OAuth), quand il en a une. */
  integrationID?: string;
}

/** Délais d'un serveur MCP, en millisecondes. */
export interface McpTimeouts {
  startup?: number;
  catalog?: number;
  execution?: number;
}

/** Serveur MCP lancé sur la machine : un programme qui dialogue sur son entrée/sortie standard. */
export interface McpLocalConfig {
  type: 'local';
  /** Le programme puis ses arguments, un élément par argument. */
  command: string[];
  cwd?: string;
  environment?: Record<string, string>;
  disabled?: boolean;
  timeout?: McpTimeouts;
}

/** Serveur MCP joint par HTTP. */
export interface McpRemoteConfig {
  type: 'remote';
  url: string;
  headers?: Record<string, string>;
  /** `false` désactive la découverte OAuth automatique. */
  oauth?: false | { client_id?: string; client_secret?: string; scope?: string };
  disabled?: boolean;
  timeout?: McpTimeouts;
}

export type McpConfig = McpLocalConfig | McpRemoteConfig;

export interface ShellOption {
  path: string;
  name: string;
  acceptable: boolean;
}

/* ── Configuration ────────────────────────────────────────────────────────────────────── */

export type PermissionEffect = 'allow' | 'deny' | 'ask';

/** Règle d'autorisation de la configuration : la dernière qui correspond l'emporte. */
export interface PermissionRule {
  action: string;
  resource: string;
  effect: PermissionEffect;
}

/**
 * Contenu d'un document de configuration, limité aux champs que Lutin affiche. Le serveur
 * en renvoie bien d'autres : ils sont ignorés.
 */
export interface ConfigInfo {
  shell?: string;
  model?: string | { providerID: string; model: string; variant?: string };
  default_agent?: string;
  permissions?: PermissionRule[];
  mcp?: { servers?: Record<string, McpConfig> };
}

/** Source de configuration, de la moins prioritaire à la plus prioritaire. */
export type ConfigEntry =
  | { type: 'document'; path?: string; info: ConfigInfo }
  | { type: 'directory'; path: string };

/** Champs que `PATCH /api/experimental/config` accepte (OpenCode 2.4.2 : le shell seulement). */
export interface ConfigPatch {
  /** `null` retire le réglage : OpenCode choisit alors lui-même. */
  shell: string | null;
}

/** Autorisation enregistrée par un « Toujours autoriser », propre à un projet. */
export interface SavedPermission {
  id: string;
  projectID: ProjectID;
  action: string;
  resource: string;
  time: { created: number; updated: number };
}

/* ── Intégrations : connexion des fournisseurs et des serveurs MCP ────────────────────── */

export type IntegrationMethod =
  | { type: 'oauth'; id: string; label: string; form?: FormField[] }
  | { type: 'command'; id: string; label: string; command: string[] }
  | { type: 'key'; label?: string; form?: FormField[] }
  | { type: 'external'; id: string; label: string; form?: FormField[] }
  | { type: 'env'; names: string[] };

export interface ConnectionStatus {
  status: 'needs_auth';
  message: string;
  url?: string;
}

export type IntegrationConnection =
  | { type: 'credential'; id: string; label: string; method: 'key' | 'oauth' | 'external'; status?: ConnectionStatus }
  | { type: 'env'; name: string; status?: ConnectionStatus };

export interface IntegrationInfo {
  id: string;
  name: string;
  methods: IntegrationMethod[];
  connections: IntegrationConnection[];
}

/** Valeur numérique de la spécification : un nombre, ou l'infini écrit en toutes lettres. */
export type ApiNumber = number | 'Infinity' | '-Infinity' | 'NaN';

export interface AttemptTime {
  created: ApiNumber;
  expires: ApiNumber;
}

/** Tentative OAuth : l'adresse à ouvrir, et comment le résultat revient. */
export interface OAuthAttempt {
  attemptID: string;
  url: string;
  instructions: string;
  /** `auto` : le serveur reçoit le retour lui-même ; `code` : il faut lui coller un code. */
  mode: 'auto' | 'code';
  /** Mode `auto` : on peut aussi coller l'adresse de retour si elle n'aboutit pas. */
  paste?: true;
  time: AttemptTime;
}

export type AttemptStatus =
  | { status: 'pending'; message?: string; time: AttemptTime }
  | { status: 'complete'; time: AttemptTime }
  | { status: 'failed'; message: string; time: AttemptTime }
  | { status: 'expired'; time: AttemptTime };

export interface CommandAttempt {
  attemptID: string;
  time: AttemptTime;
}

/* ── Sessions ─────────────────────────────────────────────────────────────────────────── */

export interface SessionInfo {
  id: SessionID;
  parentID?: SessionID;
  projectID: ProjectID;
  agent?: string;
  model?: ModelRef;
  cost: number;
  tokens: TokenUsage;
  outcome?: Outcome;
  time: {
    created: number;
    updated: number;
    busy?: number;
    idle?: number;
    viewed?: number;
    archived?: number;
  };
  title?: string;
  subpath?: string;
  location: LocationRef;
  revert?: { messageID: MessageID; files?: FileDiff[] };
}

export interface Page<T> {
  data: T[];
  cursor: { previous?: string | null; next?: string | null };
}

/* ── Messages d'une session ───────────────────────────────────────────────────────────── */

export type ToolContent =
  | { type: 'text'; text: string }
  | { type: 'file'; uri: string; mime: string; name?: string | null };

export type ToolInput = Record<string, unknown>;

export type ToolState =
  /** Le modèle est encore en train d'écrire les arguments (JSON partiel en texte). */
  | { status: 'streaming'; input: string }
  | { status: 'running'; input: ToolInput; metadata: Record<string, unknown> }
  | { status: 'completed'; input: ToolInput; content: ToolContent[]; metadata?: Record<string, unknown> }
  | {
      status: 'error';
      input: ToolInput;
      error: StructuredError;
      content?: ToolContent[];
      metadata?: Record<string, unknown>;
    };

export interface TextPart {
  type: 'text';
  text: string;
}

export interface ReasoningPart {
  type: 'reasoning';
  text: string;
  time?: { created: number; completed?: number };
}

export interface ToolPart {
  type: 'tool';
  /** Identifiant de l'appel d'outil, unique dans le message. */
  id: string;
  name: string;
  executed?: boolean;
  state: ToolState;
  time: { created: number; ran?: number; completed?: number };
}

export type AssistantPart = TextPart | ReasoningPart | ToolPart;

export type FinishReason = 'stop' | 'length' | 'tool-calls' | 'content-filter' | 'error' | 'unknown';

interface MessageBase {
  id: MessageID;
  metadata?: Record<string, unknown>;
}

/** Position d'une mention (`@fichier`, `@agent`) dans le texte du message. */
export interface PromptMention {
  start: number;
  end: number;
  text: string;
}

export type FileSource = { type: 'inline' } | { type: 'uri'; uri: string };

/** Pièce jointe telle que le serveur la restitue : il a lu le fichier et l'a intégré. */
export interface FileAttachment {
  /** Contenu encodé en base64 (peut être volumineux : ne pas l'afficher tel quel). */
  data?: string;
  mime?: string;
  name?: string;
  description?: string;
  source?: FileSource;
  mention?: PromptMention;
}

/** Pièce jointe à l'envoi : le serveur lit lui-même le fichier désigné par `uri`. */
export interface PromptFile {
  /** `file:///C:/chemin/absolu` pour un fichier local, ou une URL `data:` pour un contenu collé. */
  uri: string;
  source?: FileSource;
  /** Nom affiché, en général le chemin relatif au projet. */
  name?: string;
  description?: string;
  mention?: PromptMention;
}

/** Ce qui peut accompagner le texte d'un message envoyé. */
export interface PromptAttachments {
  files?: PromptFile[];
  agents?: { name: string; mention?: PromptMention }[];
  skills?: { id: string; mention?: PromptMention }[];
}

export interface UserMessage extends MessageBase {
  type: 'user';
  time: { created: number };
  text: string;
  files?: FileAttachment[];
  agents?: { name: string }[];
  skills?: { id: string; name?: string }[];
}

/** Un message « assistant » correspond à UNE étape du modèle (un appel), pas à tout un tour. */
export interface AssistantMessage extends MessageBase {
  type: 'assistant';
  time: { created: number; firstToken?: number; streamed?: number; completed?: number };
  agent: string;
  model: ModelRef;
  content: AssistantPart[];
  finish?: FinishReason;
  cost?: number;
  tokens?: TokenUsage;
  error?: StructuredError;
  retry?: { attempt: number; at: number; error: StructuredError };
  snapshot?: { start?: string; end?: string; files?: string[] };
}

export interface ShellOutput {
  output: string;
  cursor: number;
  size: number;
  truncated: boolean;
}

/** Commande lancée par l'utilisateur dans la session (préfixe `!` du compositeur). */
export interface ShellMessage extends MessageBase {
  type: 'shell';
  time: { created: number; completed?: number };
  shellID: string;
  command: string;
  status: 'running' | 'exited' | 'timeout' | 'killed';
  exit?: number | string;
  output?: ShellOutput;
}

/** Texte injecté par le système dans la conversation (rappel, résultat de commande…). */
export interface SyntheticMessage extends MessageBase {
  type: 'synthetic';
  time: { created: number };
  text: string;
  description?: string;
}

export interface SystemMessage extends MessageBase {
  type: 'system';
  time: { created: number };
  text: string;
  description?: string;
}

export interface SkillMessage extends MessageBase {
  type: 'skill';
  time: { created: number };
  skill: string;
  name: string;
  text: string;
}

/** Marque la fin d'un tour : l'agent est redevenu inactif. */
export interface IdleMessage extends MessageBase {
  type: 'idle';
  time: { created: number };
  outcome: Outcome;
  error?: StructuredError;
}

export interface CompactionMessage extends MessageBase {
  type: 'compaction';
  time: { created: number };
  status: 'running' | 'completed' | 'failed';
  reason: 'auto' | 'manual';
  summary?: string;
  error?: StructuredError;
  model?: ModelRef;
  cost?: number;
  tokens?: TokenUsage;
}

export interface AgentSwitchedMessage extends MessageBase {
  type: 'agent-switched';
  time: { created: number };
  agent: string;
  previous?: string;
}

export interface ModelSwitchedMessage extends MessageBase {
  type: 'model-switched';
  time: { created: number };
  model: ModelRef;
  previous?: ModelRef;
}

export interface LocationSwitchedMessage extends MessageBase {
  type: 'location-switched';
  time: { created: number };
  location: LocationRef;
  previous?: { location: LocationRef } | null;
}

export type SessionMessage =
  | UserMessage
  | AssistantMessage
  | ShellMessage
  | SyntheticMessage
  | SystemMessage
  | SkillMessage
  | IdleMessage
  | CompactionMessage
  | AgentSwitchedMessage
  | ModelSwitchedMessage
  | LocationSwitchedMessage;

export type SessionMessageType = SessionMessage['type'];

/* ── Boîte d'entrée : ce qui est envoyé mais pas encore remis à l'agent ───────────────── */

export interface InboxUserItem {
  id: MessageID;
  sessionID: SessionID;
  time: { created: number };
  type: 'user';
  payload: { text: string; files?: FileAttachment[] };
  delivery: Delivery;
}

export interface InboxOtherItem {
  id: MessageID;
  sessionID: SessionID;
  time: { created: number };
  type: 'synthetic' | 'compaction' | 'move';
  payload?: unknown;
  delivery: Delivery;
}

export type InboxItem = InboxUserItem | InboxOtherItem;

/* ── Permissions ──────────────────────────────────────────────────────────────────────── */

export interface PermissionRequest {
  id: string;
  sessionID: SessionID;
  /** Nature de l'action demandée (ex. « shell », « edit »). */
  action: string;
  /** Ressources visées (commande, chemin de fichier…). */
  resources: string[];
  /** Motifs qui seraient enregistrés si l'utilisateur répond « toujours ». */
  save?: string[];
  metadata?: Record<string, unknown>;
  source?: { type: 'tool'; messageID: string; id: string };
  message?: string;
}

export type PermissionReply = 'once' | 'always' | 'reject';

/* ── Formulaires : questions que l'agent pose à l'utilisateur (outil `question`) ──────── */

export interface FormOption {
  value: string;
  label: string;
  description?: string;
}

/** Condition d'affichage d'un champ en fonction de la réponse à un autre champ. */
export interface FormWhen {
  key: string;
  op: 'eq' | 'neq';
  value: string | number | boolean;
}

interface FormFieldBase {
  key: string;
  title?: string;
  description?: string;
  required?: boolean;
  hidden?: boolean;
  when?: FormWhen[];
}

export interface FormStringField extends FormFieldBase {
  type: 'string';
  format?: 'email' | 'uri' | 'date' | 'date-time';
  minLength?: number;
  maxLength?: number;
  pattern?: string;
  placeholder?: string;
  default?: string;
  /** Présentes : choix unique parmi ces options (plus une saisie libre si `custom`). */
  options?: FormOption[];
  custom?: boolean;
}

export interface FormNumberField extends FormFieldBase {
  type: 'number' | 'integer';
  minimum?: number;
  maximum?: number;
  default?: number;
}

export interface FormBooleanField extends FormFieldBase {
  type: 'boolean';
  default?: boolean;
}

export interface FormMultiselectField extends FormFieldBase {
  type: 'multiselect';
  options: FormOption[];
  minItems?: number;
  maxItems?: number;
  custom?: boolean;
  default?: string[];
}

/** Étape à faire hors de l'app (ouvrir une URL), sans valeur à saisir. */
export interface FormExternalField {
  key: string;
  type: 'external';
  url: string;
  title?: string;
  description?: string;
}

export type FormField =
  | FormStringField
  | FormNumberField
  | FormBooleanField
  | FormMultiselectField
  | FormExternalField;

export interface FormInfo {
  id: string;
  sessionID: SessionID;
  title: string;
  metadata?: Record<string, unknown>;
  fields: FormField[];
}

export type FormValue = string | number | boolean | string[];
export type FormAnswer = Record<string, FormValue>;

/* ── Fichiers, diff, VCS ──────────────────────────────────────────────────────────────── */

export interface FsEntry {
  /** Chemin relatif à la « location », normalisé par le client : séparateurs `/`, sans `/` final. */
  path: string;
  type: 'file' | 'directory';
}

export interface FileDiff {
  file: string;
  /** Patch unifié (format `git diff`). */
  patch: string;
  additions: number;
  deletions: number;
  status: 'added' | 'deleted' | 'modified';
  /** Vrai si le patch a été tronqué par le serveur. */
  more?: true;
}

export interface VcsFileStatus {
  file: string;
  additions: number;
  deletions: number;
  status: 'added' | 'deleted' | 'modified';
}

export interface VcsInfo {
  provider?: string;
  branch: { current?: string; default?: string };
}

export type VcsDiffMode = 'working' | 'branch' | 'committed';

/* ── Terminal ─────────────────────────────────────────────────────────────────────────── */

export interface PtyInfo {
  id: string;
  title: string;
  command: string;
  args: string[];
  cwd: string;
  status: 'running' | 'exited';
  pid: number;
  exitCode?: number;
}

/* ── Statistiques ─────────────────────────────────────────────────────────────────────── */

export interface ToolTotals {
  calls: number;
  succeeded: number;
  failed: number;
  unfinished: number;
}

export interface ToolUsage extends ToolTotals {
  name: string;
  durationP50?: number;
}

export type StatsTools =
  | { mode: 'none' }
  | { mode: 'summary'; totals: ToolTotals }
  | { mode: 'detail'; totals: ToolTotals; usage: ToolUsage[] };

export interface ModelUsage {
  model: ModelRef;
  steps: number;
  tokens: TokenUsage;
  cost: number;
}

export interface SessionStats {
  range: { from: number; to: number };
  sessions: number;
  subagents: number;
  prompts: number;
  steps: number;
  tokens: TokenUsage;
  cost: number;
  tools: StatsTools;
  activeDays: number;
  streak: number;
  /** Une entrée par jour actif (`date` au format AAAA-MM-JJ). */
  activity: { date: string; steps: number }[];
  models: ModelUsage[];
}

/* ── Événements (flux SSE `/api/event`) ───────────────────────────────────────────────── */

interface EventBase<T extends string, D> {
  id: string;
  type: T;
  created?: number;
  location?: LocationRef;
  data: D;
}

interface InSession {
  sessionID: SessionID;
}

interface InStep extends InSession {
  assistantMessageID: MessageID;
}

export type ServerEvent =
  | EventBase<'server.connected', unknown>
  | EventBase<
      'session.created',
      InSession & { projectID: ProjectID; location: LocationRef; parentID?: SessionID; title?: string }
    >
  | EventBase<'session.renamed', InSession & { title: string }>
  | EventBase<'session.deleted', InSession>
  | EventBase<'session.archived', InSession>
  | EventBase<'session.unarchived', InSession>
  | EventBase<'session.moved', InSession & { location: LocationRef; projectID: ProjectID }>
  | EventBase<'session.forked', InSession & { parentID: SessionID }>
  | EventBase<'session.agent.selected', InSession & { agent: string; previous?: string }>
  | EventBase<'session.model.selected', InSession & { model: ModelRef; previous?: ModelRef }>
  | EventBase<'session.usage.updated', InSession & { cost: number; tokens: TokenUsage }>
  | EventBase<
      'session.inbox.enqueued',
      InSession & {
        inboxID: MessageID;
        item: { type: 'user' | 'synthetic' | 'compaction' | 'move'; payload?: { text?: string }; delivery: Delivery };
      }
    >
  | EventBase<'session.inbox.delivered', InSession & { inboxID: MessageID }>
  | EventBase<'session.inbox.cancelled', InSession & { inboxID: MessageID }>
  | EventBase<'session.execution.started', InSession>
  | EventBase<'session.execution.succeeded', InSession>
  | EventBase<'session.execution.failed', InSession & { error: StructuredError }>
  | EventBase<
      'session.execution.interrupted',
      InSession & { reason: 'user' | 'shutdown' | 'superseded' | 'inactivity' }
    >
  | EventBase<'session.step.started', InStep & { agent: string; model: ModelRef; started: number }>
  | EventBase<'session.step.first-token', InStep>
  | EventBase<
      'session.step.ended',
      InStep & { finish: FinishReason; cost: number; tokens: TokenUsage; files?: string[] }
    >
  | EventBase<
      'session.step.failed',
      InStep & { error: StructuredError; cost?: number; tokens?: TokenUsage }
    >
  | EventBase<'session.retry.scheduled', InStep & { attempt: number; at: number; error: StructuredError }>
  | EventBase<'session.text.started', InStep & { ordinal: number }>
  | EventBase<'session.text.delta', InStep & { ordinal: number; delta: string }>
  | EventBase<'session.text.ended', InStep & { ordinal: number; text: string }>
  | EventBase<'session.reasoning.started', InStep & { ordinal: number }>
  | EventBase<'session.reasoning.delta', InStep & { ordinal: number; delta: string }>
  | EventBase<'session.reasoning.ended', InStep & { ordinal: number; text: string }>
  | EventBase<'session.tool.input.started', InStep & { id: string; name: string }>
  | EventBase<'session.tool.input.delta', InStep & { id: string; delta: string }>
  | EventBase<'session.tool.input.ended', InStep & { id: string; text: string }>
  | EventBase<'session.tool.called', InStep & { id: string; input: ToolInput; executed: boolean }>
  | EventBase<'session.tool.progress', InStep & { id: string; metadata: Record<string, unknown> }>
  | EventBase<
      'session.tool.success',
      InStep & { id: string; content: ToolContent[]; metadata?: Record<string, unknown>; executed: boolean }
    >
  | EventBase<
      'session.tool.failed',
      InStep & {
        id: string;
        error: StructuredError;
        content?: ToolContent[];
        metadata?: Record<string, unknown>;
        executed: boolean;
      }
    >
  | EventBase<'session.shell.started', InSession>
  | EventBase<'session.shell.ended', InSession>
  | EventBase<'session.synthetic', InSession>
  | EventBase<'session.skill.activated', InSession>
  | EventBase<'session.compaction.started', InSession & { reason: 'auto' | 'manual' }>
  | EventBase<'session.compaction.delta', InSession & { text: string }>
  | EventBase<'session.compaction.ended', InSession & { reason: 'auto' | 'manual'; text: string }>
  | EventBase<'session.compaction.failed', InSession>
  | EventBase<'session.revert.staged', InSession>
  | EventBase<'session.revert.cleared', InSession>
  | EventBase<'session.revert.committed', InSession>
  | EventBase<'permission.asked', PermissionRequest>
  | EventBase<'permission.replied', InSession & { requestID: string; reply: PermissionReply }>
  | EventBase<'form.created', { form: FormInfo }>
  | EventBase<'form.replied', { id: string; sessionID: SessionID; answer: FormAnswer }>
  | EventBase<'form.cancelled', { id: string; sessionID: SessionID }>
  | EventBase<'filesystem.changed', { file: string; event: 'add' | 'change' | 'unlink' }>
  | EventBase<'vcs.branch.updated', { branch?: string }>
  | EventBase<'project.updated', Project>
  | EventBase<'mcp.status.changed', { server: string }>
  | EventBase<'integration.updated', unknown>
  | EventBase<'credential.updated', { integrationID: string; credentialID: string }>
  | EventBase<'credential.switched', { integrationID: string; credentialID: string | null }>
  | EventBase<'installation.update-available', { version: string }>
  | EventBase<'model.updated' | 'provider.updated' | 'agent.updated' | 'command.updated' | 'config.updated', unknown>;

export type ServerEventType = ServerEvent['type'];

/** Extrait le type précis d'un événement à partir de son nom. */
export type EventOf<T extends ServerEventType> = Extract<ServerEvent, { type: T }>;
