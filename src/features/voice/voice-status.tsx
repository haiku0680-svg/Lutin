import { Square } from 'lucide-react';
import { stopSpeaking, useVoiceStore } from '@/features/voice/voice-store';
import '@/features/voice/voice.css';

const BARS = [0, 1, 2, 3] as const;

/** Indicateur de la barre d'état pendant une lecture à voix haute ; un clic l'arrête. */
export function VoiceStatus() {
  const reading = useVoiceStore((state) => state.reading);
  if (reading === null) return null;
  return (
    <button
      type="button"
      className="shell-status-item shell-status-button voice-status"
      title="Arrêter la lecture (Échap)"
      aria-label={`${reading.title} — arrêter la lecture`}
      onClick={() => stopSpeaking()}
    >
      <span className="voice-bars" aria-hidden="true">
        {BARS.map((bar) => (
          <i key={bar} />
        ))}
      </span>
      <span className="truncate">{reading.title}</span>
      <Square aria-hidden="true" className="voice-status-stop" />
    </button>
  );
}
