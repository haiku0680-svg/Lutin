/**
 * Registre des actions globales de l'app. Une seule source pour les raccourcis clavier
 * (coque), la palette de commandes et la page des raccourcis dans les réglages.
 */
import {
  Archive,
  Columns2,
  FileSearch,
  Flag,
  FolderOpen,
  FolderTree,
  GitCompareArrows,
  Globe,
  LayoutDashboard,
  MessagesSquare,
  Puzzle,
  Mic,
  PanelLeft,
  Pause,
  Play,
  Palette,
  PenLine,
  RotateCw,
  Search,
  Settings,
  Square,
  SquarePen,
  SquareTerminal,
  Volume2,
  type LucideIcon,
} from 'lucide-react';
import { openBrowser } from '@/features/browser/browser-store';
import { DICTATION_SHORTCUT, toggleDictation } from '@/features/composer/dictation-store';
import { runGoalCommand } from '@/features/goals/goal-commands';
import type { GoalCommand } from '@/features/goals/goal-model';
import { useGoalStore } from '@/features/goals/goal-store';
import { finalAnswer } from '@/features/voice/turn-answer';
import { useVoiceStore } from '@/features/voice/voice-store';
import { dictationAvailable, isDesktop, pickDirectory } from '@/platform/backend';
import { useAppStore } from '@/state/app-store';
import { restartApp } from '@/state/boot';
import { useSessionStore } from '@/state/session-store';
import { THEMES } from '@/state/theme';

export type ActionGroup = 'Conversation' | 'Affichage' | 'Atelier' | 'Projet' | 'Application';

export interface AppAction {
  id: string;
  title: string;
  group: ActionGroup;
  icon: LucideIcon;
  /** Raccourci clavier global, au format de `lib/hotkeys` (ex. `Mod+K`). */
  keys?: string;
  /** Mots supplémentaires pour la recherche dans la palette. */
  keywords?: string;
  /** Renvoie faux quand l'action n'a pas de sens dans l'état courant. */
  available?: () => boolean;
  run: () => void | Promise<void>;
}

const app = () => useAppStore.getState();
const sessions = () => useSessionStore.getState();

/** Revient à l'écran « nouvelle conversation » et place le curseur dans le compositeur. */
export function startNewConversation(): void {
  sessions().select(null);
  app().setView('chat');
  app().insertInComposer('');
}

/**
 * Lit à voix haute la dernière réponse de la conversation ouverte, ou arrête la lecture en
 * cours. Une seule touche pour les deux : on n'a jamais besoin de lancer une lecture par-dessus une autre.
 */
export function toggleReading(): void {
  const voice = useVoiceStore.getState();
  if (voice.stop()) return;
  const id = sessions().activeID;
  const answer = id ? finalAnswer(sessions().threads[id]?.messages ?? []) : null;
  if (!answer) {
    app().toast('info', 'Rien à lire', 'La conversation ouverte n’a pas encore de réponse de l’agent.');
    return;
  }
  voice.speak(answer.text, { key: answer.key, title: 'Lecture de la réponse' });
}

/** Ouvre le sélecteur de dossier natif et bascule sur le projet choisi. */
export async function openProjectFolder(): Promise<void> {
  const directory = await pickDirectory();
  if (!directory) return;
  app().setDirectory(directory);
  startNewConversation();
}

function activeGoal() {
  const id = sessions().activeID;
  return id ? useGoalStore.getState().goals[id] : undefined;
}

function goalAction(name: GoalCommand): Promise<void> {
  app().setView('chat');
  return runGoalCommand({ name, argument: '' }, sessions().activeID, app().directory);
}

export const APP_ACTIONS: readonly AppAction[] = [
  {
    id: 'session.new',
    title: 'Nouvelle conversation',
    group: 'Conversation',
    icon: SquarePen,
    keys: 'Mod+N',
    keywords: 'créer session chat',
    run: startNewConversation,
  },
  {
    id: 'goal.edit',
    title: 'Ouvrir l’objectif',
    group: 'Conversation',
    icon: Flag,
    keywords: '/goal /status autonomie projet',
    available: () => sessions().activeID !== null || app().directory !== null,
    run: () => goalAction('goal'),
  },
  {
    id: 'goal.pause',
    title: 'Mettre l’objectif en pause',
    group: 'Conversation',
    icon: Pause,
    keywords: '/pause stop',
    available: () => activeGoal()?.status === 'running' || !!activeGoal()?.pendingId,
    run: () => goalAction('pause'),
  },
  {
    id: 'goal.resume',
    title: 'Lancer ou reprendre l’objectif',
    group: 'Conversation',
    icon: Play,
    keywords: '/resume reprendre',
    available: () => ['ready', 'paused'].includes(activeGoal()?.status ?? ''),
    run: () => goalAction('resume'),
  },
  {
    id: 'goal.verify',
    title: 'Vérifier l’objectif',
    group: 'Conversation',
    icon: RotateCw,
    keywords: '/verify tests contrôle',
    available: () => ['review', 'done', 'paused'].includes(activeGoal()?.status ?? ''),
    run: () => goalAction('verify'),
  },
  {
    id: 'composer.focus',
    title: 'Écrire un message',
    group: 'Conversation',
    icon: PenLine,
    keys: 'Mod+L',
    keywords: 'compositeur saisie focus',
    run: () => app().insertInComposer(''),
  },
  {
    id: 'composer.dictate',
    title: 'Dicter un message (démarrer ou terminer)',
    group: 'Conversation',
    icon: Mic,
    // Ctrl+Maj+M : libre dans Lutin, et il remonte même depuis le terminal intégré (Maj).
    keys: DICTATION_SHORTCUT,
    keywords: 'micro voix parler dictée reconnaissance vocale whisper transcription',
    // Sans projet ni conversation, pas de champ où écrire.
    available: () => dictationAvailable() && (app().directory !== null || sessions().activeID !== null),
    run: toggleDictation,
  },
  {
    id: 'session.interrupt',
    title: 'Interrompre l’agent',
    group: 'Conversation',
    icon: Square,
    keywords: 'stop arrêter annuler',
    available: () => {
      const id = sessions().activeID;
      return id !== null && sessions().busy[id] === true;
    },
    run: async () => {
      const id = sessions().activeID;
      if (id) await sessions().interrupt(id);
    },
  },
  {
    id: 'session.compact',
    title: 'Compacter le contexte',
    group: 'Conversation',
    icon: Archive,
    keywords: 'résumer mémoire tokens',
    available: () => sessions().activeID !== null,
    run: async () => {
      const id = sessions().activeID;
      if (id) await sessions().compact(id);
    },
  },
  {
    id: 'voice.toggle',
    title: 'Lire / arrêter la lecture',
    group: 'Conversation',
    icon: Volume2,
    keys: 'Mod+Shift+S',
    keywords: 'voix parler synthèse vocale lire à voix haute stop',
    available: () => {
      const voice = useVoiceStore.getState();
      return voice.support === 'ready' && (voice.reading !== null || sessions().activeID !== null);
    },
    run: toggleReading,
  },
  {
    id: 'palette.open',
    title: 'Palette de commandes',
    group: 'Application',
    icon: Search,
    keys: 'Mod+K',
    keywords: 'rechercher commande',
    run: () => app().setPaletteOpen(!app().paletteOpen),
  },
  {
    id: 'project.open',
    title: 'Ouvrir un dossier…',
    group: 'Projet',
    icon: FolderOpen,
    keys: 'Mod+O',
    keywords: 'projet répertoire changer',
    run: openProjectFolder,
  },
  {
    id: 'view.chat',
    title: 'Aller aux conversations',
    group: 'Affichage',
    icon: MessagesSquare,
    keys: 'Mod+1',
    run: () => app().setView('chat'),
  },
  {
    id: 'view.dashboard',
    title: 'Aller au tableau de bord',
    group: 'Affichage',
    icon: LayoutDashboard,
    keys: 'Mod+2',
    keywords: 'statistiques tokens coût usage',
    run: () => app().setView('dashboard'),
  },
  {
    id: 'view.extensions',
    title: 'Explorer les extensions et intégrations',
    group: 'Affichage',
    icon: Puzzle,
    keys: 'Mod+3',
    keywords: 'marketplace plugin skill compétence MCP navigateur outils',
    run: () => app().setView('extensions'),
  },
  {
    id: 'view.settings',
    title: 'Aller aux réglages',
    group: 'Affichage',
    icon: Settings,
    keys: 'Mod+,',
    keywords: 'préférences options thèmes',
    run: () => app().setView('settings'),
  },
  {
    id: 'sidebar.toggle',
    title: 'Afficher ou masquer la liste des conversations',
    group: 'Affichage',
    icon: PanelLeft,
    keys: 'Mod+B',
    keywords: 'barre latérale',
    run: () => {
      app().setView('chat');
      app().toggleSidebar();
    },
  },
  {
    id: 'theme.next',
    title: 'Thème suivant',
    group: 'Affichage',
    icon: Palette,
    keys: 'Mod+Shift+L',
    keywords: 'couleurs apparence',
    run: () => {
      const index = THEMES.findIndex((theme) => theme.id === app().themeID);
      const next = THEMES[(index + 1) % THEMES.length] ?? THEMES[0];
      app().setTheme(next.id);
    },
  },
  {
    id: 'workbench.toggle',
    title: 'Afficher ou masquer l’atelier',
    group: 'Atelier',
    icon: Columns2,
    keys: 'Mod+J',
    keywords: 'panneau droite',
    run: () => {
      app().setView('chat');
      app().toggleWorkbench();
    },
  },
  {
    id: 'workbench.diff',
    title: 'Atelier : modifications',
    group: 'Atelier',
    icon: GitCompareArrows,
    keys: 'Mod+Shift+D',
    keywords: 'diff changements git',
    run: () => app().openWorkbench('diff'),
  },
  {
    id: 'workbench.files',
    title: 'Atelier : fichiers',
    group: 'Atelier',
    icon: FolderTree,
    keys: 'Mod+Shift+E',
    keywords: 'explorateur arbre',
    run: () => app().openWorkbench('files'),
  },
  {
    id: 'workbench.browser',
    title: 'Ouvrir le navigateur',
    group: 'Atelier',
    icon: Globe,
    keywords: 'web URL browser /browse',
    available: isDesktop,
    run: () => openBrowser(),
  },
  {
    id: 'workbench.analysis',
    title: 'Reverse engineering : inspecter un fichier local',
    group: 'Atelier',
    icon: FileSearch,
    keys: 'Mod+Shift+R',
    keywords: '/reverse /analyse binaire statique lecture seule PE ELF SHA-256 chaînes hexadécimal',
    run: () => app().openWorkbench('analysis'),
  },
  {
    id: 'workbench.terminal',
    title: 'Atelier : terminal',
    group: 'Atelier',
    icon: SquareTerminal,
    keys: 'Mod+Shift+T',
    keywords: 'shell console',
    run: () => app().openWorkbench('terminal'),
  },
  {
    id: 'app.restart',
    title: 'Redémarrer le serveur OpenCode',
    group: 'Application',
    icon: RotateCw,
    keywords: 'relancer reconnecter',
    run: restartApp,
  },
];

/** Exécute une action ; un échec est notifié à l'utilisateur au lieu de se perdre. */
export function runAction(action: AppAction): void {
  try {
    const result = action.run();
    if (result instanceof Promise) {
      result.catch((error: unknown) => app().reportError(`« ${action.title} » a échoué`, error));
    }
  } catch (error) {
    app().reportError(`« ${action.title} » a échoué`, error);
  }
}

export function isActionAvailable(action: AppAction): boolean {
  return action.available ? action.available() : true;
}
