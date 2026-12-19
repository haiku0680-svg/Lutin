/** L'instance de l'app du magasin de la voix, et ses raccourcis pour les composants. */
import { detectSpeechPlatform } from '@/features/voice/speech-engine';
import { createVoiceStore, type VoiceStore } from '@/features/voice/create-voice-store';
import { normalizeVoicePrefs, VOICE_PREFS_KEY } from '@/features/voice/voice-prefs';
import { loadPreference, savePreference } from '@/lib/storage';
import { useAppStore } from '@/state/app-store';

export { SAMPLE_KEY, SAMPLE_TEXT, type Reading, type VoiceSupport } from '@/features/voice/create-voice-store';

/** Toute forme est acceptée à la lecture : `normalizeVoicePrefs` fait le tri champ par champ. */
const anyValue = (value: unknown): value is unknown => value !== undefined;

export const useVoiceStore: VoiceStore = createVoiceStore({
  platform: detectSpeechPlatform(),
  loadPrefs: () => normalizeVoicePrefs(loadPreference<unknown>(VOICE_PREFS_KEY, null, anyValue)),
  savePrefs: (prefs) => savePreference(VOICE_PREFS_KEY, prefs),
  onError: (reason) => useAppStore.getState().toast('err', 'Lecture à voix haute interrompue', `La synthèse vocale a signalé : ${reason}.`),
});

/** Coupe la lecture en cours, s'il y en a une (envoi d'un message, Échap…). */
export function stopSpeaking(): boolean {
  return useVoiceStore.getState().stop();
}

/** Vrai si la synthèse est utilisable : les boutons de lecture n'apparaissent qu'alors. */
export function useVoiceReady(): boolean {
  return useVoiceStore((state) => state.support === 'ready');
}

/** Vrai pendant la lecture de `key`. */
export function useIsReading(key: string): boolean {
  return useVoiceStore((state) => state.reading?.key === key);
}
