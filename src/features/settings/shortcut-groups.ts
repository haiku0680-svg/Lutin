/**
 * Raccourcis clavier tels que les réglages les présentent, groupe par groupe. Logique pure :
 * le registre des actions est reçu en paramètre, pour ne pas dépendre de l'état de l'app.
 */
import type { ActionGroup, AppAction } from '@/state/actions';

export interface ShortcutRow {
  id: string;
  title: string;
  /** Raccourci au format de `lib/hotkeys` : `Mod+Shift+K`. */
  keys: string;
  /** Condition dans laquelle la touche agit, quand ce n'est pas partout. */
  note?: string;
}

export interface ShortcutGroup {
  id: string;
  title: string;
  rows: ShortcutRow[];
}

/** Ordre de lecture des groupes : de ce qu'on fait le plus souvent à ce qu'on fait rarement. */
const GROUP_ORDER: readonly ActionGroup[] = ['Conversation', 'Affichage', 'Atelier', 'Projet', 'Application'];

type ShortcutSource = Pick<AppAction, 'id' | 'title' | 'group' | 'keys'>;

/**
 * Range par groupe les actions qui ont un raccourci. Les actions gardent l'ordre du
 * registre ; un groupe inconnu de `GROUP_ORDER` (ajouté plus tard) passe à la fin plutôt
 * que de disparaître.
 */
export function groupShortcuts(actions: readonly ShortcutSource[]): ShortcutGroup[] {
  const groups = new Map<string, ShortcutGroup>();
  for (const title of GROUP_ORDER) groups.set(title, { id: title, title, rows: [] });
  for (const action of actions) {
    const keys = action.keys?.trim();
    if (!keys) continue;
    let group = groups.get(action.group);
    if (!group) {
      group = { id: action.group, title: action.group, rows: [] };
      groups.set(action.group, group);
    }
    group.rows.push({ id: action.id, title: action.title, keys });
  }
  return [...groups.values()].filter((group) => group.rows.length > 0);
}

/**
 * Touches du compositeur. Elles ne figurent pas au registre des actions : elles n'agissent
 * que dans le champ de message, et trois d'entre elles sont des caractères que l'on tape.
 */
export const COMPOSER_SHORTCUTS: ShortcutGroup = {
  id: 'composer',
  title: 'Champ de message',
  rows: [
    { id: 'composer.send', title: 'Envoyer le message', keys: 'Enter' },
    { id: 'composer.newline', title: 'Aller à la ligne', keys: 'Shift+Enter' },
    { id: 'composer.command', title: 'Lancer une commande', keys: '/', note: 'en début de message' },
    { id: 'composer.mention', title: 'Mentionner un fichier ou un agent', keys: '@' },
    { id: 'composer.shell', title: 'Exécuter une commande shell', keys: '!', note: 'en début de message' },
  ],
};

export function countShortcuts(groups: readonly ShortcutGroup[]): number {
  return groups.reduce((total, group) => total + group.rows.length, 0);
}
