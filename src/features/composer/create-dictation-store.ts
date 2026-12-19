/**
 * État de la dictée du compositeur : un premier clic ouvre le micro, un second l'arrête et
 * lance la transcription locale (whisper), dont le texte est inséré au curseur. Échap
 * annule l'enregistrement. Sans moteur installé, le clic ouvre le dialogue d'installation.
 *
 * La fabrique reçoit ses dépendances pour être testable sans micro, Tauri ni DOM ; l'app
 * n'utilise que l'instance de `dictation-store.ts`.
 */
import { create, type StoreApi, type UseBoundStore } from 'zustand';
import type { RecordedAudio, Recording } from '@/features/voice/microphone';

/** En deçà, c'est un clic de trop plutôt qu'une phrase : rien n'est envoyé à whisper. */
export const MIN_RECORDING_MS = 300;

/** Au-delà, l'enregistrement s'arrête et part à la transcription de lui-même. */
export const MAX_RECORDING_MS = 5 * 60_000;

export type DictationPhase = 'idle' | 'starting' | 'recording' | 'transcribing';

/** Ce qui a échoué, pour choisir le titre et le message affichés. */
export type DictationFailure = 'engine' | 'microphone' | 'transcription';

export interface DictationState {
  phase: DictationPhase;
  /** Niveau sonore du micro (0 à 1), pendant l'enregistrement. */
  level: number;
  /** Début de l'enregistrement (horloge de `now`), pour afficher sa durée. */
  startedAt: number | null;
  /** Le moteur manque : le dialogue d'installation est ouvert. */
  setupOpen: boolean;
  /** Ouvre le micro, ou l'arrête et transcrit. */
  toggle: () => Promise<void>;
  /** Abandonne l'enregistrement en cours, sans rien transcrire. */
  cancel: () => void;
  closeSetup: () => void;
}

export interface DictationStoreDeps {
  /** Moteur et modèle installés ? Relu à chaque début de dictée. */
  engineReady: () => Promise<boolean>;
  startRecording: (onLevel: (level: number) => void) => Promise<Recording>;
  transcribe: (audio: RecordedAudio) => Promise<string>;
  /** Insère le texte reconnu au curseur du compositeur. */
  insert: (text: string) => void;
  /** Rien à insérer : enregistrement trop court, ou silence. */
  onEmpty: (reason: 'short' | 'silent') => void;
  onError: (failure: DictationFailure, error: unknown) => void;
  /** Échap annule : appelle `onEscape` et renvoie de quoi cesser d'écouter. */
  watchEscape: (onEscape: () => void) => () => void;
  now?: () => number;
}

export type DictationStore = UseBoundStore<StoreApi<DictationState>>;

/** Durée d'enregistrement affichée : « 0:07 », « 2:15 ». */
export function formatElapsed(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

export function createDictationStore(deps: DictationStoreDeps): DictationStore {
  const now = deps.now ?? (() => Date.now());
  let recording: Recording | null = null;
  let stopWatchingEscape: (() => void) | null = null;
  let limitTimer: ReturnType<typeof setTimeout> | null = null;

  const releaseRecording = (): Recording | null => {
    const current = recording;
    recording = null;
    stopWatchingEscape?.();
    stopWatchingEscape = null;
    if (limitTimer !== null) clearTimeout(limitTimer);
    limitTimer = null;
    return current;
  };

  return create<DictationState>()((set, get) => {
    const finish = async (): Promise<void> => {
      if (get().phase !== 'recording') return;
      const current = releaseRecording();
      set({ phase: 'transcribing', level: 0, startedAt: null });
      try {
        if (!current) return;
        const audio = await current.stop();
        if ((audio.samples.length / audio.sampleRate) * 1000 < MIN_RECORDING_MS) {
          deps.onEmpty('short');
          return;
        }
        const text = (await deps.transcribe(audio)).trim();
        if (text === '') deps.onEmpty('silent');
        else deps.insert(text);
      } catch (error) {
        deps.onError('transcription', error);
      } finally {
        set({ phase: 'idle' });
      }
    };

    return {
      phase: 'idle',
      level: 0,
      startedAt: null,
      setupOpen: false,

      toggle: async () => {
        const { phase } = get();
        if (phase === 'recording') return finish();
        if (phase !== 'idle') return;
        set({ phase: 'starting' });

        let ready: boolean;
        try {
          ready = await deps.engineReady();
        } catch (error) {
          set({ phase: 'idle' });
          deps.onError('engine', error);
          return;
        }
        if (!ready) {
          set({ phase: 'idle', setupOpen: true });
          return;
        }

        let started: Recording;
        try {
          started = await deps.startRecording((level) => {
            if (get().phase === 'recording') set({ level });
          });
        } catch (error) {
          set({ phase: 'idle' });
          deps.onError('microphone', error);
          return;
        }
        // Annulé pendant l'ouverture du micro : on le referme aussitôt.
        if (get().phase !== 'starting') {
          started.cancel();
          return;
        }
        recording = started;
        stopWatchingEscape = deps.watchEscape(() => get().cancel());
        limitTimer = setTimeout(() => void finish(), MAX_RECORDING_MS);
        set({ phase: 'recording', level: 0, startedAt: now() });
      },

      cancel: () => {
        const { phase } = get();
        if (phase === 'recording') {
          releaseRecording()?.cancel();
          set({ phase: 'idle', level: 0, startedAt: null });
        } else if (phase === 'starting') {
          set({ phase: 'idle' });
        }
      },

      closeSetup: () => set({ setupOpen: false }),
    };
  });
}
