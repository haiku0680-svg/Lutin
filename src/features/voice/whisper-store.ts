/** L'instance de l'app du magasin du moteur de dictée, branchée sur Tauri. */
import { errorMessage } from '@/api/client';
import { createWhisperStore, isDictationLanguage, type WhisperStore } from '@/features/voice/create-whisper-store';
import { loadPreference, savePreference } from '@/lib/storage';
import {
  cancelWhisperDownload,
  downloadWhisper,
  onWhisperProgress,
  removeWhisper,
  whisperStatus,
} from '@/platform/backend';
import { useAppStore } from '@/state/app-store';

const LANGUAGE_KEY = 'dictation.language';

export const useWhisperStore: WhisperStore = createWhisperStore({
  status: whisperStatus,
  download: downloadWhisper,
  cancel: cancelWhisperDownload,
  remove: removeWhisper,
  onProgress: onWhisperProgress,
  loadLanguage: () => loadPreference(LANGUAGE_KEY, 'fr', isDictationLanguage),
  saveLanguage: (language) => savePreference(LANGUAGE_KEY, language),
  message: errorMessage,
  onRemoveError: (error) => useAppStore.getState().reportError('Impossible de supprimer le moteur de dictée', error),
});
