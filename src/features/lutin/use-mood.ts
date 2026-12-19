import { useEffect, useState } from 'react';
import type { SessionID } from '@/api/types';
import type { Activity, Mood } from '@/state/session-reducer';
import { useActivity, useSessionStore } from '@/state/session-store';

/** La joie d'avoir terminé ne dure qu'un instant. */
const DONE_MS = 4_500;
/** Sans rien à faire pendant ce temps, le lutin s'endort. */
const SLEEP_MS = 3 * 60_000;

/**
 * Humeur à afficher pour une activité : identique à celle de l'activité, sauf que « a
 * terminé » retombe en « au repos » après quelques secondes, puis en « dort ».
 */
export function useSettledMood(activity: Activity): Mood {
  const [, rerender] = useState(0);
  const age = Date.now() - activity.since;

  let mood = activity.mood;
  let wakeIn: number | undefined;
  if (mood === 'done') {
    if (age >= DONE_MS) mood = 'idle';
    else wakeIn = DONE_MS - age;
  }
  // `since` vaut 0 tant qu'il ne s'est rien passé dans la session : pas de sieste d'office.
  if (mood === 'idle' && activity.since > 0) {
    if (age >= SLEEP_MS) mood = 'sleeping';
    else wakeIn ??= SLEEP_MS - age;
  }

  useEffect(() => {
    if (wakeIn === undefined) return undefined;
    const timer = setTimeout(() => rerender((count) => count + 1), wakeIn + 30);
    return () => clearTimeout(timer);
  }, [wakeIn, activity]);

  return mood;
}

/** Humeur d'une session, prête à afficher. */
export function useSessionMood(sessionID: SessionID | null | undefined): Mood {
  return useSettledMood(useActivity(sessionID));
}

/**
 * Humeur du lutin de la barre de titre : celle de la conversation ouverte si elle est
 * parlante ; sinon il signale qu'une autre conversation travaille ou attend une réponse.
 */
export function useGlobalMood(): Mood {
  const activeID = useSessionStore((state) => state.activeID);
  const own = useSessionMood(activeID);
  const elsewhere = useSessionStore((state): Mood | null => {
    for (const id of Object.keys(state.permissions)) {
      if (id !== state.activeID && (state.permissions[id]?.length ?? 0) > 0) return 'waiting';
    }
    for (const id of Object.keys(state.forms)) {
      if (id !== state.activeID && (state.forms[id]?.length ?? 0) > 0) return 'waiting';
    }
    for (const id of Object.keys(state.busy)) {
      if (id !== state.activeID) return 'working';
    }
    return null;
  });
  if (own !== 'idle' && own !== 'sleeping') return own;
  return elsewhere ?? own;
}
