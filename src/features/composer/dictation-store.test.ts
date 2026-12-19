import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createDictationStore,
  formatElapsed,
  MAX_RECORDING_MS,
  type DictationStoreDeps,
} from '@/features/composer/create-dictation-store';
import type { RecordedAudio, Recording } from '@/features/voice/microphone';

const SECOND: RecordedAudio = { samples: new Float32Array(16_000), sampleRate: 16_000 };

/** Un micro factice : on lui fait « entendre » un niveau, il rend `audio` à l'arrêt. */
function fakeMicrophone(audio: RecordedAudio = SECOND) {
  let emitLevel: (level: number) => void = () => undefined;
  const recording = { stop: vi.fn(() => Promise.resolve(audio)), cancel: vi.fn() } satisfies Recording;
  const start = vi.fn((onLevel: (level: number) => void) => {
    emitLevel = onLevel;
    return Promise.resolve<Recording>(recording);
  });
  return { recording, start, level: (value: number) => emitLevel(value) };
}

function setup(overrides: Partial<DictationStoreDeps> = {}, audio?: RecordedAudio) {
  const microphone = fakeMicrophone(audio);
  const stopWatching = vi.fn();
  let escape: () => void = () => undefined;
  const deps = {
    engineReady: vi.fn(() => Promise.resolve(true)),
    startRecording: microphone.start,
    transcribe: vi.fn(() => Promise.resolve(' Bonjour le lutin. ')),
    insert: vi.fn(),
    onEmpty: vi.fn(),
    onError: vi.fn(),
    watchEscape: vi.fn((onEscape: () => void) => {
      escape = onEscape;
      return stopWatching;
    }),
    now: () => 1_000,
    ...overrides,
  };
  return { deps, microphone, stopWatching, pressEscape: () => escape(), store: createDictationStore(deps) };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('dictée locale', () => {
  it('enregistre au premier clic, transcrit et insère au second', async () => {
    const { deps, microphone, store } = setup();
    await store.getState().toggle();
    expect(store.getState()).toMatchObject({ phase: 'recording', startedAt: 1_000 });
    expect(deps.watchEscape).toHaveBeenCalledOnce();

    await store.getState().toggle();
    expect(microphone.recording.stop).toHaveBeenCalledOnce();
    expect(deps.transcribe).toHaveBeenCalledWith(SECOND);
    // Les espaces autour du texte de whisper ne sont pas insérés.
    expect(deps.insert).toHaveBeenCalledWith('Bonjour le lutin.');
    expect(store.getState()).toMatchObject({ phase: 'idle', level: 0, startedAt: null });
  });

  it('passe par « transcription » pendant que whisper travaille', async () => {
    let finish: (text: string) => void = () => undefined;
    const transcribe = vi.fn(
      () =>
        new Promise<string>((resolve) => {
          finish = resolve;
        }),
    );
    const { deps, store } = setup({ transcribe });
    await store.getState().toggle();
    const done = store.getState().toggle();
    await vi.waitFor(() => expect(transcribe).toHaveBeenCalled());
    expect(store.getState().phase).toBe('transcribing');
    // Un clic pendant la transcription ne relance rien.
    await store.getState().toggle();
    expect(deps.engineReady).toHaveBeenCalledOnce();
    finish('texte');
    await done;
    expect(store.getState().phase).toBe('idle');
    expect(deps.insert).toHaveBeenCalledWith('texte');
  });

  it('suit le niveau du micro pendant l’écoute seulement', async () => {
    const { microphone, store } = setup();
    await store.getState().toggle();
    microphone.level(0.7);
    expect(store.getState().level).toBe(0.7);
    store.getState().cancel();
    microphone.level(0.9);
    expect(store.getState().level).toBe(0);
  });

  it('Échap annule : rien n’est transcrit et le micro est fermé', async () => {
    const { deps, microphone, stopWatching, pressEscape, store } = setup();
    await store.getState().toggle();
    pressEscape();
    expect(microphone.recording.cancel).toHaveBeenCalledOnce();
    expect(stopWatching).toHaveBeenCalledOnce();
    expect(deps.transcribe).not.toHaveBeenCalled();
    expect(store.getState().phase).toBe('idle');
  });

  it('ouvre le dialogue d’installation quand le moteur manque, sans toucher au micro', async () => {
    const { deps, store } = setup({ engineReady: vi.fn(() => Promise.resolve(false)) });
    await store.getState().toggle();
    expect(deps.startRecording).not.toHaveBeenCalled();
    expect(store.getState()).toMatchObject({ phase: 'idle', setupOpen: true });
    store.getState().closeSetup();
    expect(store.getState().setupOpen).toBe(false);
  });

  it('signale un micro refusé et reste au repos', async () => {
    const refusal = new DOMException('refus', 'NotAllowedError');
    const { deps, store } = setup({ startRecording: vi.fn(() => Promise.reject(refusal)) });
    await store.getState().toggle();
    expect(deps.onError).toHaveBeenCalledWith('microphone', refusal);
    expect(deps.watchEscape).not.toHaveBeenCalled();
    expect(store.getState().phase).toBe('idle');
  });

  it('signale un état du moteur illisible', async () => {
    const failure = new Error('disque');
    const { deps, store } = setup({ engineReady: vi.fn(() => Promise.reject(failure)) });
    await store.getState().toggle();
    expect(deps.onError).toHaveBeenCalledWith('engine', failure);
    expect(store.getState().phase).toBe('idle');
  });

  it('signale l’échec de la transcription', async () => {
    const failure = new Error('whisper');
    const { deps, store } = setup({ transcribe: vi.fn(() => Promise.reject(failure)) });
    await store.getState().toggle();
    await store.getState().toggle();
    expect(deps.onError).toHaveBeenCalledWith('transcription', failure);
    expect(deps.insert).not.toHaveBeenCalled();
    expect(store.getState().phase).toBe('idle');
  });

  it('n’envoie pas un enregistrement trop court à whisper', async () => {
    const { deps, store } = setup({}, { samples: new Float32Array(1_600), sampleRate: 16_000 });
    await store.getState().toggle();
    await store.getState().toggle();
    expect(deps.transcribe).not.toHaveBeenCalled();
    expect(deps.onEmpty).toHaveBeenCalledWith('short');
  });

  it('prévient quand rien n’a été reconnu', async () => {
    const { deps, store } = setup({ transcribe: vi.fn(() => Promise.resolve('   ')) });
    await store.getState().toggle();
    await store.getState().toggle();
    expect(deps.insert).not.toHaveBeenCalled();
    expect(deps.onEmpty).toHaveBeenCalledWith('silent');
  });

  it('referme le micro s’il s’ouvre après une annulation', async () => {
    const microphone = fakeMicrophone();
    let open: () => void = () => undefined;
    const startRecording = vi.fn(
      () =>
        new Promise<Recording>((resolve) => {
          open = () => resolve(microphone.recording);
        }),
    );
    const { deps, store } = setup({ startRecording });
    const starting = store.getState().toggle();
    await vi.waitFor(() => expect(startRecording).toHaveBeenCalled());
    store.getState().cancel();
    open();
    await starting;
    expect(microphone.recording.cancel).toHaveBeenCalledOnce();
    expect(deps.watchEscape).not.toHaveBeenCalled();
    expect(store.getState().phase).toBe('idle');
  });

  it('termine de lui-même un enregistrement trop long', async () => {
    const { deps, stopWatching, store } = setup();
    await store.getState().toggle();
    await vi.advanceTimersByTimeAsync(MAX_RECORDING_MS);
    expect(deps.insert).toHaveBeenCalledWith('Bonjour le lutin.');
    expect(stopWatching).toHaveBeenCalledOnce();
    expect(store.getState().phase).toBe('idle');
  });

  it('ne laisse aucune minuterie après un arrêt manuel', async () => {
    const { store } = setup();
    await store.getState().toggle();
    await store.getState().toggle();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('durée affichée', () => {
  it('écrit minutes et secondes', () => {
    expect(formatElapsed(0)).toBe('0:00');
    expect(formatElapsed(7_900)).toBe('0:07');
    expect(formatElapsed(135_000)).toBe('2:15');
    expect(formatElapsed(-50)).toBe('0:00');
  });
});
