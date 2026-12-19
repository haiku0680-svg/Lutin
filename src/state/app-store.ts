/**
 * État global de l'interface : démarrage, vue courante, panneaux, thème, dossier de
 * projet, catalogue (modèles, agents, commandes) et notifications.
 *
 * L'état des conversations vit dans `session-store.ts`.
 */
import { create } from 'zustand';
import { errorMessage } from '@/api/client';
import { api } from '@/api/endpoints';
import type { StreamStatus } from '@/api/events';
import type { AgentInfo, CommandInfo, ModelInfo, ModelRef, Project, ServerInfo } from '@/api/types';
import { normalizePath, samePath } from '@/lib/path';
import {
  isBoolean,
  isFiniteNumber,
  isStringArray,
  isStringOrNull,
  loadPreference,
  savePreference,
} from '@/lib/storage';
import { applyTheme, DEFAULT_THEME, isThemeID, type ThemeID } from '@/state/theme';

export type View = 'chat' | 'dashboard' | 'extensions' | 'settings';
export type WorkbenchTab = 'diff' | 'files' | 'terminal' | 'analysis' | 'browser' | 'media';

export type BootState =
  | { phase: 'starting'; step: string }
  | { phase: 'ready'; info: ServerInfo; cliPath?: string }
  | { phase: 'error'; kind: string; message: string; detail?: string };

export type ToastTone = 'info' | 'ok' | 'warn' | 'err';

export interface Toast {
  id: number;
  tone: ToastTone;
  title: string;
  detail?: string;
}

/** Ce que le serveur propose pour un dossier donné (la configuration peut varier par projet). */
export interface Catalog {
  directory: string | null;
  status: 'idle' | 'loading' | 'ready' | 'error';
  models: ModelInfo[];
  defaultModel: ModelInfo | null;
  agents: AgentInfo[];
  commands: CommandInfo[];
}

/** Choix d'agent et de modèle pour la prochaine nouvelle session. `null` = défaut du serveur. */
export interface Draft {
  agent: string | null;
  model: ModelRef | null;
}

export const SIDEBAR_WIDTH = { min: 220, max: 460, initial: 288 } as const;
export const WORKBENCH_WIDTH = { min: 320, max: 960, initial: 480 } as const;

const clamp = (value: number, range: { min: number; max: number }): number =>
  Math.min(range.max, Math.max(range.min, Math.round(value)));

const isView = (value: unknown): value is View =>
  value === 'chat' || value === 'dashboard' || value === 'extensions' || value === 'settings';
const isWorkbenchTab = (value: unknown): value is WorkbenchTab =>
  value === 'diff' || value === 'files' || value === 'terminal' || value === 'analysis' || value === 'browser' || value === 'media';
const isModelRefOrNull = (value: unknown): value is ModelRef | null => {
  if (value === null) return true;
  if (!value || typeof value !== 'object') return false;
  const record = value as Record<string, unknown>;
  return typeof record.id === 'string' && typeof record.providerID === 'string';
};

interface AppState {
  boot: BootState;
  /** État du flux d'événements : `open` = le direct fonctionne. */
  stream: StreamStatus;

  view: View;
  sidebarOpen: boolean;
  sidebarWidth: number;
  workbenchOpen: boolean;
  workbenchTab: WorkbenchTab;
  workbenchWidth: number;
  paletteOpen: boolean;
  themeID: ThemeID;
  snowfallEnabled: boolean;
  autoModelEnabled: boolean;

  /**
   * Dossier de projet courant (chemin absolu) : celui des nouvelles sessions, et celui de
   * l'atelier (diff, fichiers, terminal) quand aucune session n'est ouverte.
   */
  directory: string | null;
  recentDirectories: string[];
  projects: Project[];
  catalog: Catalog;
  draft: Draft;

  toasts: Toast[];

  /**
   * Demandes d'une fonctionnalité à une autre. `nonce` change à chaque demande pour que
   * le destinataire puisse réagir même si le contenu est identique à la précédente.
   */
  fileFocus: { path: string; line?: number; nonce: number } | null;
  composerInsert: { text: string; nonce: number } | null;

  setBoot: (boot: BootState) => void;
  setStream: (stream: StreamStatus) => void;
  setView: (view: View) => void;
  toggleSidebar: () => void;
  setSidebarWidth: (width: number) => void;
  toggleWorkbench: () => void;
  /** Ouvre l'atelier sur un onglet (et revient à la vue conversation). */
  openWorkbench: (tab: WorkbenchTab) => void;
  setWorkbenchWidth: (width: number) => void;
  setPaletteOpen: (open: boolean) => void;
  setTheme: (id: ThemeID) => void;
  setSnowfallEnabled: (enabled: boolean) => void;
  setAutoModelEnabled: (enabled: boolean) => void;
  /** Change de dossier de projet et recharge son catalogue. */
  setDirectory: (directory: string | null) => void;
  setDraft: (draft: Partial<Draft>) => void;
  loadProjects: () => Promise<void>;
  loadCatalog: (directory?: string | null) => Promise<void>;

  toast: (tone: ToastTone, title: string, detail?: string) => number;
  dismissToast: (id: number) => void;
  /** Raccourci : notifie une erreur en extrayant un message lisible de `error`. */
  reportError: (title: string, error: unknown) => void;

  /** Ouvre un fichier (chemin relatif au dossier courant, ou absolu) dans l'onglet Fichiers. */
  openFile: (path: string, line?: number) => void;
  /** Insère du texte dans le compositeur, à la position du curseur. */
  insertInComposer: (text: string) => void;
}

let nonce = 0;
let toastID = 0;
let catalogRequest = 0;

const initialTheme = loadPreference('theme', DEFAULT_THEME, isThemeID);
const initialSnowfall = loadPreference('appearance.snowfall', true, isBoolean);

export const useAppStore = create<AppState>()((set, get) => ({
  boot: { phase: 'starting', step: 'Réveil du lutin…' },
  stream: 'connecting',

  view: loadPreference('view', 'chat', isView),
  sidebarOpen: loadPreference('sidebar.open', true, isBoolean),
  sidebarWidth: clamp(loadPreference('sidebar.width', SIDEBAR_WIDTH.initial, isFiniteNumber), SIDEBAR_WIDTH),
  workbenchOpen: loadPreference('workbench.open', false, isBoolean),
  workbenchTab: loadPreference('workbench.tab', 'diff', isWorkbenchTab),
  workbenchWidth: clamp(loadPreference('workbench.width', WORKBENCH_WIDTH.initial, isFiniteNumber), WORKBENCH_WIDTH),
  paletteOpen: false,
  themeID: initialTheme,
  snowfallEnabled: initialSnowfall,
  autoModelEnabled: loadPreference('composer.auto-model', true, isBoolean),

  directory: loadPreference('directory', null, isStringOrNull),
  recentDirectories: loadPreference('directories.recent', [], isStringArray),
  projects: [],
  catalog: { directory: null, status: 'idle', models: [], defaultModel: null, agents: [], commands: [] },
  draft: { agent: null, model: loadPreference('draft.model', null, isModelRefOrNull) },

  toasts: [],
  fileFocus: null,
  composerInsert: null,

  setBoot: (boot) => set({ boot }),
  setStream: (stream) => set({ stream }),

  setView: (view) => {
    savePreference('view', view);
    set({ view });
  },

  toggleSidebar: () => {
    const sidebarOpen = !get().sidebarOpen;
    savePreference('sidebar.open', sidebarOpen);
    set({ sidebarOpen });
  },

  setSidebarWidth: (width) => {
    const sidebarWidth = clamp(width, SIDEBAR_WIDTH);
    savePreference('sidebar.width', sidebarWidth);
    set({ sidebarWidth });
  },

  toggleWorkbench: () => {
    const workbenchOpen = !get().workbenchOpen;
    savePreference('workbench.open', workbenchOpen);
    set({ workbenchOpen });
  },

  openWorkbench: (tab) => {
    savePreference('workbench.open', true);
    savePreference('workbench.tab', tab);
    savePreference('view', 'chat');
    set({ workbenchOpen: true, workbenchTab: tab, view: 'chat' });
  },

  setWorkbenchWidth: (width) => {
    const workbenchWidth = clamp(width, WORKBENCH_WIDTH);
    savePreference('workbench.width', workbenchWidth);
    set({ workbenchWidth });
  },

  setPaletteOpen: (paletteOpen) => set({ paletteOpen }),

  setTheme: (themeID) => {
    applyTheme(themeID);
    savePreference('theme', themeID);
    set({ themeID });
  },

  setSnowfallEnabled: (enabled) => {
    savePreference('appearance.snowfall', enabled);
    set({ snowfallEnabled: enabled });
  },

  setAutoModelEnabled: (enabled) => {
    savePreference('composer.auto-model', enabled);
    set({ autoModelEnabled: enabled });
  },

  setDirectory: (directory) => {
    const current = get().directory;
    if (directory && samePath(directory, current)) return;
    const normalized = directory ? normalizePath(directory) : null;
    const recent = normalized
      ? [normalized, ...get().recentDirectories.filter((item) => !samePath(item, normalized))].slice(0, 12)
      : get().recentDirectories;
    savePreference('directory', directory);
    savePreference('directories.recent', recent);
    // Le choix d'agent appartient au projet : on le remet au défaut en changeant de dossier.
    set({ directory, recentDirectories: recent, draft: { ...get().draft, agent: null } });
    void get().loadCatalog(directory);
  },

  setDraft: (draft) => {
    const next = { ...get().draft, ...draft };
    savePreference('draft.model', next.model);
    set({ draft: next });
  },

  loadProjects: async () => {
    try {
      const projects = await api.projects.list();
      set({ projects: [...projects].sort((a, b) => b.time.active - a.time.active) });
    } catch (error) {
      console.warn('[projets] chargement impossible :', errorMessage(error));
    }
  },

  loadCatalog: async (directory = get().directory) => {
    // Seule la dernière demande compte : un changement rapide de dossier ne doit pas
    // laisser le catalogue d'un autre projet s'afficher.
    catalogRequest += 1;
    const request = catalogRequest;
    const previous = get().catalog;
    set({ catalog: previous.directory === directory ? { ...previous, status: 'loading' }
      : { directory, status: 'loading', models: [], defaultModel: null, agents: [], commands: [] } });
    try {
      const [initialModels, initialDefault, agents, commands] = await Promise.all([
        api.models.list(directory),
        api.models.default(directory),
        api.agents.list(directory),
        api.commands.list(directory),
      ]);
      // Sur un profil vierge, le serveur écoute avant la synchronisation du catalogue.
      let models = initialModels;
      let defaultModel = initialDefault;
      for (const delay of [750, 1500, 3000, 5000, 8000]) {
        if (request !== catalogRequest) return;
        if (models.length > 0) break;
        await new Promise((resolve) => setTimeout(resolve, delay));
        if (request !== catalogRequest) return;
        [models, defaultModel] = await Promise.all([
          api.models.list(directory),
          api.models.default(directory),
        ]);
      }
      if (request !== catalogRequest) return;
      set({
        catalog: {
          directory,
          status: 'ready',
          models: models.filter((model) => model.enabled && (model.type ?? 'chat') === 'chat'),
          defaultModel,
          agents: agents.filter((agent) => !agent.hidden && agent.mode !== 'subagent'),
          commands,
        },
      });
    } catch (error) {
      if (request !== catalogRequest) return;
      console.warn('[catalogue] chargement impossible :', errorMessage(error));
      set({ catalog: { ...get().catalog, directory, status: 'error' } });
    }
  },

  toast: (tone, title, detail) => {
    toastID += 1;
    const id = toastID;
    // On ne garde que les plus récentes : une rafale d'erreurs ne doit pas noyer l'écran.
    set({ toasts: [...get().toasts, { id, tone, title, detail }].slice(-4) });
    return id;
  },

  dismissToast: (id) => set({ toasts: get().toasts.filter((toast) => toast.id !== id) }),

  reportError: (title, error) => {
    console.error(`[erreur] ${title} :`, error);
    get().toast('err', title, errorMessage(error));
  },

  openFile: (path, line) => {
    nonce += 1;
    get().openWorkbench('files');
    set({ fileFocus: { path, line, nonce } });
  },

  insertInComposer: (text) => {
    nonce += 1;
    set({ composerInsert: { text, nonce }, view: 'chat' });
  },
}));

applyTheme(initialTheme);

/** Dossiers proposés dans le sélecteur de projet : récents d'abord, puis projets connus du serveur. */
export function knownDirectories(state: Pick<AppState, 'recentDirectories' | 'projects' | 'directory'>): string[] {
  const all = [
    ...(state.directory ? [state.directory] : []),
    ...state.recentDirectories,
    ...state.projects.map((project) => project.canonical),
  ].map(normalizePath);
  const seen = new Set<string>();
  return all.filter((directory) => {
    const key = directory.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Retrouve la fiche d'un modèle du catalogue à partir d'une référence. */
export function findModel(models: ModelInfo[], ref: ModelRef | null | undefined): ModelInfo | undefined {
  if (!ref) return undefined;
  return models.find((model) => model.id === ref.id && model.providerID === ref.providerID);
}
