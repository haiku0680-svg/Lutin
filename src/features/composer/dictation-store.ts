/** L'instance de l'app du magasin de la dictée, branchée sur le micro, whisper et le compositeur. */
import { errorMessage } from '@/api/client';
import { createDictationStore, type DictationFailure, type DictationStore } from '@/features/composer/create-dictation-store';
import { draftKey, useDraftStore } from '@/features/composer/draft-store';
import { applyEdit, insertionEdit } from '@/features/composer/text-edit';
import { useSessionStore } from '@/state/session-store';
import { microphoneErrorMessage, startRecording } from '@/features/voice/microphone';
import { toWhisperWav } from '@/features/voice/wav-encoder';
import { useWhisperStore } from '@/features/voice/whisper-store';
import { transcribeWav } from '@/platform/backend';
import { useAppStore } from '@/state/app-store';
import { pushLayer } from '@/ui/layers';

/** Raccourci global de la dictée, partagé par le registre des actions et le bouton micro. */
export const DICTATION_SHORTCUT = 'Mod+Shift+M';

const FAILURE_TITLES: Record<DictationFailure, string> = {
  engine: 'Dictée indisponible',
  microphone: 'Micro indisponible',
  transcription: 'La transcription a échoué',
};

const app = () => useAppStore.getState();
const currentDraftKey = () => draftKey(useSessionStore.getState().activeID, app().directory);
let origin: string | null = null;

export const useDictationStore: DictationStore = createDictationStore({
  engineReady: async () => (await useWhisperStore.getState().refresh())?.ready === true,
  startRecording,
  transcribe: (audio) => transcribeWav(toWhisperWav(audio.samples, audio.sampleRate), useWhisperStore.getState().language),
  insert: (text) => {
    if (!origin || origin === currentDraftKey()) {
      app().insertInComposer(text);
      return;
    }
    const drafts = useDraftStore.getState();
    const previous = drafts.drafts[origin]?.text ?? '';
    const end = previous.length;
    drafts.setText(origin, applyEdit(previous, insertionEdit(previous, { start: end, end }, text)).text);
    app().toast('info', 'Dictée disponible', 'Le texte est dans le brouillon de départ.');
  },
  onEmpty: (reason) => {
    if (reason === 'short') {
      app().toast('info', 'Enregistrement trop court', 'Cliquez sur le micro, parlez, puis cliquez de nouveau pour terminer.');
    } else {
      app().toast('info', 'Aucune parole reconnue', 'Rien n’a été inséré. Vérifiez que le bon micro est actif dans Windows, puis réessayez.');
    }
  },
  onError: (failure, error) => {
    app().toast('err', FAILURE_TITLES[failure], failure === 'microphone' ? microphoneErrorMessage(error) : errorMessage(error));
  },
  // Une couche de la pile des surfaces : Échap annule la dictée avant d'atteindre le reste
  // de la page (arrêt de l'agent, lecture à voix haute).
  watchEscape: (onEscape) => pushLayer({ onEscape }).pop,
});

/** Donne le focus au compositeur (depuis n'importe quelle vue), puis bascule la dictée. */
export function toggleDictation(): Promise<void> {
  if (useDictationStore.getState().phase === 'idle') {
    origin = currentDraftKey();
    app().insertInComposer('');
  }
  return useDictationStore.getState().toggle();
}
