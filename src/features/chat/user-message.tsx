import { GitFork, History } from 'lucide-react';
import { memo, useMemo, useState } from 'react';
import type { UserMessage } from '@/api/types';
import { AttachmentChips } from '@/features/chat/attachment-chips';
import { splitMentions } from '@/features/chat/mention-segments';
import { openRewind } from '@/features/chat/rewind-dialog';
import { ShowMore } from '@/features/chat/show-more';
import { clampText } from '@/features/chat/text-clamp';
import { formatDateTime, formatTime } from '@/lib/format';
import { useAppStore } from '@/state/app-store';
import { useSessionStore } from '@/state/session-store';
import { IconButton } from '@/ui/button';
import { CopyButton } from '@/ui/code-block';

/** Au-delà, le message est coupé : un long collage ne doit pas repousser la réponse hors de l'écran. */
const MAX_LINES = 14;

/** Noms utilisables, sans doublon : le même agent mentionné deux fois ne fait qu'une étiquette. */
function distinctNames(names: readonly unknown[]): string[] {
  return [...new Set(names.filter((name): name is string => typeof name === 'string' && name.trim() !== ''))];
}

interface UserMessageViewProps {
  message: UserMessage;
  sessionID: string;
}

/**
 * Message de l'utilisateur : un bloc sobre qui ouvre le tour. Le texte est montré tel qu'il
 * a été écrit (pas de Markdown : ce qu'on a tapé est ce qu'on relit), mentions en valeur.
 */
export const UserMessageView = memo(function UserMessageView({ message, sessionID }: UserMessageViewProps) {
  const [expanded, setExpanded] = useState(false);
  const [forking, setForking] = useState(false);

  const files = message.files ?? [];
  const clamped = useMemo(() => clampText(message.text, MAX_LINES), [message.text]);
  const shown = expanded ? message.text : clamped.text;
  const segments = useMemo(
    () =>
      splitMentions(
        shown,
        (message.files ?? []).map((file) => file.mention),
      ),
    [shown, message.files],
  );
  const agents = distinctNames((message.agents ?? []).map((agent) => agent.name));
  const skills = distinctNames((message.skills ?? []).map((skill) => skill.name ?? skill.id));

  const fork = (): void => {
    setForking(true);
    useSessionStore
      .getState()
      .fork(sessionID, message.id)
      .then(() => {
        // La reprise s'arrête juste avant ce message : on le remet dans le compositeur de la
        // nouvelle conversation, prêt à être corrigé puis renvoyé.
        if (message.text.trim() !== '') useAppStore.getState().insertInComposer(message.text);
      })
      .catch((error: unknown) => useAppStore.getState().reportError('Impossible de reprendre la conversation d’ici', error))
      .finally(() => setForking(false));
  };

  return (
    <section className="thread-user notch" data-anchor={message.id} aria-label="Votre message">
      <header className="thread-user-head">
        <span className="label">Vous</span>
        <time className="thread-user-time num" dateTime={new Date(message.time.created).toISOString()} title={formatDateTime(message.time.created)}>
          {formatTime(message.time.created)}
        </time>
        <span className="thread-user-actions">
          {message.text !== '' ? <CopyButton text={message.text} label="Copier le message" /> : null}
          <IconButton label="Retour arrière dans ce fil" size="sm" onClick={() => openRewind(sessionID, message.id, message.text)}>
            <History />
          </IconButton>
          <IconButton label="Reprendre ici dans une nouvelle conversation" size="sm" disabled={forking} aria-busy={forking || undefined} onClick={fork}>
            <GitFork />
          </IconButton>
        </span>
      </header>
      {message.text !== '' ? (
        <p className="thread-user-text selectable">
          {segments.map((segment, index) =>
            segment.mention ? (
              <span key={index} className="thread-mention">
                {segment.text}
              </span>
            ) : (
              segment.text
            ),
          )}
        </p>
      ) : null}
      {clamped.clamped ? (
        <ShowMore expanded={expanded} hidden={clamped.hiddenLines} onToggle={() => setExpanded((value) => !value)} />
      ) : null}
      <AttachmentChips files={files} />
      {agents.length > 0 || skills.length > 0 ? (
        <ul className="thread-chips" aria-label="Agents et compétences mentionnés">
          {agents.map((name) => (
            <li key={`agent:${name}`} className="thread-chip">
              <span className="thread-chip-name">{name}</span>
              <span className="thread-chip-kind">agent</span>
            </li>
          ))}
          {skills.map((name) => (
            <li key={`skill:${name}`} className="thread-chip">
              <span className="thread-chip-name">{name}</span>
              <span className="thread-chip-kind">compétence</span>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
});
