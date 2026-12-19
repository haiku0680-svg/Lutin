import { Download, Square } from 'lucide-react';
import { Notice } from '@/features/settings/section-layout';
import { WhisperProgressBar } from '@/features/voice/whisper-progress';
import { useWhisperStore } from '@/features/voice/whisper-store';
import { formatBytes } from '@/lib/format';
import { shortcutLabel } from '@/lib/hotkeys';
import { useAppStore } from '@/state/app-store';
import { Button } from '@/ui/button';
import { Dialog } from '@/ui/dialog';

interface DictationSetupDialogProps {
  open: boolean;
  onClose: () => void;
  /** Raccourci de la dictée, rappelé une fois l'installation finie. */
  shortcut: string;
}

/**
 * Premier clic sur le micro sans moteur installé : on explique ce qui va être téléchargé,
 * puis on suit le téléchargement. Fermer le dialogue ne l'interrompt pas (les réglages, rubrique
 * « Voix », en montrent aussi l'avancement) ; seul « Annuler » l'arrête.
 */
export function DictationSetupDialog({ open, onClose, shortcut }: DictationSetupDialogProps) {
  const status = useWhisperStore((state) => state.status);
  const statusError = useWhisperStore((state) => state.statusError);
  const downloading = useWhisperStore((state) => state.downloading);
  const progress = useWhisperStore((state) => state.progress);
  const downloadError = useWhisperStore((state) => state.downloadError);
  const download = useWhisperStore((state) => state.download);
  const cancel = useWhisperStore((state) => state.cancel);

  const size = status ? formatBytes(status.downloadSize) : null;

  const start = async (): Promise<void> => {
    if (!(await download())) return;
    onClose();
    useAppStore
      .getState()
      .toast('ok', 'Dictée prête', `Cliquez sur le micro ou appuyez sur ${shortcutLabel(shortcut)} pour dicter.`);
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Installer la dictée locale"
      description={
        <>
          Lutin transcrit votre voix sur cet ordinateur avec whisper.cpp : rien n’est envoyé en ligne. Le moteur et son
          modèle de reconnaissance{size ? ` (${size})` : ''} sont téléchargés une seule fois, puis vérifiés.
        </>
      }
      footer={
        downloading ? (
          <Button icon={<Square />} onClick={() => void cancel()}>
            Annuler le téléchargement
          </Button>
        ) : (
          <>
            <Button variant="ghost" onClick={onClose}>
              Plus tard
            </Button>
            <Button variant="primary" icon={<Download />} data-autofocus="" onClick={() => void start()}>
              {downloadError ? 'Réessayer' : size ? `Télécharger (${size})` : 'Télécharger'}
            </Button>
          </>
        )
      }
    >
      {downloading || downloadError || statusError ? (
        <div className="whisper-dialog-body">
          {downloading ? <WhisperProgressBar progress={progress} /> : null}
          {downloadError ? <Notice tone="err">{downloadError}</Notice> : null}
          {statusError && !downloading ? <Notice tone="warn">{statusError}</Notice> : null}
        </div>
      ) : undefined}
    </Dialog>
  );
}
