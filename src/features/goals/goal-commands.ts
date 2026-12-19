import { openBrowser } from '@/features/browser/browser-store';
import { openRewind } from '@/features/chat/rewind-dialog';
import type { SessionID } from '@/api/types';
import type { GoalCommand } from '@/features/goals/goal-model';
import { clearGoal, openGoalEditor, pauseGoal, reviewGoal, saveGoal, startGoal, useGoalStore } from '@/features/goals/goal-store';
import { useAppStore } from '@/state/app-store';
import { useSessionStore } from '@/state/session-store';

export async function runGoalCommand(
  command: { name: GoalCommand; argument: string },
  id: SessionID | null,
  directory: string | null,
): Promise<void> {
  const app = useAppStore.getState();
  const sessions = useSessionStore.getState();
  if (command.name === 'browse') {
    openBrowser(command.argument || undefined);
    return;
  }
  if (command.name === 'goal' && ['clear', 'stop', 'off', 'reset', 'none', 'cancel'].includes(command.argument.toLowerCase())) {
    if (id) await clearGoal(id);
    return;
  }
  if (command.name === 'run' && !command.argument) {
    app.openWorkbench('terminal');
    return;
  }
  if (id === null && command.name === 'goal' && directory !== null) {
    const created = await sessions.create(directory, { agent: app.draft.agent, model: app.draft.model });
    sessions.select(created.id);
    if (command.argument) {
      saveGoal(created.id, { objective: command.argument, criteria: '', mode: 'autonomous', maxTurns: 20, minutes: 120 });
      startGoal(created.id);
    } else openGoalEditor(created.id);
    return;
  }
  if (id === null) throw new Error('Ouvrez une conversation pour cette commande.');
  const goal = useGoalStore.getState().goals[id];
  switch (command.name) {
    case 'goal':
      if (command.argument) {
        await pauseGoal(id);
        saveGoal(id, { objective: command.argument, criteria: '', mode: 'autonomous', maxTurns: 20, minutes: 120 });
        startGoal(id);
      } else if (goal) openGoalEditor(id);
      else openGoalEditor(id);
      return;
    case 'status':
      if (!goal) throw new Error('Aucun objectif dans cette conversation. Utilisez /goal.');
      openGoalEditor(id);
      return;
    case 'pause':
      if (goal?.status === 'running' || goal?.pendingId) await pauseGoal(id);
      else await sessions.interrupt(id);
      return;
    case 'resume':
      if (!goal) throw new Error('Aucun objectif dans cette conversation. Utilisez /goal.');
      startGoal(id);
      return;
    case 'verify':
      if (!goal) throw new Error('Aucun objectif à vérifier.');
      await reviewGoal(id);
      return;
    case 'review':
      if (goal) await reviewGoal(id);
      else await sessions.runCommand(id, 'review', command.argument);
      return;
    case 'rewind': {
      const messages = sessions.threads[id]?.messages ?? [];
      const message = messages.findLast((entry) => entry.type === 'user' && (!command.argument || entry.id === command.argument));
      if (!message || message.type !== 'user') throw new Error('Aucun message correspondant dans le fil chargé.');
      openRewind(id, message.id);
      return;
    }
    case 'run':
      await pauseGoal(id);
      await sessions.runShell(id, command.argument);
  }
}
