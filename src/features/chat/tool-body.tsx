import { useMemo, type ReactNode } from 'react';
import type { ToolPart } from '@/api/types';
import { Callout, ErrorDetail } from '@/features/chat/callout';
import { LongText } from '@/features/chat/long-text';
import { TerminalBlock } from '@/features/chat/terminal-block';
import { DiffBody, ReadBody } from '@/features/chat/tool-body-files';
import type { ToolBodyProps } from '@/features/chat/tool-body-props';
import { GlobBody, GrepBody, WebFetchBody, WebSearchBody } from '@/features/chat/tool-body-search';
import { QuestionBody, SkillBody, SubagentBody, TodoBody } from '@/features/chat/tool-body-tasks';
import { numberField, textField, toolInput, toolMetadata } from '@/features/chat/tool-fields';
import type { ToolSummary } from '@/features/chat/tool-model';
import { contentFiles, contentText, parseShellResult } from '@/features/chat/tool-output';
import { ToolParams } from '@/features/chat/tool-params';
import { formatDuration } from '@/lib/format';
import { relativeTo } from '@/lib/path';
import { MarkdownImage } from '@/ui/markdown';

/** Commande lancée par l'agent : la commande entière, sa sortie, son code de sortie. */
function ShellBody({ part, summary, input, metadata, directory }: ToolBodyProps) {
  const { state } = part;
  const content = state.status === 'completed' || state.status === 'error' ? state.content : undefined;
  const result = useMemo(() => parseShellResult(content, metadata), [content, metadata]);
  const workdir = textField(input, 'workdir');
  // Le dossier de la conversation lui-même ne dit rien : on ne le cite que s'il en diffère.
  const where = workdir ? relativeTo(directory, workdir) : undefined;
  const timeout = numberField(input, 'timeout');
  const underway = summary.status === 'preparing' || summary.status === 'running';

  return (
    <>
      <TerminalBlock command={textField(input, 'command')} output={result.output} running={underway} />
      <ToolParams
        items={[
          ['code de sortie', result.exit],
          ['dossier', where === '.' || where === '' ? undefined : where],
          ['délai', timeout === undefined ? undefined : formatDuration(timeout)],
        ]}
      />
    </>
  );
}

/** Outil sans rendu dédié : ses arguments en JSON lisible, puis ce qu'il a répondu. */
function GenericBody({ part, input, output }: ToolBodyProps) {
  const { state } = part;
  const files = contentFiles(state.status === 'completed' || state.status === 'error' ? state.content : undefined);
  const json = useMemo(() => (Object.keys(input).length > 0 ? JSON.stringify(input, null, 2) : ''), [input]);
  // Arguments que le modèle écrit encore et dont rien n'est lisible : on montre le texte brut.
  const raw = state.status === 'streaming' && json === '' ? state.input : '';

  return (
    <>
      {json !== '' ? (
        <section className="thread-part" aria-label="Arguments de l’outil">
          <h4 className="label">Entrée</h4>
          <LongText text={json} language="json" maxLines={14} />
        </section>
      ) : null}
      {raw !== '' ? (
        <section className="thread-part" aria-label="Arguments en cours d’écriture">
          <h4 className="label">Entrée</h4>
          <LongText text={raw} maxLines={14} />
        </section>
      ) : null}
      {output !== '' || files.length > 0 ? (
        <section className="thread-part" aria-label="Résultat de l’outil">
          <h4 className="label">Sortie</h4>
          {output !== '' ? <LongText text={output} maxLines={14} /> : null}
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
        </section>
      ) : null}
      {json === '' && raw === '' && output === '' && files.length === 0 ? (
        <p className="thread-quiet">Cet appel n’a ni argument ni résultat</p>
      ) : null}
    </>
  );
}

function bodyFor(props: ToolBodyProps): ReactNode {
  switch (props.summary.kind) {
    case 'read':
      return <ReadBody {...props} />;
    case 'write':
    case 'edit':
    case 'patch':
      return <DiffBody {...props} />;
    case 'shell':
      return <ShellBody {...props} />;
    case 'glob':
      return <GlobBody {...props} />;
    case 'grep':
      return <GrepBody {...props} />;
    case 'websearch':
      return <WebSearchBody {...props} />;
    case 'webfetch':
      return <WebFetchBody {...props} />;
    case 'todo':
      return <TodoBody {...props} />;
    case 'subagent':
      return <SubagentBody {...props} />;
    case 'question':
      return <QuestionBody {...props} />;
    case 'skill':
      return <SkillBody {...props} />;
    case 'other':
      return <GenericBody {...props} />;
  }
}

interface ToolBodyOwnProps {
  part: ToolPart;
  summary: ToolSummary;
  directory: string | null;
}

/**
 * Détail d'une carte d'outil dépliée : l'erreur s'il y en a une, puis l'entrée et la sortie
 * dans le rendu propre à l'outil. N'est monté que quand la carte est ouverte.
 */
export function ToolBody({ part, summary, directory }: ToolBodyOwnProps) {
  const input = useMemo(() => toolInput(part), [part]);
  const metadata = useMemo(() => toolMetadata(part), [part]);
  const { state } = part;
  const output = useMemo(
    () => contentText(state.status === 'completed' || state.status === 'error' ? state.content : undefined),
    [state],
  );

  return (
    <>
      {state.status === 'error' ? (
        <Callout tone="err" title="L’outil a échoué">
          <ErrorDetail error={state.error} />
        </Callout>
      ) : null}
      {summary.status === 'interrupted' ? (
        <Callout tone="warn" icon="stop" title="Cet appel n’a pas abouti">
          <p className="thread-callout-text">Le tour s’est arrêté avant que l’outil ne réponde.</p>
        </Callout>
      ) : null}
      {bodyFor({ part, summary, input, metadata, output, directory })}
    </>
  );
}
