import { memo, useMemo } from 'react';
import { ActivityGroup } from '@/features/chat/activity-group';
import { Callout, ErrorDetail } from '@/features/chat/callout';
import { CompactionMessageView } from '@/features/chat/compaction-message';
import { DaySeparator } from '@/features/chat/day-separator';
import { NoteLine } from '@/features/chat/note-line';
import { RetryNotice } from '@/features/chat/retry-notice';
import { ShellMessageView } from '@/features/chat/shell-message';
import type { TextBlock, Turn, TurnBlock } from '@/features/chat/timeline';
import { TurnEnd } from '@/features/chat/turn-end';
import { UserMessageView } from '@/features/chat/user-message';
import { Markdown } from '@/ui/markdown';

/** Texte de l'agent : du Markdown, avec un curseur tant qu'il s'écrit. */
const TextBlockView = memo(function TextBlockView({ block }: { block: TextBlock }) {
  if (block.text === '') {
    return (
      <div className="thread-text" data-anchor={block.key}>
        <span className="caret" aria-hidden="true" />
      </div>
    );
  }
  return (
    <div className="thread-text" data-anchor={block.key}>
      <Markdown text={block.text} streaming={block.streaming} />
    </div>
  );
});

interface BlockViewProps {
  block: TurnBlock;
  directory: string | null;
}

function BlockView({ block, directory }: BlockViewProps) {
  switch (block.kind) {
    case 'text':
      return <TextBlockView block={block} />;
    case 'activity':
      return <ActivityGroup rows={block.rows} directory={directory} />;
    case 'error':
      return (
        <Callout tone="err" title="Le modèle a renvoyé une erreur" anchor={block.key}>
          <ErrorDetail error={block.error} />
        </Callout>
      );
    case 'retry':
      return <RetryNotice block={block} />;
    case 'shell':
      return <ShellMessageView message={block.message} />;
    case 'compaction':
      return <CompactionMessageView message={block.message} />;
    case 'note':
      return <NoteLine message={block.message} directory={directory} />;
  }
}

/** Réponse de l'agent mise bout à bout : ce que copie le bouton de fin de tour. */
function answerText(blocks: readonly TurnBlock[]): string {
  return blocks
    .filter((block): block is TextBlock => block.kind === 'text')
    .map((block) => block.text.trim())
    .filter((text) => text !== '')
    .join('\n\n');
}

interface TurnViewProps {
  turn: Turn;
  sessionID: string;
  directory: string | null;
}

/**
 * Un tour : le message de l'utilisateur, puis tout ce que l'agent a fait pour y répondre
 * (étapes enchaînées sans séparation), puis la fin du tour. Mémoïsé : grâce au partage de
 * structure de la chronologie, seul le tour qui bouge se redessine pendant le direct.
 */
export const TurnView = memo(function TurnView({ turn, sessionID, directory }: TurnViewProps) {
  const answer = useMemo(() => (turn.end ? answerText(turn.blocks) : ''), [turn.end, turn.blocks]);
  return (
    <>
      {turn.newDay ? <DaySeparator timestamp={turn.startedAt} /> : null}
      <article className="thread-turn" data-live={turn.end === null || undefined} aria-label={turn.user ? 'Échange' : 'Activité'}>
        {turn.user ? <UserMessageView message={turn.user} sessionID={sessionID} /> : null}
        {turn.blocks.length > 0 ? (
          <div className="thread-agent">
            {turn.blocks.map((block) => (
              <BlockView key={block.key} block={block} directory={directory} />
            ))}
          </div>
        ) : null}
        {turn.end ? <TurnEnd end={turn.end} summary={turn.summary} answer={answer} /> : null}
      </article>
    </>
  );
});
