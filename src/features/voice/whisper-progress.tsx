import { progressRatio } from '@/features/voice/create-whisper-store';
import { formatBytes } from '@/lib/format';
import type { WhisperProgress } from '@/platform/backend';
import '@/features/voice/voice.css';

const STEP_LABELS: Record<WhisperProgress['step'], string> = {
  engine: 'Téléchargement du moteur',
  install: 'Installation du moteur',
  model: 'Téléchargement du modèle',
};

const percent = new Intl.NumberFormat('fr-FR', { style: 'percent', maximumFractionDigits: 0 });

/** Avancement du téléchargement du moteur de dictée. `null` : en attente du premier octet. */
export function WhisperProgressBar({ progress }: { progress: WhisperProgress | null }) {
  const ratio = progressRatio(progress);
  const label = progress ? STEP_LABELS[progress.step] : 'Connexion…';
  return (
    <div className="whisper-progress">
      <div className="whisper-progress-head">
        <span>{label}</span>
        {progress ? (
          <span className="whisper-progress-figures num">
            {formatBytes(progress.received)} / {formatBytes(progress.total)} · {percent.format(ratio)}
          </span>
        ) : null}
      </div>
      <div
        className="whisper-progress-track"
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(ratio * 100)}
      >
        <span className="whisper-progress-fill" style={{ width: `${ratio * 100}%` }} />
      </div>
    </div>
  );
}
