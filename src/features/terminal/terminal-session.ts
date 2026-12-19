/**
 * Un terminal affiché : l'écran xterm, sa connexion au processus (`PtyConnection`), sa
 * taille, son presse-papiers et ses raccourcis. Indépendant de React : le panneau lui
 * prête un emplacement dans la page (`attach`) et l'écoute (`snapshot`).
 *
 * L'écran vit dans son propre élément, déplacé d'un conteneur à l'autre sans être
 * recréé : changer d'onglet ou de dossier ne perd ni l'historique ni la connexion.
 */
import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';
import { authorizationHeader, errorMessage, getConnection, hasConnection } from '@/api/client';
import { PtyConnection, type ConnectionState } from '@/features/terminal/pty-connection';
import { terminalShortcut, type TerminalShortcut } from '@/features/terminal/terminal-keys';
import type { TabSnapshot } from '@/features/terminal/terminal-status';
import { terminalFont, terminalTheme } from '@/features/terminal/terminal-theme';
import { cleanTitle } from '@/features/terminal/terminal-titles';
import { windowsBuild, windowsPtyFor } from '@/features/terminal/windows-pty';
import { matchesShortcut } from '@/lib/hotkeys';
import { APP_ACTIONS } from '@/state/actions';
import { useAppStore } from '@/state/app-store';
import { cssToken } from '@/state/theme';

/** Au-delà, on ouvre l'écran même si la police n'est pas arrivée (elle sera remesurée ensuite). */
const FONT_WAIT_MS = 1_500;
const SCROLLBACK_LINES = 5_000;

let fontsReady: Promise<void> | null = null;

/**
 * xterm mesure la largeur d'un caractère à l'ouverture : avec la police de secours, toutes
 * les colonnes seraient fausses. On attend donc la police à chasse fixe de l'app.
 */
function waitForFonts(): Promise<void> {
  if (fontsReady) return fontsReady;
  const { family, size } = terminalFont(cssToken);
  const load = document.fonts.load(`${size}px ${family}`).then(
    () => undefined,
    (error: unknown) => console.warn('[terminal] police indisponible :', errorMessage(error)),
  );
  const timeout = new Promise<void>((resolve) => setTimeout(resolve, FONT_WAIT_MS));
  fontsReady = Promise.race([load, timeout]);
  return fontsReady;
}

interface UserAgentData {
  platform?: string;
  getHighEntropyValues?: (hints: string[]) => Promise<{ platform?: string; platformVersion?: string }>;
}

let windowsBuildGuess: Promise<number | undefined> | null = null;

/** Numéro de build de Windows, d'après le navigateur, pour qu'xterm s'accorde à ConPTY. */
function detectWindowsBuild(): Promise<number | undefined> {
  if (windowsBuildGuess) return windowsBuildGuess;
  const data = (navigator as Navigator & { userAgentData?: UserAgentData }).userAgentData;
  windowsBuildGuess =
    data?.getHighEntropyValues === undefined
      ? Promise.resolve(undefined)
      : data.getHighEntropyValues(['platformVersion']).then(
          (values) => windowsBuild(values.platform ?? data.platform, values.platformVersion),
          () => undefined,
        );
  return windowsBuildGuess;
}

/**
 * Copie de secours quand l'API du presse-papiers est refusée (fenêtre sans permission) :
 * l'ancienne commande de copie, appliquée à un champ éphémère, reste autorisée après un geste.
 */
function copyThroughSelection(text: string): boolean {
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.setAttribute('aria-hidden', 'true');
  area.className = 'term-copy-buffer';
  document.body.appendChild(area);
  area.select();
  let copied = false;
  try {
    // Seul moyen restant quand `navigator.clipboard` est refusé ; dépréciée mais partout présente.
    copied = document.execCommand('copy');
  } catch (error) {
    console.warn('[terminal] copie de secours impossible :', errorMessage(error));
  }
  area.remove();
  return copied;
}

function prefersReducedMotion(): boolean {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** Raccourci global de l'app avec Maj : il doit traverser le terminal (voir `use-global-hotkeys`). */
function isAppShortcut(event: KeyboardEvent): boolean {
  if (!event.shiftKey || (!event.ctrlKey && !event.metaKey)) return false;
  return APP_ACTIONS.some((action) => action.keys !== undefined && matchesShortcut(event, action.keys));
}

export interface TerminalSessionOptions {
  id: string;
  directory: string;
  title: string;
  /** Shell demandé ; `null` laisse le serveur lancer celui par défaut. */
  command: string | null;
  args?: string[];
  onOutput?: (text: string) => void;
  /** Le titre à donner une fois connu le shell lancé, si l'utilisateur n'en a pas choisi. */
  titleFor: (command: string, session: TerminalSession) => string | null;
  /** Maj+Échap : l'utilisateur veut quitter le terminal au clavier. */
  onLeave: () => void;
  onChange: () => void;
}

export class TerminalSession {
  readonly id: string;
  readonly directory: string;

  private title: string;
  private titleChosen = false;
  private state: ConnectionState;
  private cached: TabSnapshot | null = null;
  /** La connexion au processus actuel s'est ouverte au moins une fois. */
  private connected = false;

  private readonly host: HTMLDivElement;
  /** Parent direct d'xterm, sans marge intérieure : FitAddon lit sa largeur sans en déduire celle de son parent. */
  private readonly mount: HTMLDivElement;
  private readonly terminal: Terminal;
  private readonly fitAddon = new FitAddon();
  private readonly connection: PtyConnection;
  private readonly options: TerminalSessionOptions;

  private fontsLoaded = false;
  private opened = false;
  private disposed = false;
  private wantsFocus = false;

  constructor(options: TerminalSessionOptions) {
    this.options = options;
    this.id = options.id;
    this.directory = options.directory;
    this.title = options.title;

    this.host = document.createElement('div');
    this.host.className = 'term-screen';
    this.host.hidden = true;
    this.mount = document.createElement('div');
    this.mount.className = 'term-screen-mount';
    this.host.appendChild(this.mount);

    const font = terminalFont(cssToken);
    this.terminal = new Terminal({
      fontFamily: font.family,
      fontSize: font.size,
      lineHeight: 1.25,
      cursorStyle: 'block',
      cursorInactiveStyle: 'outline',
      cursorBlink: !prefersReducedMotion(),
      scrollback: SCROLLBACK_LINES,
      theme: terminalTheme(cssToken),
      windowsPty: windowsPtyFor(options.directory, undefined),
      rightClickSelectsWord: false,
      allowProposedApi: false,
    });
    this.terminal.loadAddon(this.fitAddon);
    this.terminal.attachCustomKeyEventHandler(this.onKey);
    this.terminal.onData((data) => this.connection.send(data));

    this.connection = new PtyConnection({
      directory: options.directory,
      title: options.title,
      command: options.command,
      args: options.args,
      onOutput: (text) => {
        this.terminal.write(text);
        options.onOutput?.(text);
      },
      onReset: () => this.terminal.reset(),
      onChange: (state) => this.onState(state),
    });
    this.state = this.connection.state;

    void detectWindowsBuild().then((build) => {
      if (this.disposed || build === undefined) return;
      this.terminal.options.windowsPty = windowsPtyFor(options.directory, build);
    });
    void waitForFonts().then(() => {
      this.fontsLoaded = true;
      this.ensureOpen();
    });
  }

  /** Lance le processus. */
  start(): void {
    this.connection.start();
  }

  snapshot = (): TabSnapshot => {
    this.cached ??= {
      id: this.id,
      title: this.title,
      phase: this.state.phase,
      exitCode: this.state.exitCode,
      error: this.state.error,
      attempt: this.state.attempt,
      connected: this.connected,
    };
    return this.cached;
  };

  get currentTitle(): string {
    return this.title;
  }

  /** Place l'écran dans `container` (sans le recréer) et le montre ou le cache. */
  attach(container: HTMLElement, visible: boolean): void {
    if (this.disposed) return;
    if (this.host.parentElement !== container) container.appendChild(this.host);
    this.host.hidden = !visible;
    this.ensureOpen();
  }

  /** Retire l'écran de la page ; le processus et l'historique continuent de vivre. */
  detach(): void {
    this.host.hidden = true;
    this.host.remove();
  }

  /**
   * Ajuste colonnes et lignes à la place disponible, puis prévient le processus. Sans effet
   * tant que l'écran est caché : une taille nulle réduirait le shell à une colonne.
   */
  fit(): void {
    if (!this.opened || this.disposed || this.host.clientWidth === 0 || this.host.clientHeight === 0) return;
    const size = this.fitAddon.proposeDimensions();
    if (!size || !Number.isFinite(size.cols) || !Number.isFinite(size.rows)) return;
    const cols = Math.max(2, size.cols);
    const rows = Math.max(1, size.rows);
    if (cols !== this.terminal.cols || rows !== this.terminal.rows) this.terminal.resize(cols, rows);
    this.connection.resize(cols, rows);
  }

  focus(): void {
    if (this.disposed) return;
    if (!this.opened) {
      this.wantsFocus = true;
      return;
    }
    this.terminal.focus();
  }

  /** Relit couleurs et police dans le thème courant de l'app. */
  applyAppearance(): void {
    if (this.disposed) return;
    const font = terminalFont(cssToken);
    this.terminal.options.theme = terminalTheme(cssToken);
    if (this.terminal.options.fontFamily !== font.family) this.terminal.options.fontFamily = font.family;
    if (this.terminal.options.fontSize !== font.size) this.terminal.options.fontSize = font.size;
  }

  hasSelection(): boolean {
    return this.opened && this.terminal.hasSelection();
  }

  copy(): void {
    const text = this.terminal.getSelection();
    if (text.length === 0) return;
    navigator.clipboard.writeText(text).then(
      () => this.terminal.clearSelection(),
      (error: unknown) => {
        if (copyThroughSelection(text)) {
          this.terminal.clearSelection();
          this.terminal.focus();
          return;
        }
        useAppStore.getState().reportError('Copie impossible', error);
      },
    );
  }

  paste(): void {
    navigator.clipboard.readText().then(
      (text) => {
        // `paste` respecte le mode « collage encadré » des shells qui le demandent.
        if (text.length > 0 && !this.disposed) this.terminal.paste(text);
      },
      (error: unknown) => useAppStore.getState().reportError('Collage impossible', error),
    );
  }

  selectAll(): void {
    this.terminal.selectAll();
  }

  /** Efface l'écran et l'historique défilant ; le shell, lui, n'en sait rien. */
  clear(): void {
    this.terminal.clear();
  }

  /** Renomme le terminal ; rejette si le serveur refuse (le titre précédent est rétabli). */
  async rename(input: string): Promise<void> {
    const title = cleanTitle(input);
    if (title === null || title === this.title) return;
    const previous = { title: this.title, chosen: this.titleChosen };
    this.setTitle(title, true);
    try {
      await this.connection.rename(title);
    } catch (error) {
      this.setTitle(previous.title, previous.chosen);
      throw error;
    }
  }

  reconnectNow(): void {
    this.connection.reconnectNow();
  }

  restart(): void {
    this.connection.restart();
  }

  /** Libère l'écran et supprime le processus. Rejette si le serveur n'a pas pu le supprimer. */
  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    this.host.remove();
    this.terminal.dispose();
    await this.connection.dispose();
  }

  /**
   * La page se ferme ou se recharge : une requête ordinaire serait annulée avec elle. La
   * suppression part donc en `keepalive`, que le navigateur mène à terme après la fermeture.
   */
  releaseOnUnload(): void {
    const id = this.state.ptyID;
    if (id && !this.disposed && hasConnection()) {
      const { url } = getConnection();
      const query = new URLSearchParams({ 'location[directory]': this.directory });
      fetch(`${url}/api/pty/${encodeURIComponent(id)}?${query.toString()}`, {
        method: 'DELETE',
        keepalive: true,
        headers: { Authorization: authorizationHeader() },
      }).catch((error: unknown) => console.warn('[terminal] suppression à la fermeture impossible :', errorMessage(error)));
    }
    this.dispose().catch((error: unknown) => {
      console.warn('[terminal] fermeture à la sortie de la page incomplète :', errorMessage(error));
    });
  }

  private ensureOpen(): void {
    if (this.opened || this.disposed || !this.fontsLoaded || !this.host.isConnected) return;
    this.terminal.open(this.mount);
    this.opened = true;
    // xterm nomme sa zone de saisie en anglais ; le reste de l'app parle français.
    this.terminal.textarea?.setAttribute('aria-label', 'Saisie du terminal');
    this.fit();
    if (this.wantsFocus) {
      this.wantsFocus = false;
      this.terminal.focus();
    }
  }

  private setTitle(title: string, chosen: boolean): void {
    this.title = title;
    this.titleChosen = chosen;
    this.changed();
  }

  private onState(state: ConnectionState): void {
    const learned = state.command !== null && state.command !== this.state.command;
    this.state = state;
    if (state.phase === 'open') this.connected = true;
    else if (state.phase === 'creating') this.connected = false;
    if (learned && state.command !== null && !this.titleChosen) {
      const title = this.options.titleFor(state.command, this);
      // Titre d'affichage seulement : le serveur garde celui de la création, inutile de
      // lui envoyer une requête de plus pour un nom que l'utilisateur n'a pas choisi.
      if (title !== null) this.title = title;
    }
    this.changed();
  }

  private changed(): void {
    this.cached = null;
    if (!this.disposed) this.options.onChange();
  }

  private readonly onKey = (event: KeyboardEvent): boolean => {
    const shortcut = terminalShortcut(event);
    if (shortcut) {
      if (event.type === 'keydown') {
        event.preventDefault();
        this.runShortcut(shortcut);
      }
      return false;
    }
    // Laissé à xterm, il l'aurait consommé : la page ne l'aurait jamais vu.
    return !isAppShortcut(event);
  };

  private runShortcut(shortcut: TerminalShortcut): void {
    if (shortcut === 'copy') this.copy();
    else if (shortcut === 'paste') this.paste();
    else this.options.onLeave();
  }
}
