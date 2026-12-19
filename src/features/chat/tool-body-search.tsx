import { useMemo, useState } from 'react';
import { FileLink } from '@/features/chat/file-link';
import { LongText } from '@/features/chat/long-text';
import { ShowMore } from '@/features/chat/show-more';
import { clampGroups, clampList } from '@/features/chat/text-clamp';
import type { ToolBodyProps } from '@/features/chat/tool-body-props';
import { booleanField, textField } from '@/features/chat/tool-fields';
import { parseGlobOutput, parseGrepOutput, parseWebResults } from '@/features/chat/tool-output';
import { ToolParams } from '@/features/chat/tool-params';
import { relativeTo } from '@/lib/path';
import { openExternal } from '@/platform/backend';
import { useAppStore } from '@/state/app-store';

/** Note affichée quand l'outil a lui-même limité sa réponse. */
function TruncatedNote() {
  return <p className="thread-quiet">L’outil a limité sa réponse : il existe d’autres résultats</p>;
}

/** Liste de fichiers (`glob`) : chaque chemin ouvre le fichier. */
export function GlobBody({ summary, input, output, directory }: ToolBodyProps) {
  const [expanded, setExpanded] = useState(false);
  const parsed = useMemo(() => parseGlobOutput(output), [output]);
  const clamped = useMemo(() => clampList(parsed.paths, 12), [parsed]);
  const shown = expanded ? parsed.paths : clamped.shown;
  const base = textField(input, 'path');

  return (
    <>
      <ToolParams
        items={[
          ['motif', textField(input, 'pattern')],
          ['dans', base ? relativeTo(directory, base) : undefined],
        ]}
      />
      {shown.length > 0 ? (
        <ul className="thread-list">
          {shown.map((path) => (
            <li key={path}>
              <FileLink path={path} label={relativeTo(directory, path)} />
            </li>
          ))}
        </ul>
      ) : summary.status === 'done' ? (
        <p className="thread-quiet">Aucun fichier ne correspond</p>
      ) : null}
      {clamped.hidden > 0 ? (
        <ShowMore expanded={expanded} hidden={clamped.hidden} unit="fichier" onToggle={() => setExpanded((value) => !value)} />
      ) : null}
      {parsed.truncated ? <TruncatedNote /> : null}
    </>
  );
}

/** Recherche dans les fichiers (`grep`) : chaque ligne trouvée ouvre le fichier à cet endroit. */
export function GrepBody({ summary, input, output, directory }: ToolBodyProps) {
  const [expanded, setExpanded] = useState(false);
  const parsed = useMemo(() => parseGrepOutput(output), [output]);
  const clamped = useMemo(() => clampGroups(parsed.files, 20), [parsed]);
  const shown = expanded ? parsed.files : clamped.shown;
  const base = textField(input, 'path');

  return (
    <>
      <ToolParams
        items={[
          ['motif', textField(input, 'pattern')],
          ['dans', base ? relativeTo(directory, base) : undefined],
          ['fichiers', textField(input, 'include')],
          ['mode', booleanField(input, 'literal') === true ? 'texte exact' : undefined],
        ]}
      />
      {shown.map((file) => (
        <section key={file.path} className="thread-matches" aria-label={`Résultats dans ${relativeTo(directory, file.path)}`}>
          <FileLink path={file.path} label={relativeTo(directory, file.path)} />
          <ul className="thread-match-list">
            {file.matches.map((match, index) => (
              <li key={`${match.line}:${index}`}>
                <button
                  type="button"
                  className="thread-match"
                  title={`Ouvrir à la ligne ${match.line}`}
                  onClick={() => useAppStore.getState().openFile(file.path, match.line)}
                >
                  <span className="thread-match-no num">{match.line}</span>
                  <span className="thread-match-text">{match.text.trim()}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {parsed.files.length === 0 && summary.status === 'done' ? <p className="thread-quiet">Aucun résultat</p> : null}
      {clamped.hidden > 0 ? (
        <ShowMore expanded={expanded} hidden={clamped.hidden} unit="résultat" onToggle={() => setExpanded((value) => !value)} />
      ) : null}
      {parsed.truncated ? <TruncatedNote /> : null}
    </>
  );
}

/** Lien vers le web : ouvert dans le navigateur de l'utilisateur, jamais dans l'app. */
function WebLink({ url, children }: { url: string; children: string }) {
  // `openExternal` refuse lui-même tout ce qui n'est pas http(s) ou mailto ; on ne présente
  // comme lien que ce qu'il acceptera.
  if (!/^https?:\/\//i.test(url)) return <span className="thread-web-title">{children}</span>;
  return (
    <a
      className="thread-web-title"
      href={url}
      title={url}
      onClick={(event) => {
        event.preventDefault();
        openExternal(url).catch((error: unknown) => useAppStore.getState().reportError('Lien impossible à ouvrir', error));
      }}
    >
      {children}
    </a>
  );
}

function hostOf(url: string): string {
  return /^https?:\/\/([^/?#]+)/i.exec(url)?.[1] ?? '';
}

/** Recherche sur le web : titre, site et extrait de chaque résultat. */
export function WebSearchBody({ summary, input, output }: ToolBodyProps) {
  const [expanded, setExpanded] = useState(false);
  const results = useMemo(() => parseWebResults(output), [output]);
  const clamped = useMemo(() => clampList(results, 6), [results]);
  const shown = expanded ? results : clamped.shown;

  return (
    <>
      <ToolParams items={[['recherche', textField(input, 'query')]]} />
      {shown.length > 0 ? (
        <ol className="thread-web">
          {shown.map((result, index) => (
            <li key={`${result.url}:${index}`} className="thread-web-item">
              <WebLink url={result.url}>{result.title}</WebLink>
              <span className="thread-web-host">{hostOf(result.url)}</span>
              {result.snippet ? <p className="thread-web-snippet selectable">{result.snippet}</p> : null}
            </li>
          ))}
        </ol>
      ) : summary.status === 'done' ? (
        <p className="thread-quiet">Aucun résultat</p>
      ) : null}
      {clamped.hidden > 0 ? (
        <ShowMore expanded={expanded} hidden={clamped.hidden} unit="résultat" onToggle={() => setExpanded((value) => !value)} />
      ) : null}
    </>
  );
}

/** Page consultée (`webfetch`) : son adresse et le texte qu'en a tiré l'outil. */
export function WebFetchBody({ input, metadata, output }: ToolBodyProps) {
  const url = textField(input, 'url');
  return (
    <>
      {url ? (
        <div className="thread-body-line">
          <WebLink url={url}>{url}</WebLink>
        </div>
      ) : null}
      <ToolParams
        items={[
          ['format', textField(input, 'format')],
          ['type', textField(metadata, 'contentType')],
        ]}
      />
      {output !== '' ? <LongText text={output} maxLines={14} /> : null}
    </>
  );
}
