import { BookOpen, Bot, ChevronRight, Cpu, FolderInput, Info, ScrollText, type LucideIcon } from 'lucide-react';
import { memo, useId, useState } from 'react';
import { LongText } from '@/features/chat/long-text';
import type { NoteMessage } from '@/features/chat/timeline';
import { formatDateTime, formatModelRef, formatTime } from '@/lib/format';
import { relativeTo, shortenPath } from '@/lib/path';

interface Note {
  icon: LucideIcon;
  /** Ce qui s'est passé, en quelques mots. */
  title: string;
  /** Valeur technique mise en avant (nom d'agent, de modèle, chemin). */
  value?: string;
  /** Valeur précédente, quand il s'agit d'un changement. */
  previous?: string;
  /** Texte complet porté par le message, montré une fois la ligne dépliée. */
  text?: string;
}

function describeNote(message: NoteMessage, directory: string | null): Note {
  switch (message.type) {
    case 'synthetic':
      return { icon: Info, title: message.description?.trim() || 'Message automatique', text: message.text };
    case 'system':
      return { icon: ScrollText, title: message.description?.trim() || 'Consigne du système', text: message.text };
    case 'skill':
      return { icon: BookOpen, title: 'Compétence chargée', value: message.name || message.skill, text: message.text };
    case 'agent-switched':
      return { icon: Bot, title: 'Changement d’agent', value: message.agent, previous: message.previous };
    case 'model-switched':
      return {
        icon: Cpu,
        title: 'Changement de modèle',
        value: formatModelRef(message.model),
        previous: message.previous ? formatModelRef(message.previous) : undefined,
      };
    case 'location-switched': {
      const before = message.previous?.location.directory;
      return {
        icon: FolderInput,
        title: 'Changement de dossier',
        value: shortenPath(relativeTo(directory, message.location.directory)),
        previous: before ? shortenPath(relativeTo(directory, before)) : undefined,
      };
    }
  }
}

interface NoteLineProps {
  message: NoteMessage;
  /** Dossier de la conversation, pour raccourcir les chemins. */
  directory: string | null;
}

/**
 * Ligne d'information discrète : ce que le système a glissé dans la conversation (rappel,
 * compétence, changement d'agent, de modèle ou de dossier). Elle se déplie quand elle porte
 * un texte, pour qu'on puisse lire exactement ce que l'agent a reçu.
 */
export const NoteLine = memo(function NoteLine({ message, directory }: NoteLineProps) {
  const [open, setOpen] = useState(false);
  const bodyID = useId();
  const note = describeNote(message, directory);
  const Icon = note.icon;
  const text = typeof note.text === 'string' ? note.text.trim() : '';
  const created = message.time.created;

  const heading = (
    <>
      <Icon className="thread-note-icon" aria-hidden="true" />
      <span className="thread-note-title">{note.title}</span>
      {note.previous ? (
        <>
          <span className="thread-note-value thread-note-previous">{note.previous}</span>
          <span className="thread-note-arrow" aria-hidden="true">
            →
          </span>
          <span className="sr-only">devient</span>
        </>
      ) : null}
      {note.value ? <span className="thread-note-value">{note.value}</span> : null}
    </>
  );

  return (
    <div className="thread-note" data-anchor={message.id}>
      <div className="thread-note-head">
        {text !== '' ? (
          <button
            type="button"
            className="thread-note-toggle"
            aria-expanded={open}
            aria-controls={open ? bodyID : undefined}
            onClick={() => setOpen((value) => !value)}
          >
            <ChevronRight className="thread-note-chevron" aria-hidden="true" />
            {heading}
          </button>
        ) : (
          <span className="thread-note-toggle">{heading}</span>
        )}
        <time className="thread-row-time num" dateTime={new Date(created).toISOString()} title={formatDateTime(created)}>
          {formatTime(created)}
        </time>
      </div>
      {open && text !== '' ? (
        <div id={bodyID} className="thread-note-body">
          <LongText text={text} maxLines={12} />
        </div>
      ) : null}
    </div>
  );
});
