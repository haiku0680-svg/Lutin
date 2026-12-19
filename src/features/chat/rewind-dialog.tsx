import { useState } from 'react';
import { create } from 'zustand';
import { api } from '@/api/endpoints';
import type { MessageID, SessionID } from '@/api/types';
import { pauseGoal } from '@/features/goals/goal-store';
import { useAppStore } from '@/state/app-store';
import { useSession, useSessionStore } from '@/state/session-store';
import { Button } from '@/ui/button';
import { Dialog } from '@/ui/dialog';

const useRewind = create<{ target: { session: SessionID; message: MessageID; text: string } | null }>(() => ({ target: null }));

export function openRewind(session: SessionID, message: MessageID, text = ''): void {
  useRewind.setState({ target: { session, message, text } });
}

export function RewindDialog({ sessionId }: { sessionId: SessionID | null }) {
  const target = useRewind((state) => state.target);
  const session = useSession(sessionId);
  const staged = session?.revert?.messageID;
  const message = target?.session === sessionId ? target?.message : staged;
  const [preview, setPreview] = useState<{ sessionId: SessionID; message: MessageID } | null>(null);
  const [busy, setBusy] = useState(false);
  const [files, setFiles] = useState(false);
  const isStaged = message !== undefined && (staged === message || (preview?.sessionId === sessionId && preview?.message === message));
  const close = (): void => {
    useRewind.setState({ target: null });
    setPreview(null);
    setFiles(false);
  };
  if (!sessionId || !message) return null;

  const run = (action: 'stage' | 'clear' | 'commit'): void => {
    setBusy(true);
    void (async () => {
      if (action === 'clear') await api.sessions.clearRevert(sessionId);
      else if (action === 'stage') {
        await pauseGoal(sessionId);
        await api.sessions.stageRevert(sessionId, message, false);
        setPreview({ sessionId, message });
      } else {
        if (files) await api.sessions.stageRevert(sessionId, message, true);
        await api.sessions.commitRevert(sessionId);
        // Le texte du message retiré revient dans le compositeur, prêt à corriger et renvoyer.
        if (target?.text && target.text.trim() !== '') useAppStore.getState().insertInComposer(target.text);
      }
      const sessions = useSessionStore.getState();
      await Promise.all([sessions.refreshSession(sessionId), sessions.loadThread(sessionId, true)]);
      if (action !== 'stage') close();
    })().catch((error: unknown) => useAppStore.getState().reportError('Retour arrière impossible', error))
      .finally(() => setBusy(false));
  };

  return (
    <Dialog
      open
      title="Revenir à ce point dans la conversation"
      onClose={() => isStaged ? run('clear') : close()}
      dismissable={!busy}
      footer={isStaged ? (
        <>
          <Button disabled={busy} onClick={() => run('clear')}>Annuler le retour</Button>
          <Button busy={busy} variant="danger" onClick={() => run('commit')}>Confirmer le retour</Button>
        </>
      ) : <Button busy={busy} variant="primary" onClick={() => run('stage')}>Préparer le retour</Button>}
    >
      {isStaged ? (
        <>
          <p>Confirmer retire du fil le message choisi et la suite de l’historique.</p>
          <label><input type="checkbox" checked={files} onChange={(event) => setFiles(event.target.checked)} />
            Restaurer aussi les fichiers suivis par les instantanés OpenCode
          </label>
        </>
      ) : <p>Prépare un retour réversible dans ce fil. Vous pourrez ensuite l’annuler ou le confirmer.</p>}
    </Dialog>
  );
}
