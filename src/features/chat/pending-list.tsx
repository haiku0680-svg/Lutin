import { Clock, X } from 'lucide-react';
import { memo, useState } from 'react';
import { AttachmentChips } from '@/features/chat/attachment-chips';
import type { PendingEntry } from '@/features/chat/timeline';
import { Scanner } from '@/features/lutin/scanner';
import { formatDateTime, formatTime } from '@/lib/format';
import { useAppStore } from '@/state/app-store';
import { useSessionStore } from '@/state/session-store';
import { IconButton } from '@/ui/button';

/** Comment le message sera remis à l'agent, dit en français. */
const DELIVERY_LABELS = {
  steer: 'remis pendant le tour en cours',
  queue: 'remis à la fin du tour',
} as const;

interface PendingItemProps {
  entry: PendingEntry;
  sessionID: string;
}

const PendingItem = memo(function PendingItem({ entry, sessionID }: PendingItemProps) {
  const [cancelling, setCancelling] = useState(false);
  const { item, sending } = entry;
  const text = typeof item.payload.text === 'string' ? item.payload.text : '';
  const files = Array.isArray(item.payload.files) ? item.payload.files : [];
  const delivery = DELIVERY_LABELS[item.delivery] ?? DELIVERY_LABELS.queue;

  const cancel = (): void => {
    setCancelling(true);
    useSessionStore
      .getState()
      .cancelPending(sessionID, item.id)
      .catch((error: unknown) => {
        useAppStore.getState().reportError('Impossible d’annuler l’envoi', error);
        setCancelling(false);
      });
  };

  return (
    <li className="thread-pending" data-sending={sending || undefined}>
      <header className="thread-pending-head">
        {sending ? <Scanner size="sm" tone="accent" /> : <Clock className="thread-pending-icon" aria-hidden="true" />}
        <span className="label thread-pending-state">{sending ? 'envoi…' : 'en file'}</span>
        {sending ? null : <span className="thread-pending-delivery truncate">{delivery}</span>}
        <time className="thread-row-time num" dateTime={new Date(item.time.created).toISOString()} title={formatDateTime(item.time.created)}>
          {formatTime(item.time.created)}
        </time>
        {/* Un message encore en route n'a pas d'existence côté serveur : rien à annuler. */}
        {sending ? null : (
          <IconButton label="Annuler l’envoi" size="sm" tone="danger" disabled={cancelling} aria-busy={cancelling || undefined} onClick={cancel}>
            <X />
          </IconButton>
        )}
      </header>
      {text !== '' ? <p className="thread-pending-text selectable">{text}</p> : null}
      <AttachmentChips files={files} />
    </li>
  );
});

interface PendingListProps {
  entries: PendingEntry[];
  sessionID: string;
}

/** Messages envoyés que l'agent n'a pas encore reçus, en fin de fil. */
export function PendingList({ entries, sessionID }: PendingListProps) {
  if (entries.length === 0) return null;
  return (
    <ol className="thread-pending-list" aria-label="Messages en attente" aria-live="polite" aria-relevant="additions">
      {entries.map((entry) => (
        <PendingItem key={entry.key} entry={entry} sessionID={sessionID} />
      ))}
    </ol>
  );
}
