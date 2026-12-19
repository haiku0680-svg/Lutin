import { useState, type KeyboardEvent } from 'react';
import { countsLabel, FilePath, LineCounts, StatusTile } from '@/features/diff/diff-file-label';
import { STATUS_LABELS, type DiffFile } from '@/features/diff/file-diffs';
import { normalizePath } from '@/lib/path';

interface DiffIndexProps {
  files: readonly DiffFile[];
  /** Fichier en haut de la zone de lecture. */
  current: string | null;
  onJump: (path: string) => void;
}

/**
 * Liste compacte des fichiers modifiés, pour sauter de l'un à l'autre. Un seul arrêt de
 * tabulation : les flèches parcourent la liste, Entrée saute au fichier.
 */
export function DiffIndex({ files, current, onJump }: DiffIndexProps) {
  const [focused, setFocused] = useState<string | null>(null);
  // Le fichier « tabulable » est le dernier visité, sinon celui en cours de lecture.
  const paths = files.map((file) => file.path);
  const tabbable = [focused, current].find((path) => path !== null && paths.includes(path)) ?? paths[0];

  const onKeyDown = (event: KeyboardEvent<HTMLUListElement>): void => {
    const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button'));
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    let next: number | null = null;
    if (event.key === 'ArrowDown') next = Math.min(buttons.length - 1, index + 1);
    else if (event.key === 'ArrowUp') next = Math.max(0, index - 1);
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = buttons.length - 1;
    if (next === null) return;
    event.preventDefault();
    buttons[next]?.focus();
  };

  return (
    <nav className="diff-index" aria-label="Fichiers modifiés">
      <ul className="diff-index-list scroll-y" onKeyDown={onKeyDown}>
        {files.map((file) => {
          const counts = countsLabel(file.additions, file.deletions);
          return (
            <li key={file.path}>
              <button
                type="button"
                className="diff-index-item"
                aria-current={file.path === current ? 'true' : undefined}
                tabIndex={file.path === tabbable ? 0 : -1}
                title={normalizePath(file.path)}
                onFocus={() => setFocused(file.path)}
                onClick={() => onJump(file.path)}
              >
                <StatusTile status={file.status} />
                <FilePath path={file.path} />
                <span className="sr-only">
                  , {STATUS_LABELS[file.status].label}
                  {counts ? `, ${counts}` : ''}
                </span>
                <LineCounts additions={file.additions} deletions={file.deletions} />
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
