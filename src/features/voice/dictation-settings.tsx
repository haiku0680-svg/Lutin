import { Download, Square, Trash2 } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { Notice, SettingsGroup } from '@/features/settings/section-layout';
import { SettingsField } from '@/features/settings/settings-field';
import { MicrophoneTest } from '@/features/voice/microphone-test';
import { isDictationLanguage } from '@/features/voice/create-whisper-store';
import { WhisperProgressBar } from '@/features/voice/whisper-progress';
import { useWhisperStore } from '@/features/voice/whisper-store';
import { formatBytes } from '@/lib/format';
import type { WhisperStatus } from '@/platform/backend';
import { Kbd } from '@/ui/badge';
import { Button } from '@/ui/button';
import { ConfirmDialog } from '@/ui/dialog';
import '@/features/voice/voice.css';

interface DictationSettingsProps {
  /** Raccourci de la dictée, rappelé sous les réglages. */
  shortcut: string | undefined;
}

function statusLine(status: WhisperStatus): string {
  if (status.ready) {
    return `whisper.cpp ${status.version}, modèle ${status.model} : ${formatBytes(status.diskUsage)} sur le disque.`;
  }
  const resume = status.diskUsage > 0 ? ` ${formatBytes(status.diskUsage)} sont déjà là : le téléchargement reprendra.` : '';
  return `${formatBytes(status.downloadSize)} à télécharger une seule fois (whisper.cpp ${status.version} et son modèle).${resume}`;
}

/** Groupe « Dictée » de la section Voix : installation du moteur et langue reconnue. */
export function DictationSettings({ shortcut }: DictationSettingsProps) {
  const ids = useId();
  const status = useWhisperStore((state) => state.status);
  const statusError = useWhisperStore((state) => state.statusError);
  const downloading = useWhisperStore((state) => state.downloading);
  const progress = useWhisperStore((state) => state.progress);
  const downloadError = useWhisperStore((state) => state.downloadError);
  const removing = useWhisperStore((state) => state.removing);
  const language = useWhisperStore((state) => state.language);
  const [confirmRemove, setConfirmRemove] = useState(false);

  // Le dossier a pu changer depuis la dernière visite (téléchargement fini ailleurs, suppression).
  useEffect(() => {
    void useWhisperStore.getState().refresh();
  }, []);

  const store = useWhisperStore.getState;
  const ready = status?.ready === true;
  const canRemove = status !== null && status.diskUsage > 0 && !downloading;

  return (
    <SettingsGroup
      title="Dictée"
      meta={status === null ? undefined : ready ? 'Installée' : downloading ? 'Téléchargement…' : 'À installer'}
      hint="Le micro du compositeur transcrit votre voix sur cet ordinateur avec whisper.cpp : rien n’est envoyé en ligne."
      actions={
        downloading ? (
          <Button size="sm" icon={<Square />} onClick={() => void store().cancel()}>
            Annuler
          </Button>
        ) : !ready && status !== null ? (
          <Button size="sm" variant="primary" icon={<Download />} onClick={() => void store().download()}>
            Télécharger maintenant
          </Button>
        ) : null
      }
    >
      <div className="settings-card voice-card settings-form">
        {status ? <p className="whisper-status">{statusLine(status)}</p> : null}
        {statusError ? <Notice tone="warn">État du moteur illisible : {statusError}</Notice> : null}
        {downloading ? <WhisperProgressBar progress={progress} /> : null}
        {downloadError ? <Notice tone="err">{downloadError}</Notice> : null}
        <SettingsField
          id={`${ids}-language`}
          label="Langue de dictée"
          help="La détection automatique reconnaît d’autres langues, mais peut se tromper sur une phrase courte."
        >
          {(control) => (
            <select
              id={control.id}
              className="ui-input voice-select"
              value={language}
              aria-describedby={control.describedBy}
              onChange={(event) => {
                if (isDictationLanguage(event.target.value)) store().setLanguage(event.target.value);
              }}
            >
              <option value="fr">Français</option>
              <option value="auto">Détection automatique</option>
            </select>
          )}
        </SettingsField>
        {canRemove ? (
          <div>
            <Button size="sm" variant="ghost" icon={<Trash2 />} busy={removing} onClick={() => setConfirmRemove(true)}>
              Supprimer le moteur de dictée
            </Button>
          </div>
        ) : null}
      </div>
      <MicrophoneTest />
      <p className="voice-keys">
        {shortcut ? (
          <>
            <Kbd keys={shortcut} /> ou le micro démarre puis termine la dictée
            <span aria-hidden="true">·</span>
          </>
        ) : null}
        <Kbd keys="Escape" /> annule l’enregistrement
      </p>
      <ConfirmDialog
        open={confirmRemove}
        title="Supprimer le moteur de dictée ?"
        message={`Whisper.cpp et son modèle (${formatBytes(status?.diskUsage ?? 0)}) seront effacés de cet ordinateur. Il faudra les télécharger de nouveau pour dicter.`}
        confirmLabel="Supprimer"
        danger
        busy={removing}
        onCancel={() => setConfirmRemove(false)}
        onConfirm={() => {
          void store()
            .remove()
            .finally(() => setConfirmRemove(false));
        }}
      />
    </SettingsGroup>
  );
}
