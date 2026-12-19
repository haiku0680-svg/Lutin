import { cx } from '@/lib/cx';
import { basename, dirname, normalizePath } from '@/lib/path';
import { useAppStore } from '@/state/app-store';

interface FileLinkProps {
  /** Chemin tel que l'outil l'a donné (absolu, ou relatif au dossier courant) : c'est lui qu'on ouvre. */
  path: string;
  /** Chemin affiché ; par défaut `path`. */
  label?: string;
  /** Ligne à laquelle ouvrir le fichier. */
  line?: number;
  tabIndex?: number;
  className?: string;
}

/**
 * Chemin de fichier cliquable : l'ouvre dans l'onglet Fichiers de l'atelier. Le dossier
 * s'efface avant le nom quand la place manque, parce que c'est le nom qu'on cherche des yeux.
 */
export function FileLink({ path, label, line, tabIndex, className }: FileLinkProps) {
  const shown = normalizePath(label ?? path);
  const directory = dirname(shown);
  const where = line === undefined ? shown : `${shown}, ligne ${line}`;
  return (
    <button
      type="button"
      className={cx('thread-file', className)}
      tabIndex={tabIndex}
      title={`Ouvrir ${where}`}
      aria-label={`Ouvrir le fichier ${where}`}
      onClick={() => useAppStore.getState().openFile(path, line)}
    >
      {directory ? <span className="thread-file-dir">{directory}/</span> : null}
      <span className="thread-file-name">{basename(shown)}</span>
    </button>
  );
}
