import { Volume2, VolumeOff } from 'lucide-react';
import { useIsReading, useVoiceReady, useVoiceStore } from '@/features/voice/voice-store';
import { IconButton } from '@/ui/button';
import '@/features/voice/voice.css';

interface SpeakButtonProps {
  /** Markdown à lire ; il est nettoyé avant d'être confié à la voix. */
  text: string;
  /** Repère de ce qui est lu : le bouton devient « Arrêter » pendant cette lecture-là. */
  readingKey: string;
  size?: 'sm' | 'md';
  className?: string;
}

/**
 * Bouton « Lire à voix haute », qui devient « Arrêter la lecture » pendant qu'il lit.
 * Absent quand la synthèse vocale n'est pas disponible : un bouton qui ne ferait rien
 * n'a pas sa place.
 */
export function SpeakButton({ text, readingKey, size = 'sm', className }: SpeakButtonProps) {
  const ready = useVoiceReady();
  const reading = useIsReading(readingKey);
  const toggle = useVoiceStore((state) => state.toggle);
  if (!ready) return null;
  return (
    <IconButton
      label={reading ? 'Arrêter la lecture' : 'Lire à voix haute'}
      size={size}
      active={reading}
      className={className}
      data-reading={reading || undefined}
      onClick={() => toggle(text, { key: readingKey, title: 'Lecture de la réponse' })}
    >
      {reading ? <VolumeOff /> : <Volume2 />}
    </IconButton>
  );
}
