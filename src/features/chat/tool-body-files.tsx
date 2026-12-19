import { useMemo } from 'react';
import { CodeListing } from '@/features/chat/code-listing';
import { DiffView } from '@/features/chat/diff-view';
import { LongText } from '@/features/chat/long-text';
import type { ToolBodyProps } from '@/features/chat/tool-body-props';
import { toolDiffs } from '@/features/chat/tool-diff';
import { booleanField } from '@/features/chat/tool-fields';
import { contentFiles, parseReadOutput } from '@/features/chat/tool-output';
import { ToolParams } from '@/features/chat/tool-params';
import { plural } from '@/lib/format';
import { languageForPath } from '@/lib/highlight';
import { MarkdownImage } from '@/ui/markdown';

/** Lecture : l'extrait lu avec ses numéros de ligne, les entrées d'un dossier, ou le fichier joint. */
export function ReadBody({ part, output, summary }: ToolBodyProps) {
  const parsed = useMemo(() => parseReadOutput(output), [output]);
  const { state } = part;
  const files = contentFiles(state.status === 'completed' || state.status === 'error' ? state.content : undefined);
  // Le chemin et la plage lue figurent déjà dans l'en-tête de la carte : pas de redite ici.
  const path = summary.path;
  const label = summary.pathLabel ?? 'fichier';

  return (
    <>
      {parsed?.kind === 'file' && parsed.lines.length > 0 ? (
        <CodeListing lines={parsed.lines} language={path ? languageForPath(path) : undefined} label={`Extrait de ${label}`} />
      ) : null}
      {parsed?.kind === 'file' && parsed.lines.length === 0 ? <p className="thread-quiet">Aucune ligne à cet endroit</p> : null}
      {parsed?.kind === 'directory' ? <LongText text={parsed.entries.join('\n')} maxLines={16} /> : null}
      {parsed?.truncated ? <p className="thread-quiet">L’outil n’a lu qu’une partie : la suite n’est pas montrée ici</p> : null}
      {files.length > 0 ? (
        <ul className="thread-chips">
          {files.map((file, index) => (
            <li key={index} className="thread-chip">
              <span className="thread-chip-name">{file.name ?? 'fichier joint'}</span>
              <span className="thread-chip-kind">{file.mime}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {files.filter((file) => file.src !== null).map((file, index) => (
        <MarkdownImage key={index} src={file.src ?? undefined} alt={file.name ?? 'Aperçu image renvoyé par l’outil'} />
      ))}
      {parsed === null && files.length === 0 && output !== '' ? <LongText text={output} /> : null}
    </>
  );
}

/** Écriture, modification, correctif : le diff de chaque fichier touché. */
export function DiffBody({ part, summary, input, metadata, output, directory }: ToolBodyProps) {
  const diffs = useMemo(() => toolDiffs(part.name, input, metadata, output), [part.name, input, metadata, output]);
  const everywhere = part.name === 'edit' && booleanField(input, 'replaceAll') === true;
  const underway = summary.status === 'preparing' || summary.status === 'running';

  return (
    <>
      {diffs.length > 1 ? <p className="thread-quiet">{plural(diffs.length, 'fichier')}</p> : null}
      {everywhere ? <ToolParams items={[['portée', 'toutes les occurrences']]} /> : null}
      {diffs.map((diff, index) => (
        <DiffView key={`${index}:${diff.path}`} diff={diff} directory={directory} />
      ))}
      {diffs.length === 0 && underway ? <p className="thread-quiet">Le contenu arrive…</p> : null}
      {diffs.length === 0 && !underway && output !== '' ? <LongText text={output} /> : null}
    </>
  );
}
