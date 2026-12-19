/**
 * Les entrées de la palette, source par source : ce que chacune montre, et ce qui se passe
 * quand on la choisit. La recherche et le classement sont dans `results.ts`.
 */
import { Bot, Cpu, File as FileIcon, FileDiff, Folder, MessageSquare, type LucideIcon } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { AgentInfo, ModelInfo, ModelRef, SessionInfo, VcsFileStatus } from '@/api/types';
import { loadRecentActions, rememberAction } from '@/features/palette/recents';
import { indexEntries, type Indexed, type Searchable } from '@/features/palette/results';
import { formatInteger, formatRelativeDay } from '@/lib/format';
import { basename, dirname, normalizePath, samePath, shortenPath } from '@/lib/path';
import { APP_ACTIONS, isActionAvailable, runAction, startNewConversation, type AppAction } from '@/state/actions';
import { knownDirectories, useAppStore } from '@/state/app-store';
import { useSessionStore } from '@/state/session-store';
import { THEMES, type ThemeID } from '@/state/theme';

export interface PaletteEntry extends Searchable {
  /** Absente pour un thème : la ligne montre ses couleurs à la place. */
  icon?: LucideIcon;
  /** Précision alignée à droite : groupe d'une action, date d'une conversation… */
  hint?: string;
  /** Raccourci clavier global, au format de `lib/hotkeys`. */
  shortcut?: string;
  /** État de l'entrée (« actuel », « ouverte »). */
  badge?: string;
  /** Thème, modèle, agent ou projet en place. */
  current?: boolean;
  /** Thème : la ligne montre ses couleurs, et la palette l'essaie pendant qu'on le parcourt. */
  themeID?: ThemeID;
  /** Conversation dont l'agent travaille en ce moment. */
  busy?: boolean;
  /** Ce que fait Entrée sur cette ligne, rappelé au pied de la palette. */
  verb: string;
  run: () => void;
}

export interface LocalSources {
  recent: Indexed<PaletteEntry>[];
  actions: Indexed<PaletteEntry>[];
  sessions: Indexed<PaletteEntry>[];
  projects: Indexed<PaletteEntry>[];
  themes: Indexed<PaletteEntry>[];
  models: Indexed<PaletteEntry>[];
  agents: Indexed<PaletteEntry>[];
}

/** La palette ne se propose pas elle-même : elle est déjà ouverte. */
const OWN_ACTION = 'palette.open';
/** Au-delà, les conversations plus anciennes se trouvent par la recherche du serveur. */
const SESSIONS_LIMIT = 200;
const UNTITLED_SESSION = 'Conversation sans titre';

const app = () => useAppStore.getState();
const sessions = () => useSessionStore.getState();

/** Lance `task` ; un échec, immédiat ou différé, est notifié au lieu de se perdre. */
function attempt(failure: string, task: () => void | Promise<void>): void {
  try {
    const result = task();
    if (result instanceof Promise) result.catch((error: unknown) => app().reportError(failure, error));
  } catch (error) {
    app().reportError(failure, error);
  }
}

/** Un titre ou une description venus du serveur peuvent tenir sur plusieurs lignes. */
function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function uniqueByID<T extends { id: string }>(entries: readonly T[]): T[] {
  const seen = new Set<string>();
  return entries.filter((entry) => {
    if (seen.has(entry.id)) return false;
    seen.add(entry.id);
    return true;
  });
}

function actionEntry(action: AppAction): PaletteEntry {
  return {
    id: `action:${action.id}`,
    kind: 'action',
    title: action.title,
    keywords: [action.keywords ?? '', action.group],
    icon: action.icon,
    hint: action.group,
    shortcut: action.keys,
    verb: 'lancer',
    run: () => {
      rememberAction(action.id);
      runAction(action);
    },
  };
}

export function sessionEntry(session: SessionInfo, state: { active: boolean; busy: boolean }): PaletteEntry {
  return {
    id: `session:${session.id}`,
    kind: 'session',
    title: oneLine(session.title ?? '') || UNTITLED_SESSION,
    subtitle: basename(session.location.directory),
    subtitleRole: 'text',
    icon: MessageSquare,
    hint: formatRelativeDay(session.time.updated),
    badge: state.active ? 'ouverte' : undefined,
    busy: state.busy,
    verb: 'ouvrir',
    run: () =>
      attempt('Impossible d’ouvrir la conversation', () => {
        sessions().select(session.id);
        app().setView('chat');
      }),
  };
}

function projectEntry(path: string, current: boolean): PaletteEntry {
  return {
    id: `project:${path.toLowerCase()}`,
    kind: 'project',
    title: basename(path),
    // Deux projets peuvent porter le même nom : le dossier parent les départage à l'œil.
    subtitle: shortenPath(dirname(path), 44),
    keywords: ['projet dossier'],
    icon: Folder,
    badge: current ? 'actuel' : undefined,
    verb: 'ouvrir',
    run: () =>
      attempt('Impossible de changer de projet', () => {
        const state = app();
        const activeID = sessions().activeID;
        const openDirectory = activeID ? sessions().sessions[activeID]?.location.directory : undefined;
        // Déjà dans ce projet : rien à quitter, on y retourne simplement.
        if (samePath(state.directory, path) && (openDirectory === undefined || samePath(openDirectory, path))) {
          state.setView('chat');
          return;
        }
        state.setDirectory(path);
        startNewConversation();
      }),
  };
}

function themeEntry(theme: (typeof THEMES)[number], current: boolean): PaletteEntry {
  const dark = theme.scheme === 'dark';
  return {
    id: `theme:${theme.id}`,
    kind: 'theme',
    title: theme.name,
    subtitle: theme.tagline,
    subtitleRole: 'text',
    keywords: [`thème ${dark ? 'sombre' : 'clair'} couleurs apparence`],
    hint: dark ? 'Sombre' : 'Clair',
    badge: current ? 'actuel' : undefined,
    current,
    themeID: theme.id,
    verb: 'appliquer',
    run: () => attempt('Impossible d’appliquer le thème', () => app().setTheme(theme.id)),
  };
}

function modelEntry(model: ModelInfo, current: boolean): PaletteEntry {
  const ref: ModelRef = { id: model.id, providerID: model.providerID };
  return {
    id: `model:${model.providerID}/${model.id}`,
    kind: 'model',
    title: oneLine(model.name) || model.id,
    // Le même modèle existe chez plusieurs fournisseurs : le nom seul ne le désigne pas.
    subtitle: model.providerID,
    subtitleRole: 'text',
    keywords: [`${model.id} ${model.family ?? ''}`, 'modèle'],
    icon: Cpu,
    badge: current ? 'actuel' : undefined,
    verb: 'choisir',
    run: () =>
      attempt('Impossible de changer de modèle', () => {
        const activeID = sessions().activeID;
        // Sans conversation ouverte, le choix vaut pour la prochaine.
        if (activeID === null) return app().setDraft({ model: ref });
        return sessions().switchModel(activeID, ref);
      }),
  };
}

function agentEntry(agent: AgentInfo, current: boolean): PaletteEntry {
  return {
    id: `agent:${agent.id}`,
    kind: 'agent',
    title: oneLine(agent.name) || agent.id,
    subtitle: agent.description ? oneLine(agent.description) : undefined,
    keywords: [agent.id, 'agent'],
    icon: Bot,
    badge: current ? 'actuel' : undefined,
    verb: 'choisir',
    run: () =>
      attempt('Impossible de changer d’agent', () => {
        const activeID = sessions().activeID;
        if (activeID === null) return app().setDraft({ agent: agent.id });
        return sessions().switchAgent(activeID, agent.id);
      }),
  };
}

function openFile(path: string): void {
  attempt('Impossible d’ouvrir le fichier', () => app().openFile(path));
}

/** Fichier du dossier de travail, désigné par son chemin relatif. */
export function fileEntry(path: string): PaletteEntry {
  return {
    id: `file:${path}`,
    kind: 'file',
    title: basename(path),
    subtitle: dirname(path),
    subtitleRole: 'path',
    icon: FileIcon,
    verb: 'ouvrir',
    run: () => openFile(path),
  };
}

/** Fichier modifié non validé : même entrée, avec l'ampleur de la modification. */
export function changedFileEntry(change: VcsFileStatus): PaletteEntry {
  return {
    ...fileEntry(normalizePath(change.file)),
    icon: FileDiff,
    hint: `+${formatInteger(change.additions)} −${formatInteger(change.deletions)}`,
  };
}

/** Identifiants des actions disponibles en ce moment, sous une forme comparable d'un rendu à l'autre. */
function availableActionIDs(): string {
  let ids = '';
  for (const action of APP_ACTIONS) {
    if (action.id !== OWN_ACTION && isActionAvailable(action)) ids += `${action.id}\n`;
  }
  return ids;
}

function isSameModel(model: ModelInfo, ref: ModelRef | ModelInfo | null | undefined): boolean {
  return ref !== null && ref !== undefined && model.id === ref.id && model.providerID === ref.providerID;
}

/** Les sources connues sans rien demander au serveur, prêtes pour la recherche. */
export function useLocalSources(): LocalSources {
  // `available()` lit l'état des deux magasins : on s'abonne aux deux, et la chaîne renvoyée
  // ne change que lorsqu'une action apparaît ou disparaît.
  const availableIDs = useSessionStore(availableActionIDs);
  useAppStore(availableActionIDs);
  // L'historique est lu une fois à l'ouverture : l'ordre ne change pas sous les yeux.
  const [recentIDs] = useState(loadRecentActions);

  const order = useSessionStore((state) => state.order);
  const sessionsByID = useSessionStore((state) => state.sessions);
  const activeID = useSessionStore((state) => state.activeID);
  const busy = useSessionStore((state) => state.busy);

  const directory = useAppStore((state) => state.directory);
  const recentDirectories = useAppStore((state) => state.recentDirectories);
  const projects = useAppStore((state) => state.projects);
  const themeID = useAppStore((state) => state.themeID);
  const catalog = useAppStore((state) => state.catalog);
  const draft = useAppStore((state) => state.draft);

  const actions = useMemo(() => {
    const available = new Set(availableIDs.split('\n'));
    return indexEntries(APP_ACTIONS.filter((action) => available.has(action.id)).map(actionEntry));
  }, [availableIDs]);

  const recent = useMemo(() => {
    const byID = new Map(actions.map((item) => [item.entry.id, item]));
    return recentIDs.flatMap((id) => byID.get(`action:${id}`) ?? []);
  }, [actions, recentIDs]);

  const sessionEntries = useMemo(() => {
    const entries: PaletteEntry[] = [];
    for (const id of order.slice(0, SESSIONS_LIMIT)) {
      const session = sessionsByID[id];
      if (session) entries.push(sessionEntry(session, { active: id === activeID, busy: busy[id] === true }));
    }
    return indexEntries(entries);
  }, [order, sessionsByID, activeID, busy]);

  const projectEntries = useMemo(
    () =>
      indexEntries(
        knownDirectories({ directory, recentDirectories, projects }).map((path) => projectEntry(path, samePath(path, directory))),
      ),
    [directory, recentDirectories, projects],
  );

  const themes = useMemo(() => indexEntries(THEMES.map((theme) => themeEntry(theme, theme.id === themeID))), [themeID]);

  const active = activeID ? sessionsByID[activeID] : undefined;
  // Avec une conversation ouverte, c'est son modèle et son agent qu'on change ; sinon ceux de la prochaine.
  const modelRef = active ? active.model : draft.model;
  const agentID = active ? active.agent : draft.agent;

  const models = useMemo(() => {
    const current = modelRef ?? catalog.defaultModel;
    return indexEntries(uniqueByID(catalog.models.map((model) => modelEntry(model, isSameModel(model, current)))));
  }, [catalog.models, catalog.defaultModel, modelRef]);

  const agents = useMemo(
    () => indexEntries(uniqueByID(catalog.agents.map((agent) => agentEntry(agent, agent.id === agentID)))),
    [catalog.agents, agentID],
  );

  return useMemo(
    () => ({ recent, actions, sessions: sessionEntries, projects: projectEntries, themes, models, agents }),
    [recent, actions, sessionEntries, projectEntries, themes, models, agents],
  );
}
