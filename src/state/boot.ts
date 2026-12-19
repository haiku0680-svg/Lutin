/**
 * Séquence de démarrage : obtenir un serveur OpenCode (lancé par le backend Rust), s'y
 * connecter, charger l'état initial, puis ouvrir le flux d'événements et le garder
 * synchronisé. `boot()` est idempotent ; `restartApp()` relance un serveur neuf.
 */
import { ApiError, errorMessage, setConnection, type ServerConnection } from '@/api/client';
import { api } from '@/api/endpoints';
import { openEventStream } from '@/api/events';
import type { ServerEvent, ServerInfo } from '@/api/types';
import { installBrowseInterceptor } from '@/features/browser/browse-interceptor';
import { autoHopCooldownRemaining, classifyLimitEvent, loadOpenhopPrefs } from '@/features/settings/openhop';
import { BackendError, connectServer, isDesktop, onServerExited, openhopApi, restartServer } from '@/platform/backend';
import { useAppStore } from '@/state/app-store';
import { emitServerEvent } from '@/state/event-bus';
import { rememberedSessionID, useSessionStore } from '@/state/session-store';

const INFO_ATTEMPTS = 40;
const INFO_RETRY_MS = 300;
/** Le retour au premier plan resynchronise, mais pas plus souvent que ça. */
const FOCUS_RESYNC_MS = 20_000;

let current: Promise<void> | null = null;
/** Numéro du démarrage en cours : un démarrage dépassé abandonne sans toucher à l'état. */
let generation = 0;
let starting = false;
let stopStream: (() => void) | null = null;
let watchersInstalled = false;
let lastSync = 0;
let lastAutoHopAt = 0;
let autoHopInFlight = false;

const sleep = (milliseconds: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, milliseconds));

/** Attend que le serveur réponde : il peut encore être en train d'ouvrir son port. */
async function waitForServer(): Promise<ServerInfo> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await api.server.info();
    } catch (error) {
      const retryable = error instanceof ApiError && error.isNetwork && attempt < INFO_ATTEMPTS;
      if (!retryable) throw error;
      await sleep(INFO_RETRY_MS);
    }
  }
}

function describeFailure(error: unknown): { kind: string; message: string; detail?: string } {
  if (error instanceof BackendError) return { kind: error.kind, message: error.message, detail: error.detail };
  if (error instanceof ApiError) {
    if (error.status === 401) {
      return {
        kind: 'unauthorized',
        message: 'Le serveur OpenCode a refusé la connexion.',
        detail: 'Le mot de passe fourni ne correspond pas à celui du serveur.',
      };
    }
    if (error.isNetwork) {
      return {
        kind: 'unreachable',
        message: 'Le serveur OpenCode ne répond pas.',
        detail: isDesktop()
          ? undefined
          : 'Mode navigateur : lancez « opencode-cli serve » à la main (voir .env.example).',
      };
    }
    return { kind: 'api', message: error.message };
  }
  return { kind: 'unknown', message: errorMessage(error) };
}

/** Dossier de projet au premier lancement : celui de la conversation la plus récente. */
function chooseInitialDirectory(): void {
  const app = useAppStore.getState();
  const { order, sessions } = useSessionStore.getState();
  if (app.directory) {
    void app.loadCatalog(app.directory);
    return;
  }
  const latest = order[0] ? sessions[order[0]]?.location.directory : undefined;
  const fallback = latest ?? app.projects[0]?.canonical ?? null;
  if (fallback) app.setDirectory(fallback);
  else void app.loadCatalog(null);
}

async function resync(): Promise<void> {
  lastSync = Date.now();
  await useSessionStore.getState().resync();
}

/**
 * Avant de lancer le serveur : si openhop est activé, le backend prépare WARP (proxy
 * local) et le serveur en hérite au démarrage. Un échec ne bloque pas Lutin — il partira
 * en connexion normale et le réglage signalera le problème.
 */
async function syncOpenhopEnabled(): Promise<void> {
  if (!isDesktop() || !loadOpenhopPrefs().enabled) return;
  try {
    await openhopApi.setEnabled(true);
  } catch (error) {
    console.warn('[openhop] préparation de WARP impossible :', errorMessage(error));
  }
}

/**
 * Limite gratuite atteinte sur une conversation : nouvelle adresse WARP, puis — si
 * la conversation s'est arrêtée — « continue » pour reprendre. Sur un retry planifié,
 * OpenCode repart seul : on change juste l'IP. Un pivot à la fois, et pas plus d'un
 * par refroidissement — une adresse déjà épuisée ne doit pas boucler.
 */
function maybeAutoHop(event: ServerEvent): void {
  if (autoHopInFlight) return;
  const prefs = loadOpenhopPrefs();
  if (!prefs.enabled) return;
  const hit = classifyLimitEvent(event);
  if (!hit) return;
  // Sans autorisation de relance, un échec dur reste coincé : rien à gagner à hop.
  // Un retry planifié, lui, partira de la nouvelle adresse même sans « continue ».
  if (hit.needsContinue && !prefs.autoContinue) return;
  const now = Date.now();
  if (autoHopCooldownRemaining(lastAutoHopAt, now) > 0) return;

  autoHopInFlight = true;
  lastAutoHopAt = now;
  openhopApi
    .hop()
    .then(() =>
      hit.needsContinue ? api.sessions.prompt(hit.sessionID, { text: 'continue' }) : undefined,
    )
    .catch((error: unknown) => {
      useAppStore
        .getState()
        .reportError('openhop : la reprise automatique a échoué', error);
    })
    .finally(() => {
      autoHopInFlight = false;
    });
}

function installWatchers(): void {
  if (watchersInstalled) return;
  watchersInstalled = true;
  installBrowseInterceptor();

  // D'autres clients (app officielle, CLI) modifient les mêmes sessions sans que notre
  // flux d'événements le dise : on rattrape au retour de l'utilisateur.
  const onFocus = (): void => {
    if (useAppStore.getState().boot.phase !== 'ready') return;
    if (Date.now() - lastSync < FOCUS_RESYNC_MS) return;
    void resync();
  };
  window.addEventListener('focus', onFocus);

  onServerExited((code) => {
    // Une relance volontaire tue l'ancien serveur : ce n'est pas une panne.
    if (starting) return;
    generation += 1;
    stopStream?.();
    stopStream = null;
    setConnection(null);
    useAppStore.getState().setBoot({
      phase: 'error',
      kind: 'exited',
      message: 'Le serveur OpenCode s’est arrêté.',
      detail: code === null ? undefined : `Code de sortie : ${code}`,
    });
  }).catch((error: unknown) => {
    console.warn('[démarrage] surveillance du serveur indisponible :', errorMessage(error));
  });
}

async function start(connect: () => Promise<ServerConnection>): Promise<void> {
  generation += 1;
  const mine = generation;
  const stale = (): boolean => mine !== generation;
  const app = useAppStore.getState();

  starting = true;
  stopStream?.();
  stopStream = null;
  app.setBoot({ phase: 'starting', step: 'Réveil du serveur OpenCode…' });

  try {
    installWatchers();
    await syncOpenhopEnabled();
    if (stale()) return;
    const connection = await connect();
    if (stale()) return;
    setConnection(connection);

    app.setBoot({ phase: 'starting', step: 'Connexion au serveur…' });
    const info = await waitForServer();
    if (stale()) return;

    app.setBoot({ phase: 'starting', step: 'Chargement des conversations…' });
    await Promise.all([app.loadProjects(), resync()]);
    if (stale()) return;

    chooseInitialDirectory();
    const remembered = rememberedSessionID();
    if (remembered) useSessionStore.getState().select(remembered);

    app.setBoot({ phase: 'ready', info, cliPath: connection.cliPath });

    stopStream = openEventStream({
      onEvent: (event) => {
        if (stale()) return;
        useSessionStore.getState().handleEvent(event);
        emitServerEvent(event);
        maybeAutoHop(event);
      },
      onStatus: (status) => {
        if (stale()) return;
        useAppStore.getState().setStream(status);
        // Le flux ne rejoue pas ce qui s'est passé pendant une coupure : à chaque
        // ouverture (la première comprise), l'état est relu par l'API.
        if (status === 'open') void resync();
      },
    });
  } catch (error) {
    if (stale()) return;
    console.error('[démarrage] échec :', error);
    app.setBoot({ phase: 'error', ...describeFailure(error) });
  } finally {
    if (!stale()) starting = false;
  }
}

/** Démarre l'app. Sans effet si un démarrage a déjà eu lieu. */
export function boot(): Promise<void> {
  current ??= start(connectServer);
  return current;
}

/** Relance un serveur OpenCode neuf et recharge tout (bouton « Réessayer », réglages). */
export function restartApp(): Promise<void> {
  current = start(restartServer);
  return current;
}
