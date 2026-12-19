import { useMemo, useState } from 'react';
import type { DiffLine, FileDiff } from '@/features/chat/diff-lines';
import { FileLink } from '@/features/chat/file-link';
import { ShowMore } from '@/features/chat/show-more';
import { formatInteger } from '@/lib/format';
import { highlightLines, languageForPath } from '@/lib/highlight';
import { relativeTo } from '@/lib/path';

/** Ligne prête à afficher : une ligne de diff colorée, ou la séparation entre deux blocs. */
type Row = { kind: 'gap'; key: string; label: string | null } | { kind: 'line'; key: string; line: DiffLine; html: string };

const SIGNS = { add: '+', del: '−', context: ' ' } as const;
const STATUS_LABELS: Record<FileDiff['status'], string | null> = {
  added: 'nouveau fichier',
  deleted: 'fichier supprimé',
  modified: null,
};

/** Marge au-delà de la limite en deçà de laquelle on montre tout plutôt que de couper. */
const SLACK = 6;

/**
 * Aplatit les blocs en lignes affichables, colorées selon le langage du fichier. L'ancienne
 * et la nouvelle version sont colorées séparément : une ligne retirée appartient au texte
 * d'avant, et la mêler au texte d'après fausserait la coloration des lignes voisines.
 */
function buildRows(diff: FileDiff, limit: number): { rows: Row[]; total: number } {
  const lines = diff.hunks.flatMap((hunk) => hunk.lines);
  const total = lines.length;
  const budget = total <= limit + SLACK ? total : limit;
  const language = languageForPath(diff.movedTo ?? diff.path);
  const shown = lines.slice(0, budget);
  const newer = highlightLines(shown.filter((line) => line.kind !== 'del').map((line) => line.text).join('\n'), language);
  const older = highlightLines(shown.filter((line) => line.kind !== 'add').map((line) => line.text).join('\n'), language);

  const rows: Row[] = [];
  let count = 0;
  let newIndex = 0;
  let oldIndex = 0;
  diff.hunks.forEach((hunk, hunkIndex) => {
    if (count >= budget) return;
    if (hunkIndex > 0 || hunk.label !== null) rows.push({ kind: 'gap', key: `gap:${hunkIndex}`, label: hunk.label });
    for (const line of hunk.lines) {
      if (count >= budget) break;
      const html = line.kind === 'del' ? older[oldIndex] : newer[newIndex];
      if (line.kind !== 'del') newIndex += 1;
      if (line.kind !== 'add') oldIndex += 1;
      rows.push({ kind: 'line', key: `line:${count}`, line, html: html ?? '' });
      count += 1;
    }
  });
  return { rows, total };
}

interface DiffViewProps {
  diff: FileDiff;
  /** Dossier de la conversation, pour afficher des chemins relatifs. */
  directory: string | null;
  /** Lignes montrées avant « Afficher tout ». */
  maxLines?: number;
}

/** Diff coloré d'un fichier : en-tête (chemin, statut, compte), puis les lignes. */
export function DiffView({ diff, directory, maxLines = 40 }: DiffViewProps) {
  const [expanded, setExpanded] = useState(false);
  const { rows, total } = useMemo(
    () => buildRows(diff, expanded ? Number.POSITIVE_INFINITY : maxLines),
    [diff, expanded, maxLines],
  );
  const shownLines = rows.filter((row) => row.kind === 'line').length;
  const hidden = total - shownLines;
  const status = STATUS_LABELS[diff.status];
  const target = diff.movedTo ?? diff.path;

  return (
    <section className="thread-diff" aria-label={`Modifications de ${relativeTo(directory, target)}`}>
      <header className="thread-diff-head">
        <FileLink path={target} label={relativeTo(directory, target)} />
        {diff.movedTo ? <span className="thread-diff-status">déplacé depuis {relativeTo(directory, diff.path)}</span> : null}
        {status ? <span className="thread-diff-status">{status}</span> : null}
        <span className="thread-diff-stats num">
          {diff.additions > 0 ? <span className="thread-add">+{formatInteger(diff.additions)}</span> : null}
          {diff.deletions > 0 ? <span className="thread-del">−{formatInteger(diff.deletions)}</span> : null}
        </span>
      </header>
      {rows.length > 0 ? (
        <div className="thread-diff-body thread-hscroll" tabIndex={0} role="group" aria-label="Lignes modifiées">
          <div className="thread-diff-rows" data-numbered={diff.numbered || undefined}>
            {rows.map((row) =>
              row.kind === 'gap' ? (
                <div key={row.key} className="thread-diff-gap">
                  {row.label ?? '⋯'}
                </div>
              ) : (
                <div key={row.key} className="thread-diff-row" data-kind={row.line.kind}>
                  {diff.numbered ? (
                    <>
                      <span className="thread-diff-no num" aria-hidden="true">
                        {row.line.oldNumber ?? ''}
                      </span>
                      <span className="thread-diff-no num" aria-hidden="true">
                        {row.line.newNumber ?? ''}
                      </span>
                    </>
                  ) : null}
                  <span className="thread-diff-sign">{SIGNS[row.line.kind]}</span>
                  {/* `highlightLines` ne renvoie que du texte échappé et des <span class="hljs-…">. */}
                  <code className="thread-diff-text hljs selectable" dangerouslySetInnerHTML={{ __html: row.html }} />
                </div>
              ),
            )}
          </div>
        </div>
      ) : (
        <p className="thread-quiet">
          {diff.status === 'deleted' ? 'Le fichier a été supprimé.' : 'Le détail des lignes n’est pas disponible.'}
        </p>
      )}
      {hidden > 0 || expanded ? (
        <ShowMore expanded={expanded} hidden={hidden} onToggle={() => setExpanded((value) => !value)} />
      ) : null}
    </section>
  );
}
