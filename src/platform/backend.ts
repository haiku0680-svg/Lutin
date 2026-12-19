/**
 * Pont vers le backend Rust (Tauri). C'est le seul fichier qui importe `@tauri-apps/*` :
 * le reste de l'app ignore s'il tourne dans la fenêtre de bureau ou dans un simple
 * navigateur (`npm run dev`), où chaque fonction a un repli raisonnable.
 */
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { open as openDialog } from '@tauri-apps/plugin-dialog';
import { openUrl, revealItemInDir } from '@tauri-apps/plugin-opener';
import type { ServerConnection } from '@/api/client';

export interface DieAnalysisResult {
  available: boolean;
  fileName: string;
  stdout: string;
  stderr: string;
  exitCode: number | null;
  timedOut: boolean;
  executable: string | null;
}

export interface MediaModelOption {
  id: string;
  name: string;
  description: string | null;
  price: string | null;
  voices: string[];
}

export interface GeneratedImage { dataUrl: string; cost: number | null }
export interface GeneratedAudio { dataUrl: string; mime: string }
export interface VideoGenerationJob { id: string; status: string; error: string | null; videoUrl: string | null; cost: number | null }

export const mediaApi = {
  models: (kind: 'image' | 'voice' | 'video') => invoke<MediaModelOption[]>('media_models', { kind }),
  image: (model: string, prompt: string) => invoke<GeneratedImage>('media_generate_image', { model, prompt }),
  voice: (model: string, input: string, voice: string) => invoke<GeneratedAudio>('media_generate_voice', { model, input, voice }),
  startVideo: (model: string, prompt: string, duration: number | null, aspectRatio: string | null) =>
    invoke<VideoGenerationJob>('media_start_video', { model, prompt, duration, aspectRatio }),
  videoContent: (jobId: string) => invoke<ArrayBuffer>('media_video_content', { jobId }),
  pollVideo: (jobId: string) => invoke<VideoGenerationJob>('media_poll_video', { jobId }),
};

/** Lance uniquement Detect It Easy avec un fichier choisi explicitement. */
export async function analyzeWithDie(path: string): Promise<DieAnalysisResult> {
  if (!isDesktop()) throw new Error('Detect It Easy est disponible uniquement dans Lutin pour Windows.');
  return invoke<DieAnalysisResult>('analysis_diec', { path });
}

export type BackendErrorKind =
  | 'cli-not-found'
  | 'cli-too-old'
  | 'spawn-failed'
  | 'startup-timeout'
  | 'exited-early'
  | 'dev-not-configured'
  // Dictée : téléchargement annulé, opération déjà en cours, moteur absent.
  | 'cancelled'
  | 'busy'
  | 'engine-missing'
  | 'unknown';

/** Erreur du backend, avec un message en français affichable tel quel. */
export class BackendError extends Error {
  readonly kind: BackendErrorKind;
  readonly detail: string | undefined;

  constructor(kind: BackendErrorKind, message: string, detail?: string) {
    super(message);
    this.name = 'BackendError';
    this.kind = kind;
    this.detail = detail;
  }
}

/** Vrai dans la fenêtre Tauri, faux dans un navigateur ordinaire. */
export function isDesktop(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

function toBackendError(error: unknown): BackendError {
  if (error instanceof BackendError) return error;
  if (error && typeof error === 'object') {
    const record = error as Record<string, unknown>;
    if (typeof record.kind === 'string' && typeof record.message === 'string') {
      return new BackendError(
        record.kind as BackendErrorKind,
        record.message,
        typeof record.detail === 'string' ? record.detail : undefined,
      );
    }
  }
  return new BackendError('unknown', error instanceof Error ? error.message : String(error));
}

function devConnection(): ServerConnection {
  if (!import.meta.env.DEV) throw new BackendError('dev-not-configured', 'Ouvrez Lutin depuis l’application Windows.');
  const url = import.meta.env.VITE_DEV_SERVER_URL as string | undefined;
  const password = import.meta.env.VITE_DEV_SERVER_PASSWORD as string | undefined;
  if (!url || !password) {
    throw new BackendError(
      'dev-not-configured',
      'Mode navigateur : aucun serveur OpenCode configuré.',
      'Renseignez VITE_DEV_SERVER_URL et VITE_DEV_SERVER_PASSWORD dans .env.local (voir .env.example).',
    );
  }
  return { url, password };
}

/** Démarre (ou retrouve) le serveur OpenCode local et renvoie de quoi s'y connecter. */
export async function connectServer(): Promise<ServerConnection> {
  if (!isDesktop()) return devConnection();
  try {
    return await invoke<ServerConnection>('server_connect');
  } catch (error) {
    throw toBackendError(error);
  }
}

/** Tue le serveur courant et en relance un neuf. */
export async function restartServer(): Promise<ServerConnection> {
  if (!isDesktop()) return devConnection();
  try {
    return await invoke<ServerConnection>('server_restart');
  } catch (error) {
    throw toBackendError(error);
  }
}

export interface OpenhopStatus {
  /** `warp-cli` a été trouvé sur cette machine. */
  found: boolean;
  connected: boolean;
  mode: string | null;
  enabled: boolean;
  proxyPort: number;
}

/** openhop intégré : pilote Cloudflare WARP (proxy local + rotation d'adresse). */
export const openhopApi = {
  status: async (): Promise<OpenhopStatus> => {
    if (!isDesktop()) return { found: false, connected: false, mode: null, enabled: false, proxyPort: 40000 };
    try {
      return await invoke<OpenhopStatus>('openhop_status');
    } catch (error) {
      throw toBackendError(error);
    }
  },
  setEnabled: async (enabled: boolean): Promise<OpenhopStatus> => {
    if (!isDesktop()) throw new BackendError('unknown', 'openhop est disponible uniquement dans l’application Windows.');
    try {
      return await invoke<OpenhopStatus>('openhop_set_enabled', { enabled });
    } catch (error) {
      throw toBackendError(error);
    }
  },
  hop: async (): Promise<OpenhopStatus> => {
    if (!isDesktop()) throw new BackendError('unknown', 'openhop est disponible uniquement dans l’application Windows.');
    try {
      return await invoke<OpenhopStatus>('openhop_hop');
    } catch (error) {
      throw toBackendError(error);
    }
  },
};

/** Prévient quand le processus serveur meurt sans qu'on l'ait demandé. Renvoie le désabonnement. */
export async function onServerExited(handler: (code: number | null) => void): Promise<() => void> {
  if (!isDesktop()) return () => undefined;
  return listen<{ code: number | null }>('lutin://server-exited', (event) => handler(event.payload.code));
}

/** Ouvre le sélecteur de dossier natif. `null` si l'utilisateur annule. */
export async function pickDirectory(title = 'Choisir un dossier de projet'): Promise<string | null> {
  if (!isDesktop()) {
    // Repli de développement : un navigateur ne peut pas donner de chemin absolu.
    const typed = window.prompt(`${title}\n(chemin absolu)`);
    return typed && typed.trim().length > 0 ? typed.trim() : null;
  }
  const selected = await openDialog({ directory: true, multiple: false, title });
  return typeof selected === 'string' ? selected : null;
}

/** Ouvre le sélecteur de fichiers natif (plusieurs à la fois). `null` si l'utilisateur annule. */
export async function pickFiles(title = 'Joindre des fichiers'): Promise<string[] | null> {
  // Hors bureau, le compositeur passe par un `<input type="file">` : pas de chemins à donner ici.
  if (!isDesktop()) return null;
  const selected = await openDialog({ multiple: true, directory: false, title });
  if (selected === null) return null;
  return Array.isArray(selected) ? selected : [selected];
}

/** Choisit un export de conversations : archive, export JSON/JSONL ou dossier Claude Code. */
export async function pickConversationExport(): Promise<string | null> {
  if (!isDesktop()) return null;
  const selected = await openDialog({
    multiple: false,
    directory: false,
    title: 'Importer un export de conversations',
    filters: [{ name: 'Exports Claude, ChatGPT et Lutin', extensions: ['zip', 'json', 'jsonl'] }],
  });
  return typeof selected === 'string' ? selected : null;
}

/** Choisit le dossier .claude ou le sous-dossier projects d’un profil Claude Code. */
export async function pickClaudeDirectory(): Promise<string | null> {
  if (!isDesktop()) return null;
  const selected = await openDialog({
    directory: true,
    multiple: false,
    title: 'Choisir le dossier .claude ou son dossier projects',
  });
  return typeof selected === 'string' ? selected : null;
}

export interface ImportedMessage { role: 'user' | 'assistant'; text: string; createdAt: number | null }
export interface ImportedConversation {
  id: string;
  provider: 'Claude' | 'ChatGPT';
  title: string;
  createdAt: number | null;
  messages: ImportedMessage[];
}

/** Lit, détecte et normalise un export via Rust, sans envoyer son contenu au serveur IA. */
export async function importConversationExport(path: string): Promise<ImportedConversation[]> {
  return invoke<ImportedConversation[]>('conversations_import', { path });
}

/** Liste uniquement les fichiers JSONL de sessions d’un dossier Claude Code sélectionné. */
export async function listClaudeSessions(directory: string): Promise<string[]> {
  return invoke<string[]>('conversations_list_claude_sessions', { path: directory });
}

/** Taille et nature d'un chemin joint, vues par le backend (la webview ne lit pas le disque). */
export interface PathInfo {
  path: string;
  /** Octets d'un fichier ; `null` pour un dossier ou un chemin introuvable. */
  size: number | null;
  directory: boolean;
  missing: boolean;
}

/** Interroge le disque sur des chemins absolus. Bureau seulement : ailleurs, on n'a pas de chemins. */
export async function inspectPaths(paths: readonly string[]): Promise<PathInfo[]> {
  if (!isDesktop() || paths.length === 0) return [];
  return invoke<PathInfo[]>('attachment_inspect', { paths });
}

/** Octets d'une image jointe, pour sa vignette. Bureau seulement. */
export async function readImagePreview(path: string): Promise<ArrayBuffer> {
  if (!isDesktop()) throw new BackendError('unknown', 'Aperçu indisponible hors de l’application de bureau.');
  return invoke<ArrayBuffer>('attachment_preview', { path });
}

/**
 * La dictée est-elle proposée ? Seulement dans l'app de bureau sous Windows : la
 * transcription passe par whisper.cpp, dont Lutin télécharge la version Windows x64. La
 * reconnaissance vocale du navigateur ne sert pas de repli : dans WebView2 elle échoue faute
 * d'accès au service en ligne dont elle dépend.
 */
export function dictationAvailable(): boolean {
  return isDesktop() && typeof navigator !== 'undefined' && /Windows/i.test(navigator.userAgent);
}

/** Langue de la dictée : `auto` laisse whisper la détecter. */
export type DictationLanguage = 'fr' | 'auto';

/** État du moteur de dictée (whisper.cpp et son modèle). */
export interface WhisperStatus {
  /** Moteur et modèle en place : la dictée peut servir. */
  ready: boolean;
  engineInstalled: boolean;
  modelInstalled: boolean;
  downloading: boolean;
  /** Octets à télécharger pour compléter l'installation. */
  downloadSize: number;
  /** Place occupée sur le disque. */
  diskUsage: number;
  /** Version de whisper.cpp. */
  version: string;
  /** Nom du fichier du modèle. */
  model: string;
}

/** Avancement du téléchargement : `install` est l'extraction du moteur. */
export interface WhisperProgress {
  step: 'engine' | 'install' | 'model';
  received: number;
  total: number;
}

function requireDictation(): void {
  if (!dictationAvailable()) {
    throw new BackendError('unknown', 'La dictée n’est disponible que dans l’application de bureau sous Windows.');
  }
}

async function invokeWhisper<T>(command: string, args?: Parameters<typeof invoke>[1], headers?: Record<string, string>): Promise<T> {
  requireDictation();
  try {
    return await invoke<T>(command, args, headers ? { headers } : undefined);
  } catch (error) {
    throw toBackendError(error);
  }
}

export function whisperStatus(): Promise<WhisperStatus> {
  return invokeWhisper<WhisperStatus>('whisper_status');
}

/**
 * Télécharge et installe ce qui manque (reprise d'un téléchargement interrompu comprise).
 * Une annulation rejette avec une erreur de nature `cancelled`.
 */
export function downloadWhisper(): Promise<WhisperStatus> {
  return invokeWhisper<WhisperStatus>('whisper_download');
}

/** Demande l'arrêt du téléchargement en cours ; vrai s'il y en avait un. */
export function cancelWhisperDownload(): Promise<boolean> {
  return invokeWhisper<boolean>('whisper_cancel_download');
}

/** Supprime le moteur, le modèle et les téléchargements interrompus. */
export function removeWhisper(): Promise<WhisperStatus> {
  return invokeWhisper<WhisperStatus>('whisper_remove');
}

/** Suit l'avancement du téléchargement. Renvoie le désabonnement. */
export async function onWhisperProgress(handler: (progress: WhisperProgress) => void): Promise<() => void> {
  if (!isDesktop()) return () => undefined;
  return listen<WhisperProgress>('lutin://whisper-progress', (event) => handler(event.payload));
}

/**
 * Transcrit un WAV 16 kHz mono 16 bits, hors ligne. Les octets partent bruts (sans passer
 * par du JSON) ; la langue voyage dans un en-tête.
 */
export function transcribeWav(wav: Uint8Array, language: DictationLanguage): Promise<string> {
  return invokeWhisper<string>('whisper_transcribe', wav, { 'lutin-language': language });
}

/**
 * Glisser-déposer de fichiers vu par la fenêtre. Positions en pixels CSS, relatives à la
 * fenêtre (comme `clientX`/`clientY`).
 */
export type FileDragEvent =
  | { type: 'enter' | 'over'; x: number; y: number }
  | { type: 'drop'; paths: string[]; x: number; y: number }
  | { type: 'leave' };

/**
 * Suit les fichiers glissés sur la fenêtre de bureau. Tauri intercepte le dépôt (les
 * événements HTML5 n'y donnent pas de chemins) : c'est donc lui qu'on écoute. Hors bureau,
 * ne fait rien et renvoie `null` : à l'appelant d'écouter les événements HTML5.
 */
export async function onFileDrag(handler: (event: FileDragEvent) => void): Promise<(() => void) | null> {
  if (!isDesktop()) return null;
  return getCurrentWebview().onDragDropEvent(({ payload }) => {
    if (payload.type === 'leave') {
      handler({ type: 'leave' });
      return;
    }
    // Tauri donne des pixels physiques : on revient aux pixels CSS du DOM.
    const ratio = window.devicePixelRatio || 1;
    const x = payload.position.x / ratio;
    const y = payload.position.y / ratio;
    handler(payload.type === 'drop' ? { type: 'drop', paths: payload.paths, x, y } : { type: payload.type, x, y });
  });
}

const SAFE_LINK = /^(https?:|mailto:)/i;

/** Ouvre un lien dans le navigateur par défaut. Les schémas exotiques sont refusés. */
export async function openExternal(url: string): Promise<void> {
  if (!SAFE_LINK.test(url)) {
    console.warn('[liens] schéma refusé :', url.slice(0, 40));
    return;
  }
  if (!isDesktop()) {
    window.open(url, '_blank', 'noopener,noreferrer');
    return;
  }
  await openUrl(url);
}

/** Montre un fichier ou un dossier dans l'explorateur de fichiers. Sans effet hors bureau. */
export async function revealInFileManager(path: string): Promise<void> {
  if (!isDesktop()) return;
  await revealItemInDir(path);
}

/** Commandes de la barre de titre maison (la fenêtre n'a pas de décorations natives). */
export const windowControls = {
  async minimize(): Promise<void> {
    if (isDesktop()) await getCurrentWindow().minimize();
  },
  async toggleMaximize(): Promise<void> {
    if (isDesktop()) await getCurrentWindow().toggleMaximize();
  },
  async close(): Promise<void> {
    if (isDesktop()) await getCurrentWindow().close();
  },
  async isMaximized(): Promise<boolean> {
    return isDesktop() ? getCurrentWindow().isMaximized() : false;
  },
  /** Suit les redimensionnements pour tenir à jour l'icône agrandir/restaurer. */
  async onResized(handler: () => void): Promise<() => void> {
    if (!isDesktop()) return () => undefined;
    return getCurrentWindow().onResized(() => handler());
  },
};
export interface BrowserBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type BrowserAction =
  | { kind: 'open'; address: string; bounds: BrowserBounds }
  | { kind: 'layout'; bounds: BrowserBounds }
  | { kind: 'hide' | 'back' | 'forward' | 'reload' | 'close' };

export function controlBrowser(action: BrowserAction): Promise<void> {
  if (!isDesktop()) return Promise.reject(new Error('Le navigateur intégré est disponible dans Lutin pour Windows.'));
  return invoke<void>('browser_action', { action }).catch((error: unknown) => {
    throw typeof error === 'string' ? new Error(error) : error;
  });
}

export function readBrowserText(): Promise<string> {
  if (!isDesktop()) return Promise.reject(new Error('Lecture de page disponible uniquement dans Lutin.'));
  return invoke<string>('browser_read_text').catch((error: unknown) => {
    throw typeof error === 'string' ? new Error(error) : error;
  });
}

export function onBrowserNavigated(handler: (address: string) => void): Promise<() => void> {
  if (!isDesktop()) return Promise.resolve(() => undefined);
  return listen<string>('lutin://browser-navigated', (event) => handler(event.payload));
}
