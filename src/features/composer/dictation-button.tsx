import { Mic } from 'lucide-react';
import type { DictationPhase } from '@/features/composer/create-dictation-store';
import { DICTATION_SHORTCUT, toggleDictation, useDictationStore } from '@/features/composer/dictation-store';
import { DictationSetupDialog } from '@/features/voice/dictation-setup-dialog';
import { LevelMeter } from '@/features/voice/level-meter';
import { dictationAvailable } from '@/platform/backend';
import { IconButton } from '@/ui/button';

interface DictationButtonProps {
  disabled: boolean;
}

const LABELS: Record<DictationPhase, string> = {
  idle: 'Dicter un message',
  starting: 'Ouverture du micro…',
  recording: 'Terminer la dictée',
  transcribing: 'Transcription en cours…',
};

/**
 * Le micro : un clic enregistre, un second termine et insère la transcription au curseur.
 * Pendant l'écoute, l'icône laisse place au vumètre. Absent hors de l'app de bureau sous
 * Windows : un bouton qui ne ferait rien n'a pas sa place.
 */
export function DictationButton({ disabled }: DictationButtonProps) {
  const phase = useDictationStore((state) => state.phase);
  const level = useDictationStore((state) => state.level);
  const setupOpen = useDictationStore((state) => state.setupOpen);
  if (!dictationAvailable()) return null;
  const recording = phase === 'recording';
  return (
    <>
      <IconButton
        label={LABELS[phase]}
        shortcut={DICTATION_SHORTCUT}
        active={recording}
        className="composer-dictate"
        data-phase={phase}
        // Désactivé seulement pour commencer : une écoute en cours doit toujours pouvoir finir.
        disabled={phase === 'starting' || phase === 'transcribing' || (disabled && !recording)}
        aria-busy={phase === 'transcribing' || undefined}
        // Le clic ne doit pas voler le focus au champ : le curseur reste où il était, et c'est
        // là que le texte dicté s'insérera.
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => void toggleDictation()}
      >
        {recording ? (
          <LevelMeter level={level} />
        ) : phase === 'idle' ? (
          <Mic aria-hidden="true" />
        ) : (
          <span className="ui-loader" aria-hidden="true" />
        )}
      </IconButton>
      <DictationSetupDialog
        open={setupOpen}
        shortcut={DICTATION_SHORTCUT}
        onClose={() => useDictationStore.getState().closeSetup()}
      />
    </>
  );
}
