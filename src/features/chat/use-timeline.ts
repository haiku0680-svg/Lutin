import { useMemo, useRef } from 'react';
import type { InboxUserItem, SessionMessage } from '@/api/types';
import { shareStructure } from '@/features/chat/structural-sharing';
import { buildTimeline, type Timeline } from '@/features/chat/timeline';

/**
 * Chronologie du fil, recalculée quand les messages changent mais dont les branches
 * inchangées gardent leur référence : les composants mémoïsés ne se redessinent que là où
 * le contenu a vraiment bougé (en pratique, le dernier bloc du dernier tour).
 */
export function useTimeline(messages: SessionMessage[], pending: InboxUserItem[], busy: boolean): Timeline {
  // Mémoire de la version précédente : un cache, pas un état. Le recalcul est idempotent
  // (repasser la même entrée rend exactement le même objet), y compris en mode strict.
  const previous = useRef<Timeline | null>(null);
  return useMemo(() => {
    const timeline = shareStructure(previous.current, buildTimeline(messages, pending, busy));
    previous.current = timeline;
    return timeline;
  }, [messages, pending, busy]);
}
