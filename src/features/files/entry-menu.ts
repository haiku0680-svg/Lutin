/**
 * Entrées des menus contextuels de l'onglet Fichiers : celui d'une ligne de l'arbre et
 * celui d'un onglet de l'aperçu.
 */
import { copyText, mentionFile, revealInExplorer } from '@/features/files/file-actions';
import { nativePath } from '@/features/files/file-paths';
import { isDesktop } from '@/platform/backend';
import { useAppStore } from '@/state/app-store';
import type { MenuEntry } from '@/ui/menu';

interface EntryMenuContext {
  directory: string;
  /** Chemin de l'entrée, relatif au projet. */
  path: string;
  type: 'file' | 'directory';
  expanded: boolean;
  /** Entrée supprimée, reconstituée d'après git : elle n'existe plus sur le disque. */
  ghost: boolean;
  onOpen: (path: string) => void;
  onToggle: (path: string) => void;
}

function copyEntries(directory: string, path: string): MenuEntry[] {
  return [
    { id: 'copy', label: 'Copier le chemin', onSelect: () => copyText(path, 'Chemin copié') },
    {
      id: 'copy-absolute',
      label: 'Copier le chemin absolu',
      onSelect: () => copyText(nativePath(directory, path), 'Chemin absolu copié'),
    },
  ];
}

/** Menu d'une ligne de l'arbre. */
export function entryMenu({ directory, path, type, expanded, ghost, onOpen, onToggle }: EntryMenuContext): MenuEntry[] {
  const items: MenuEntry[] = [];
  if (type === 'directory') items.push({ id: 'toggle', label: expanded ? 'Replier' : 'Déplier', onSelect: () => onToggle(path) });
  else if (!ghost) items.push({ id: 'open', label: 'Ouvrir', onSelect: () => onOpen(path) });
  if (ghost) {
    items.push({ id: 'diff', label: 'Voir les modifications', onSelect: () => useAppStore.getState().openWorkbench('diff') });
  } else if (type === 'file') {
    items.push({ id: 'mention', label: 'Mentionner dans le message', onSelect: () => mentionFile(path) });
  }
  items.push({ type: 'separator', id: 'separator-copy' }, ...copyEntries(directory, path));
  if (isDesktop() && !ghost) {
    items.push(
      { type: 'separator', id: 'separator-reveal' },
      { id: 'reveal', label: 'Afficher dans l’explorateur', onSelect: () => revealInExplorer(directory, path) },
    );
  }
  return items;
}

interface TabMenuContext {
  directory: string;
  path: string;
  /** Nombre d'onglets ouverts. */
  count: number;
  onClose: (path: string) => void;
  onCloseOthers: (path: string) => void;
  onCloseAll: () => void;
  onReveal: (path: string) => void;
}

/** Menu d'un onglet de l'aperçu. */
export function tabMenu({ directory, path, count, onClose, onCloseOthers, onCloseAll, onReveal }: TabMenuContext): MenuEntry[] {
  return [
    { id: 'close', label: 'Fermer', shortcut: 'Delete', onSelect: () => onClose(path) },
    { id: 'close-others', label: 'Fermer les autres', disabled: count < 2, onSelect: () => onCloseOthers(path) },
    { id: 'close-all', label: 'Tout fermer', onSelect: onCloseAll },
    { type: 'separator', id: 'separator-reveal' },
    { id: 'reveal', label: 'Montrer dans l’arbre', onSelect: () => onReveal(path) },
    { id: 'mention', label: 'Mentionner dans le message', onSelect: () => mentionFile(path) },
    { type: 'separator', id: 'separator-copy' },
    ...copyEntries(directory, path),
  ];
}
