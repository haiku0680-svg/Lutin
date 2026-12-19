import { describe, expect, it, vi } from 'vitest';
import { SpeechPlayer, type SpeechPlatform, type SynthLike, type UtteranceLike } from '@/features/voice/speech-engine';
import { DEFAULT_VOICE_PREFS, normalizeVoicePrefs, type VoiceLike, type VoicePrefs } from '@/features/voice/voice-prefs';
import { createVoiceStore, SAMPLE_KEY, SAMPLE_TEXT, VOICES_WAIT_MS } from '@/features/voice/create-voice-store';

/** Fausse synthèse : retient ce qu'on lui confie, et laisse le test finir chaque énoncé. */
class FakeSynth implements SynthLike {
  spoken: UtteranceLike[] = [];
  cancels = 0;
  voices: VoiceLike[] = [];
  private listeners = new Set<() => void>();

  speak(utterance: UtteranceLike): void {
    this.spoken.push(utterance);
  }

  cancel(): void {
    this.cancels += 1;
  }

  getVoices(): readonly VoiceLike[] {
    return this.voices;
  }

  addEventListener(_type: 'voiceschanged', listener: () => void): void {
    this.listeners.add(listener);
  }

  removeEventListener(_type: 'voiceschanged', listener: () => void): void {
    this.listeners.delete(listener);
  }

  announceVoices(voices: VoiceLike[]): void {
    this.voices = voices;
    for (const listener of this.listeners) listener();
  }

  /** Termine l'énoncé le plus récent. */
  finishLast(): void {
    this.spoken[this.spoken.length - 1]?.onend?.();
  }
}

function fakePlatform(): { synth: FakeSynth; platform: SpeechPlatform } {
  const synth = new FakeSynth();
  return {
    synth,
    platform: {
      synth,
      createUtterance: (text) => ({
        text,
        lang: '',
        voice: null,
        rate: 1,
        pitch: 1,
        volume: 1,
        onend: null,
        onerror: null,
      }),
    },
  };
}

const settings = { voice: null, lang: 'fr-FR', rate: 1.2, pitch: 0.8, volume: 0.5 };

describe('lecteur', () => {
  it('enchaîne les morceaux un par un avec les réglages demandés', () => {
    const { synth, platform } = fakePlatform();
    const player = new SpeechPlayer(platform);
    const onEnd = vi.fn();
    player.play(['Un.', 'Deux.'], settings, { onEnd, onError: vi.fn() });

    expect(synth.spoken.map((item) => item.text)).toEqual(['Un.']);
    expect(synth.spoken[0]).toMatchObject({ lang: 'fr-FR', rate: 1.2, pitch: 0.8, volume: 0.5 });
    expect(player.playing).toBe(true);

    synth.finishLast();
    expect(synth.spoken.map((item) => item.text)).toEqual(['Un.', 'Deux.']);
    expect(onEnd).not.toHaveBeenCalled();

    synth.finishLast();
    expect(onEnd).toHaveBeenCalledOnce();
    expect(player.playing).toBe(false);
  });

  it('s’arrête net, et ignore ensuite les rappels de l’énoncé coupé', () => {
    const { synth, platform } = fakePlatform();
    const player = new SpeechPlayer(platform);
    const onEnd = vi.fn();
    const onError = vi.fn();
    player.play(['Un.', 'Deux.'], settings, { onEnd, onError });
    const cancelsBefore = synth.cancels;

    expect(player.stop()).toBe(true);
    expect(synth.cancels).toBe(cancelsBefore + 1);
    synth.spoken[0]?.onerror?.({ error: 'interrupted' });
    synth.finishLast();

    expect(synth.spoken).toHaveLength(1);
    expect(onEnd).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
    expect(player.stop()).toBe(false);
  });

  it('une nouvelle lecture remplace la précédente', () => {
    const { synth, platform } = fakePlatform();
    const player = new SpeechPlayer(platform);
    const first = vi.fn();
    player.play(['Ancien.', 'Suite.'], settings, { onEnd: first, onError: vi.fn() });
    player.play(['Nouveau.'], settings, { onEnd: vi.fn(), onError: vi.fn() });
    synth.spoken[0]?.onend?.();

    expect(synth.spoken.map((item) => item.text)).toEqual(['Ancien.', 'Nouveau.']);
    expect(first).not.toHaveBeenCalled();
  });

  it('signale une vraie erreur et arrête la file', () => {
    const { synth, platform } = fakePlatform();
    const player = new SpeechPlayer(platform);
    const onError = vi.fn();
    player.play(['Un.', 'Deux.'], settings, { onEnd: vi.fn(), onError });
    synth.spoken[0]?.onerror?.({ error: 'synthesis-failed' });

    expect(onError).toHaveBeenCalledWith('synthesis-failed');
    expect(player.playing).toBe(false);
    synth.spoken[0]?.onend?.();
    expect(synth.spoken).toHaveLength(1);
  });

  it('une interruption venue d’ailleurs termine la lecture sans erreur', () => {
    const { synth, platform } = fakePlatform();
    const player = new SpeechPlayer(platform);
    const onEnd = vi.fn();
    const onError = vi.fn();
    player.play(['Un.', 'Deux.'], settings, { onEnd, onError });
    synth.spoken[0]?.onerror?.({ error: 'interrupted' });

    expect(onEnd).toHaveBeenCalledOnce();
    expect(onError).not.toHaveBeenCalled();
  });
});

const VOICES: VoiceLike[] = [
  { voiceURI: 'zira', name: 'Zira', lang: 'en-US', localService: true, default: true },
  { voiceURI: 'hortense', name: 'Hortense', lang: 'fr-FR', localService: true, default: false },
];

function makeStore(initial: Partial<VoicePrefs> = {}) {
  const { synth, platform } = fakePlatform();
  const saved: VoicePrefs[] = [];
  const timers: (() => void)[] = [];
  const errors: string[] = [];
  const store = createVoiceStore({
    platform,
    loadPrefs: () => normalizeVoicePrefs({ ...DEFAULT_VOICE_PREFS, ...initial }),
    savePrefs: (prefs) => saved.push(prefs),
    onError: (reason) => errors.push(reason),
    setTimer: (callback) => timers.push(callback),
  });
  return { synth, store, saved, timers, errors };
}

describe('magasin de la voix', () => {
  it('sans synthèse, se déclare non disponible et ne lit rien', () => {
    const store = createVoiceStore({
      platform: null,
      loadPrefs: () => DEFAULT_VOICE_PREFS,
      savePrefs: vi.fn(),
      onError: vi.fn(),
    });
    store.getState().init();
    expect(store.getState().support).toBe('unsupported');
    expect(store.getState().speak('Bonjour', { key: 'k', title: 't' })).toBe(false);
  });

  it('attend l’événement voiceschanged quand la liste est vide au départ', () => {
    const { synth, store, timers } = makeStore();
    store.getState().init();
    expect(store.getState().support).toBe('loading');

    synth.announceVoices(VOICES);
    expect(store.getState().support).toBe('ready');
    expect(store.getState().voices.map((voice) => voice.name)).toEqual(['Hortense', 'Zira']);

    // Le délai de garde, une fois les voix arrivées, ne change plus rien.
    for (const timer of timers) timer();
    expect(store.getState().support).toBe('ready');
  });

  it('annonce l’absence de voix passé le délai', () => {
    const { store, timers } = makeStore();
    store.getState().init();
    expect(timers).toHaveLength(1);
    for (const timer of timers) timer();
    expect(store.getState().support).toBe('no-voices');
    expect(VOICES_WAIT_MS).toBeGreaterThan(0);
  });

  it('lit avec la voix française par défaut, dans sa langue, et suit la lecture en cours', () => {
    const { synth, store } = makeStore({ rate: 1.5 });
    synth.voices = VOICES;
    store.getState().init();

    expect(store.getState().speak('# Titre\n\nTexte.', { key: 'tour-1', title: 'Lecture' })).toBe(true);
    expect(store.getState().reading?.key).toBe('tour-1');
    expect(synth.spoken[0]).toMatchObject({ text: 'Titre.', lang: 'fr-FR', rate: 1.5 });
    expect(synth.spoken[0]?.voice?.voiceURI).toBe('hortense');

    synth.finishLast();
    synth.finishLast();
    expect(store.getState().reading).toBeNull();
  });

  it('prend la voix choisie, et la langue de cette voix', () => {
    const { synth, store } = makeStore({ voiceURI: 'zira' });
    synth.voices = VOICES;
    store.getState().init();
    store.getState().speak('Hello.', { key: 'k', title: 't' });
    expect(synth.spoken[0]).toMatchObject({ lang: 'en-US' });
    expect(synth.spoken[0]?.voice?.voiceURI).toBe('zira');
  });

  it('bascule : un second appel sur la même lecture l’arrête', () => {
    const { synth, store } = makeStore();
    synth.voices = VOICES;
    store.getState().init();
    store.getState().toggle(SAMPLE_TEXT, { key: SAMPLE_KEY, title: 'Essai' });
    expect(store.getState().reading?.key).toBe(SAMPLE_KEY);
    store.getState().toggle(SAMPLE_TEXT, { key: SAMPLE_KEY, title: 'Essai' });
    expect(store.getState().reading).toBeNull();
    expect(store.getState().stop()).toBe(false);
  });

  it('ne lit pas un texte qui ne contient rien de prononçable', () => {
    const { synth, store } = makeStore();
    synth.voices = VOICES;
    store.getState().init();
    expect(store.getState().speak('  \n\n', { key: 'k', title: 't' })).toBe(false);
    expect(store.getState().reading).toBeNull();
  });

  it('remonte une erreur de synthèse et libère l’indicateur', () => {
    const { synth, store, errors } = makeStore();
    synth.voices = VOICES;
    store.getState().init();
    store.getState().speak('Bonjour.', { key: 'k', title: 't' });
    synth.spoken[0]?.onerror?.({ error: 'audio-busy' });
    expect(errors).toEqual(['audio-busy']);
    expect(store.getState().reading).toBeNull();
  });

  it('enregistre les préférences, bornées', () => {
    const { store, saved } = makeStore();
    store.getState().init();
    store.getState().updatePrefs({ autoRead: true, rate: 9 });
    expect(store.getState().prefs).toMatchObject({ autoRead: true, rate: 2 });
    expect(saved[saved.length - 1]).toMatchObject({ autoRead: true, rate: 2 });
  });
});
