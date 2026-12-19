import { ChevronsUpDown, Folder, FolderOpen } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { basename, dirname, samePath, shortenPath } from '@/lib/path';
import { openProjectFolder, runAction, startNewConversation, APP_ACTIONS } from '@/state/actions';
import { knownDirectories, useAppStore } from '@/state/app-store';
import { Menu, type MenuEntry } from '@/ui/menu';

const MAX_LISTED = 12;

/** Sélecteur du dossier de projet courant : projets récents, puis « Ouvrir un dossier… ». */
export function ProjectPicker() {
  const directory = useAppStore((state) => state.directory);
  const recentDirectories = useAppStore((state) => state.recentDirectories);
  const projects = useAppStore((state) => state.projects);
  const setDirectory = useAppStore((state) => state.setDirectory);
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);

  const items = useMemo((): MenuEntry[] => {
    const known = knownDirectories({ directory, recentDirectories, projects }).slice(0, MAX_LISTED);
    const entries: MenuEntry[] = [];
    if (known.length > 0) entries.push({ type: 'heading', id: 'heading', label: 'Projets' });
    for (const path of known) {
      entries.push({
        id: path,
        label: basename(path),
        hint: shortenPath(dirname(path), 34),
        icon: <Folder />,
        checked: samePath(path, directory),
        onSelect: () => {
          if (samePath(path, directory)) return;
          setDirectory(path);
          startNewConversation();
        },
      });
    }
    if (known.length > 0) entries.push({ type: 'separator', id: 'separator' });
    const openAction = APP_ACTIONS.find((action) => action.id === 'project.open');
    entries.push({
      id: 'open',
      label: 'Ouvrir un dossier…',
      icon: <FolderOpen />,
      shortcut: openAction?.keys,
      onSelect: () => {
        if (openAction) runAction(openAction);
        else void openProjectFolder();
      },
    });
    return entries;
  }, [directory, recentDirectories, projects, setDirectory]);

  return (
    <>
      <button
        ref={anchor}
        type="button"
        className="shell-project"
        aria-haspopup="menu"
        aria-expanded={open}
        title={directory ?? 'Aucun dossier ouvert'}
        onClick={() => setOpen((value) => !value)}
      >
        <Folder aria-hidden="true" />
        <span className="truncate">{directory ? basename(directory) : 'Choisir un projet'}</span>
        <ChevronsUpDown aria-hidden="true" className="shell-project-chevron" />
      </button>
      <Menu open={open} onClose={() => setOpen(false)} anchor={anchor} items={items} label="Projet courant" />
    </>
  );
}
