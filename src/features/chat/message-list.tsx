import { ArrowDown, History, RotateCw } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { PendingList } from '@/features/chat/pending-list';
import { latestSentKey } from '@/features/chat/timeline';
import { TurnView } from '@/features/chat/turn-view';
import { useThreadScroll } from '@/features/chat/use-thread-scroll';
import { useTimeline } from '@/features/chat/use-timeline';
import { Scanner } from '@/features/lutin/scanner';
import { formatDateTime } from '@/lib/format';
import { useAppStore } from '@/state/app-store';
import { useIsBusy, useSession, useSessionStore, useThread } from '@/state/session-store';
import { Button } from '@/ui/button';
import { EmptyState, ErrorState, LoadingState } from '@/ui/states';
import '@/features/chat/thread.css';

export interface MessageListProps {
  sessionID: string;
}

interface ThreadTopProps {
  hasOlder: boolean;
  loading: boolean;
  failed: boolean;
  onLoad: () => void;
  /** Début du premier message chargé, quand tout l'historique l'est. */
  startedAt: number | null;
}

/** Haut du fil : l'historique plus ancien se charge ici, ou le début de la conversation est atteint. */
function ThreadTop({ hasOlder, loading, failed, onLoad, startedAt }: ThreadTopProps) {
  if (loading) {
    return (
      <div className="thread-top" role="status">
        <Scanner size="sm" tone="accent" />
        <span>Chargement des messages précédents…</span>
      </div>
    );
  }
  if (hasOlder) {
    return (
      <div className="thread-top">
        {failed ? <span className="thread-top-error">Les messages précédents n’ont pas pu être chargés</span> : null}
        <Button size="sm" variant="ghost" icon={failed ? <RotateCw /> : <History />} onClick={onLoad}>
          {failed ? 'Réessayer' : 'Charger les messages précédents'}
        </Button>
      </div>
    );
  }
  return (
    <div className="thread-top" data-start="">
      <span className="label">Début de la conversation</span>
      {startedAt !== null ? (
        <time className="thread-row-time num" dateTime={new Date(startedAt).toISOString()}>
          {formatDateTime(startedAt)}
        </time>
      ) : null}
    </div>
  );
}

/**
 * Fil de la conversation : les tours (message, travail de l'agent, bilan), puis les
 * messages en attente. Il défile lui-même, colle au bas pendant le direct, et charge
 * l'historique plus ancien en arrivant en haut.
 */
export function MessageList({ sessionID }: MessageListProps) {
  const thread = useThread(sessionID);
  const busy = useIsBusy(sessionID);
  const directory = useSession(sessionID)?.location.directory ?? null;
  const [olderFailed, setOlderFailed] = useState(false);

  const status = thread?.status ?? 'loading';
  const messages = thread?.messages;
  const pending = thread?.pending;
  const timeline = useTimeline(messages ?? NO_MESSAGES, pending ?? NO_PENDING, busy);
  const ready = status === 'ready';
  const hasOlder = (thread?.olderCursor ?? null) !== null;
  const loadingOlder = thread?.loadingOlder === true;

  // Un fil jamais demandé (ouverture par un autre chemin que `select`) : on le charge.
  const known = thread !== undefined;
  useEffect(() => {
    if (!known) void useSessionStore.getState().loadThread(sessionID);
  }, [known, sessionID]);

  const loadOlder = useCallback((): void => {
    setOlderFailed(false);
    useSessionStore
      .getState()
      .loadOlder(sessionID)
      .catch((error: unknown) => {
        setOlderFailed(true);
        useAppStore.getState().reportError('Impossible de charger les messages précédents', error);
      });
  }, [sessionID]);

  // Fin du fil prise dans la chronologie, dont le partage de structure garde les références
  // tant que le contenu est identique : une resynchronisation qui relit les mêmes messages
  // ne doit pas allumer « Nouveautés plus bas » (les messages bruts, eux, sont des copies).
  const lastTurn = timeline.turns[timeline.turns.length - 1];
  const tail = useMemo(() => ({ lastTurn, pending: timeline.pending }), [lastTurn, timeline.pending]);
  const empty = timeline.turns.length === 0 && timeline.pending.length === 0 && !hasOlder;
  // Le défilement ne s'arme qu'une fois le fil réellement à l'écran (pas sur l'état vide).
  const shown = ready && !empty;
  const scroll = useThreadScroll({
    ready: shown,
    tail,
    head: timeline.turns[0]?.key ?? null,
    sent: latestSentKey(timeline.pending),
    canLoadOlder: shown && hasOlder && !loadingOlder && !olderFailed,
    loadOlder,
  });

  if (status === 'loading' || !thread) return <LoadingState label="Chargement de la conversation…" />;
  if (status === 'error') {
    return (
      <ErrorState
        title="Impossible de charger la conversation"
        message={thread.error}
        onRetry={() => void useSessionStore.getState().loadThread(sessionID)}
      />
    );
  }
  if (empty) {
    return (
      <EmptyState
        mood={busy ? 'thinking' : 'idle'}
        title="La conversation est encore vide"
        description="Écrivez votre premier message ci-dessous : le lutin s’y met dès que vous l’envoyez."
      />
    );
  }

  const first = thread.messages[0];
  return (
    <div className="thread">
      <div
        ref={scroll.scrollerRef}
        className="thread-scroll"
        tabIndex={0}
        role="region"
        aria-label="Fil de la conversation"
        onScroll={scroll.onScroll}
      >
        <div ref={scroll.contentRef} className="thread-content chat-column">
          <ThreadTop
            hasOlder={hasOlder}
            loading={loadingOlder}
            failed={olderFailed}
            onLoad={loadOlder}
            startedAt={first ? first.time.created : null}
          />
          {timeline.turns.map((turn) => (
            <TurnView key={turn.key} turn={turn} sessionID={sessionID} directory={directory} />
          ))}
          <PendingList entries={timeline.pending} sessionID={sessionID} />
        </div>
      </div>
      {scroll.showJump ? (
        <button type="button" className="thread-jump" data-news={scroll.hasNews || undefined} onClick={scroll.jumpToBottom}>
          <ArrowDown aria-hidden="true" />
          <span>{scroll.hasNews ? 'Nouveautés plus bas' : 'Aller en bas'}</span>
        </button>
      ) : null}
    </div>
  );
}

const NO_MESSAGES: never[] = [];
const NO_PENDING: never[] = [];
