/**
 * État de la synthèse vocale : voix disponibles, préférences, lecture en cours.
 *
 * La fabrique reçoit la plateforme, le stockage et le signalement d'erreur pour être
 * testable sans navigateur ; l'app n'utilise que l'instance de `voice-store.ts`.
 */
import { create, type StoreApi, type UseBoundStore } from 'zustand';
import { SpeechPlayer, type SpeechPlatform } from '@/features/voice/speech-engine';
import { speechChunks } from '@/features/voice/speech-text';
import {
  DEFAULT_VOICE_PREFS,
  normalizeVoicePrefs,
  pickVoice,
  sortVoices,
  toVoiceOption,
  type VoiceOption,
  type VoicePrefs,
} from '@/features/voice/voice-prefs';

/**
 * Chrome ne remplit la liste des voix qu'après l'événement `voiceschanged`, parfois une
 * seconde après le démarrage. Passé ce délai sans aucune voix, on l'annonce.
 */
export const VOICES_WAIT_MS = 2_500;

/** Phrase du bouton « Essayer » des réglages. */
export const SAMPLE_TEXT =
  'Bonjour, je suis le lutin. Voici comment je vous lirai les réponses de l’agent, à la vitesse et sur le ton choisis.';
export const SAMPLE_KEY = 'voice:sample';

export type VoiceSupport = 'unsupported' | 'loading' | 'no-voices' | 'ready';

export interface Reading {
  /** Ce qui est lu : un tour (`TurnEnd`), l'essai des réglages… ; sert aux boutons bascule. */
  key: string;
  /** Description courte pour la barre d'état. */
  title: string;
}

export interface VoiceState {
  support: VoiceSupport;
  /** Voix disponibles, françaises d'abord. */
  voices: VoiceOption[];
  prefs: VoicePrefs;
  reading: Reading | null;

  /** Détecte la synthèse et suit l'arrivée des voix. Sans effet au second appel. */
  init: () => void;
  /** Lit du Markdown (nettoyé et découpé). Renvoie faux s'il n'y avait rien à lire. */
  speak: (markdown: string, reading: Reading) => boolean;
  /** Arrête la lecture ; renvoie vrai s'il y en avait une. */
  stop: () => boolean;
  /** Arrête si `key` est en cours de lecture, sinon la lance. */
  toggle: (markdown: string, reading: Reading) => void;
  updatePrefs: (patch: Partial<VoicePrefs>) => void;
}

export interface VoiceStoreDeps {
  platform: SpeechPlatform | null;
  loadPrefs: () => VoicePrefs;
  savePrefs: (prefs: VoicePrefs) => void;
  onError: (reason: string) => void;
  /** Minuterie injectable pour les tests. */
  setTimer?: (callback: () => void, ms: number) => void;
}

export type VoiceStore = UseBoundStore<StoreApi<VoiceState>>;

export function createVoiceStore(deps: VoiceStoreDeps): VoiceStore {
  const { platform } = deps;
  const player = platform ? new SpeechPlayer(platform) : null;
  const setTimer = deps.setTimer ?? ((callback, ms) => void setTimeout(callback, ms));
  let initialized = false;

  return create<VoiceState>()((set, get) => {
    const refreshVoices = (): void => {
      if (!platform) return;
      const voices = sortVoices(platform.synth.getVoices().map(toVoiceOption));
      if (voices.length > 0) set({ voices, support: 'ready' });
      else set({ voices, support: get().support === 'ready' ? 'no-voices' : get().support });
    };

    return {
      support: platform ? 'loading' : 'unsupported',
      voices: [],
      prefs: DEFAULT_VOICE_PREFS,
      reading: null,

      init: () => {
        if (initialized) return;
        initialized = true;
        set({ prefs: deps.loadPrefs() });
        if (!platform) return;
        platform.synth.addEventListener('voiceschanged', refreshVoices);
        refreshVoices();
        setTimer(() => {
          if (get().support === 'loading') set({ support: 'no-voices' });
        }, VOICES_WAIT_MS);
      },

      speak: (markdown, reading) => {
        if (!player || !platform || get().support !== 'ready') return false;
        const chunks = speechChunks(markdown);
        if (chunks.length === 0) return false;
        const { prefs, voices } = get();
        const option = pickVoice(voices, prefs.voiceURI);
        // L'énoncé prend la voix native : celle que l'API renvoie, pas notre copie.
        const voice = option ? (platform.synth.getVoices().find((item) => item.voiceURI === option.uri) ?? null) : null;
        set({ reading });
        player.play(
          chunks,
          { voice, lang: voice?.lang || 'fr-FR', rate: prefs.rate, pitch: prefs.pitch, volume: prefs.volume },
          {
            onEnd: () => {
              if (get().reading === reading) set({ reading: null });
            },
            onError: (reason) => {
              if (get().reading === reading) set({ reading: null });
              deps.onError(reason);
            },
          },
        );
        return true;
      },

      stop: () => {
        const was = get().reading !== null;
        player?.stop();
        if (was) set({ reading: null });
        return was;
      },

      toggle: (markdown, reading) => {
        if (get().reading?.key === reading.key) get().stop();
        else get().speak(markdown, reading);
      },

      updatePrefs: (patch) => {
        const prefs = normalizeVoicePrefs({ ...get().prefs, ...patch });
        set({ prefs });
        deps.savePrefs(prefs);
      },
    };
  });
}
