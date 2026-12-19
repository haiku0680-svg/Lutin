import { X } from 'lucide-react';
import { useEffect, useRef, type KeyboardEvent } from 'react';
import { FileIcon } from '@/features/files/file-icon';
import { fileStatus, GIT_LABELS, type GitIndex } from '@/features/files/git-index';
import type { TabLabel } from '@/features/files/open-tabs';
import { tabIDs } from '@/ui/tabs';

/** Préfixe des identifiants DOM des onglets de l'aperçu et de leurs panneaux. */
const ID_PREFIX = 'files-preview';

/** Identifiants DOM de l'onglet d'un fichier et de son panneau. */
export function previewIDs(path: string): { tab: string; panel: string } {
  // Un chemin contient des caractères (espaces…) qu'un identifiant ne doit pas porter.
  return tabIDs(ID_PREFIX, encodeURIComponent(path));
}

interface PreviewTabsProps {
  labels: readonly TabLabel[];
  active: string | null;
  git: GitIndex;
  onSelect: (path: string) => void;
  onClose: (path: string) => void;
  onMenu: (path: string, point: { x: number; y: number }) => void;
}

/**
 * Onglets des derniers fichiers ouverts. Flèches pour passer de l'un à l'autre, Suppr ou un
 * clic du milieu pour fermer ; la bande défile quand les onglets ne tiennent pas.
 */
export function PreviewTabs({ labels, active, git, onSelect, onClose, onMenu }: PreviewTabsProps) {
  const listRef = useRef<HTMLDivElement>(null);
  /** L'onglet qui avait le focus vient d'être fermé au clavier : le suivant doit le reprendre. */
  const refocus = useRef(false);

  useEffect(() => {
    const selected = listRef.current?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!selected) return;
    selected.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    if (refocus.current) selected.focus();
    refocus.current = false;
  }, [active, labels]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const tabs = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]'));
    const current = tabs.indexOf(document.activeElement as HTMLElement);
    const label = labels[current];
    if (!label) return;
    if (event.key === 'Delete') {
      event.preventDefault();
      refocus.current = true;
      onClose(label.path);
      return;
    }
    let next: number | null = null;
    if (event.key === 'ArrowRight') next = (current + 1) % tabs.length;
    else if (event.key === 'ArrowLeft') next = (current - 1 + tabs.length) % tabs.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = tabs.length - 1;
    const target = next === null ? undefined : labels[next];
    if (next === null || !target) return;
    event.preventDefault();
    tabs[next]?.focus();
    onSelect(target.path);
  };

  return (
    <div
      ref={listRef}
      className="files-tabs"
      role="tablist"
      aria-label="Fichiers ouverts"
      onKeyDown={onKeyDown}
      // La molette verticale fait défiler la bande, qui n'a pas de barre de défilement visible.
      onWheel={(event) => {
        if (event.deltaX === 0) event.currentTarget.scrollLeft += event.deltaY;
      }}
    >
      {labels.map((label) => {
        const ids = previewIDs(label.path);
        const selected = label.path === active;
        const status = fileStatus(git, label.path);
        return (
          <button
            key={label.path}
            id={ids.tab}
            type="button"
            role="tab"
            className="files-tab"
            data-git={status}
            aria-selected={selected}
            aria-controls={ids.panel}
            aria-keyshortcuts="Delete"
            tabIndex={selected ? 0 : -1}
            title={status ? `${label.path} (${GIT_LABELS[status]})` : label.path}
            onClick={() => onSelect(label.path)}
            onMouseDown={(event) => {
              // Le clic du milieu ferme l'onglet : il ne doit pas lancer le défilement automatique.
              if (event.button === 1) event.preventDefault();
            }}
            onAuxClick={(event) => {
              if (event.button === 1) onClose(label.path);
            }}
            onContextMenu={(event) => {
              event.preventDefault();
              const box = event.currentTarget.getBoundingClientRect();
              const inside = event.clientX >= box.left && event.clientX <= box.right && event.clientY >= box.top && event.clientY <= box.bottom;
              // Ouvert au clavier, le menu s'ancre sous l'onglet.
              onMenu(label.path, inside ? { x: event.clientX, y: event.clientY } : { x: box.left, y: box.bottom });
            }}
          >
            <FileIcon path={label.path} type="file" />
            <span className="files-tab-name">{label.name}</span>
            {label.hint ? <span className="files-tab-hint">{label.hint}</span> : null}
            <span
              className="files-tab-close"
              aria-hidden="true"
              title="Fermer (Suppr)"
              onClick={(event) => {
                event.stopPropagation();
                onClose(label.path);
              }}
            >
              <X />
            </span>
          </button>
        );
      })}
    </div>
  );
}
