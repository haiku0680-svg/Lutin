import { useServerEvent } from '@/state/event-bus';
import { useAppStore } from '@/state/app-store';
import { useSessionStore } from '@/state/session-store';

const REQUEST_EVENTS = ['permission.asked', 'form.created'] as const;

export function useBackgroundRequests(): void {
  useServerEvent(REQUEST_EVENTS, (event) => {
    const id = event.type === 'permission.asked' ? event.data.sessionID : event.data.form.sessionID;
    const state = useSessionStore.getState();
    if (id === state.activeID) return;
    const title = state.sessions[id]?.title?.trim() || 'Conversation en arrière-plan';
    useAppStore.getState().toast('info', 'Votre réponse est attendue', title);
  });
}
