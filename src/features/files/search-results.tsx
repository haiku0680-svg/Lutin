import { SearchX } from 'lucide-react';
import { memo, useEffect, useMemo } from 'react';
import type { FsEntry } from '@/api/types';
import { FileIcon } from '@/features/files/file-icon';
import { entryStatus, GIT_LABELS, GIT_LETTERS, type GitIndex, type GitStatus } from '@/features/files/git-index';
import { matchRanges, sliceRanges, splitByRanges, type Range } from '@/features/files/search-match';
import type { FileSearch } from '@/features/files/use-file-search';
import { Scanner } from '@/features/lutin/scanner';
import { formatInteger, plural } from '@/lib/format';
import { EmptyState, ErrorState, LoadingState } from '@/ui/states';

/** Identifiant DOM d'un résultat, pour l'`aria-activedescendant` du champ de recherche. */
export function resultID(listID: string, index: number): string {
  return `${listID}-${index}`;
}

function Highlighted({ text, ranges }: { text: string; ranges: readonly Range[] }) {
  return (
    <>
      {splitByRanges(text, ranges).map((segment, index) =>
        segment.match ? (
          <mark key={index} className="files-match">
            {segment.text}
          </mark>
        ) : (
          segment.text
        ),
      )}
    </>
  );
}

interface ResultViewProps {
  id: string;
  index: number;
  path: string;
  type: 'file' | 'directory';
  query: string;
  status: GitStatus | undefined;
  active: boolean;
}

const ResultView = memo(function ResultView({ id, index, path, type, query, status, active }: ResultViewProps) {
  const nameStart = path.lastIndexOf('/') + 1;
  const ranges = useMemo(() => matchRanges(path, query), [path, query]);
  return (
    <div id={id} role="option" className="files-result" data-index={index} data-git={status} aria-selected={active} title={path}>
      <FileIcon path={path} type={type} />
      <span className="files-result-name">
        <Highlighted text={path.slice(nameStart)} ranges={sliceRanges(ranges, nameStart, path.length)} />
      </span>
      {nameStart > 0 ? (
        <span className="files-result-dir">
          <Highlighted text={path.slice(0, nameStart - 1)} ranges={sliceRanges(ranges, 0, nameStart - 1)} />
        </span>
      ) : null}
      {status && type === 'file' ? (
        <>
          <span className="files-git-letter" aria-hidden="true">
            {GIT_LETTERS[status]}
          </span>
          <span className="sr-only">, {GIT_LABELS[status]}</span>
        </>
      ) : null}
    </div>
  );
});

interface SearchResultsProps {
  /** Identifiant DOM de la liste, que le champ de recherche désigne par `aria-controls`. */
  listID: string;
  search: FileSearch;
  git: GitIndex;
  /** Rang du résultat surligné, que Entrée ouvrira. */
  activeIndex: number;
  onPick: (entry: FsEntry) => void;
}

/**
 * Résultats de la recherche, à plat. La liste ne prend jamais le focus : il reste dans le
 * champ, d'où les flèches déplacent le surlignage et Entrée ouvre le résultat surligné.
 */
export function SearchResults({ listID, search, git, activeIndex, onPick }: SearchResultsProps) {
  const { status, results, answered, pending } = search;

  useEffect(() => {
    document.getElementById(resultID(listID, activeIndex))?.scrollIntoView({ block: 'nearest' });
  }, [listID, activeIndex, results]);

  const settled = status === 'ready' && !pending;
  return (
    <div className="files-search">
      <div className="files-search-head">
        <span className="label">Résultats</span>
        {status === 'ready' ? <span className="files-search-count num">{formatInteger(results.length)}</span> : null}
        <span className="grow" />
        {pending ? <Scanner size="sm" /> : null}
      </div>

      {status === 'loading' ? <LoadingState compact label="Recherche…" /> : null}
      {status === 'error' ? <ErrorState compact title="Recherche impossible" message={search.error} onRetry={search.retry} /> : null}
      {status === 'ready' && results.length === 0 ? (
        <EmptyState compact icon={<SearchX />} title="Aucun fichier trouvé" description={`Rien ne correspond à « ${answered} ».`} />
      ) : null}

      <div
        id={listID}
        role="listbox"
        aria-label="Résultats de la recherche"
        className="files-results scroll-y"
        hidden={status !== 'ready' || results.length === 0}
        // Un clic ne doit pas retirer le focus au champ de recherche, d'où part la navigation.
        onMouseDown={(event) => event.preventDefault()}
        onClick={(event) => {
          const element = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-index]') : null;
          const entry = element ? results[Number(element.dataset.index)] : undefined;
          if (entry) onPick(entry);
        }}
      >
        {results.map((entry, index) => (
          <ResultView
            key={entry.path}
            id={resultID(listID, index)}
            index={index}
            path={entry.path}
            type={entry.type}
            query={answered}
            status={entryStatus(git, entry.path, entry.type)}
            active={index === activeIndex}
          />
        ))}
      </div>

      <span className="sr-only" role="status" aria-live="polite">
        {settled ? (results.length === 0 ? 'Aucun fichier trouvé' : plural(results.length, 'résultat')) : ''}
      </span>
    </div>
  );
}
