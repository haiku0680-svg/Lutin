import { STATUS_LABELS, type FileStatus } from '@/features/diff/file-diffs';
import { formatInteger, plural } from '@/lib/format';
import { basename, dirname, normalizePath } from '@/lib/path';

/** Pastille carrée de l'état d'un fichier : une lettre dans la couleur de son sens. */
export function StatusTile({ status }: { status: FileStatus }) {
  const { letter, label } = STATUS_LABELS[status];
  return (
    <span className="diff-status" data-status={status} title={`Fichier ${label}`} aria-hidden="true">
      {letter}
    </span>
  );
}

/**
 * Chemin d'un fichier : dossier atténué, nom en évidence. Faute de place, c'est le dossier
 * qui cède (voir `diff.css`), si bien que la coupe tombe au milieu du chemin.
 */
export function FilePath({ path }: { path: string }) {
  const normalized = normalizePath(path);
  const directory = dirname(normalized);
  return (
    <span className="diff-path">
      {directory ? <span className="diff-path-dir">{directory}/</span> : null}
      <span className="diff-path-name">{basename(normalized)}</span>
    </span>
  );
}

interface LineCountsProps {
  additions: number;
  deletions: number;
  className?: string;
}

/** Compteurs « +12 −3 » aux couleurs du diff. Rien si le fichier n'a pas de ligne modifiée. */
export function LineCounts({ additions, deletions, className }: LineCountsProps) {
  if (additions === 0 && deletions === 0) return null;
  return (
    <span className={className ? `diff-counts ${className}` : 'diff-counts'} aria-hidden="true">
      {additions > 0 ? <span className="diff-plus">+{formatInteger(additions)}</span> : null}
      {deletions > 0 ? (
        <span className="diff-minus">
          {'−'}
          {formatInteger(deletions)}
        </span>
      ) : null}
    </span>
  );
}

/** Les mêmes compteurs, en toutes lettres, pour les lecteurs d'écran. */
export function countsLabel(additions: number, deletions: number): string {
  const parts: string[] = [];
  if (additions > 0) parts.push(plural(additions, 'ligne ajoutée', 'lignes ajoutées'));
  if (deletions > 0) parts.push(plural(deletions, 'ligne supprimée', 'lignes supprimées'));
  return parts.join(', ');
}
