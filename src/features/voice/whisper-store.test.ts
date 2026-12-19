import { describe, expect, it, vi } from 'vitest';
import {
  createWhisperStore,
  isCancellation,
  isDictationLanguage,
  progressRatio,
  type WhisperStoreDeps,
} from '@/features/voice/create-whisper-store';
import type { WhisperProgress, WhisperStatus } from '@/platform/backend';

const MISSING: WhisperStatus = {
  ready: false,
  engineInstalled: false,
  modelInstalled: false,
  downloading: false,
  downloadSize: 157_119_893,
  diskUsage: 0,
  version: '1.9.6',
  model: 'ggml-base.bin',
};
const READY: WhisperStatus = { ...MISSING, ready: true, engineInstalled: true, modelInstalled: true, downloadSize: 0, diskUsage: 160_000_000 };

function setup(overrides: Partial<WhisperStoreDeps> = {}) {
  let emit: (progress: WhisperProgress) => void = () => undefined;
  const unlisten = vi.fn();
  const deps = {
    status: vi.fn(() => Promise.resolve(MISSING)),
    download: vi.fn(() => Promise.resolve(READY)),
    cancel: vi.fn(() => Promise.resolve(true)),
    remove: vi.fn(() => Promise.resolve(MISSING)),
    onProgress: vi.fn((handler: (progress: WhisperProgress) => void) => {
      emit = handler;
      return Promise.resolve(unlisten);
    }),
    loadLanguage: vi.fn(() => 'fr' as const),
    saveLanguage: vi.fn(),
    message: (error: unknown) => (error instanceof Error ? error.message : String(error)),
    onRemoveError: vi.fn(),
    ...overrides,
  };
  return { deps, unlisten, emit: (progress: WhisperProgress) => emit(progress), store: createWhisperStore(deps) };
}

describe('moteur de dictée', () => {
  it('lit l’état du disque', async () => {
    const { store } = setup();
    expect(store.getState().status).toBeNull();
    expect(await store.getState().refresh()).toEqual(MISSING);
    expect(store.getState().status).toEqual(MISSING);
  });

  it('garde l’erreur quand l’état est illisible', async () => {
    const { store } = setup({ status: vi.fn(() => Promise.reject(new Error('dossier inaccessible'))) });
    expect(await store.getState().refresh()).toBeNull();
    expect(store.getState().statusError).toBe('dossier inaccessible');
  });

  it('télécharge en suivant la progression, puis se désabonne', async () => {
    let finish: (status: WhisperStatus) => void = () => undefined;
    const download = vi.fn(
      () =>
        new Promise<WhisperStatus>((resolve) => {
          finish = resolve;
        }),
    );
    const { emit, unlisten, store } = setup({ download });
    const done = store.getState().download();
    await vi.waitFor(() => expect(download).toHaveBeenCalled());
    expect(store.getState().downloading).toBe(true);
    emit({ step: 'model', received: 50, total: 200 });
    expect(progressRatio(store.getState().progress)).toBe(0.25);
    // Un second clic pendant le téléchargement ne lance rien.
    expect(await store.getState().download()).toBe(false);
    finish(READY);
    expect(await done).toBe(true);
    expect(unlisten).toHaveBeenCalledOnce();
    expect(store.getState()).toMatchObject({ downloading: false, progress: null, status: READY, downloadError: null });
  });

  it('une annulation n’est pas une erreur, et l’état est relu', async () => {
    const cancelled = { kind: 'cancelled', message: 'Téléchargement annulé.' };
    const { deps, store } = setup({ download: vi.fn(() => Promise.reject(cancelled)) });
    expect(await store.getState().download()).toBe(false);
    expect(store.getState().downloadError).toBeNull();
    expect(deps.status).toHaveBeenCalled();
  });

  it('garde le message d’un échec de téléchargement', async () => {
    const { store } = setup({ download: vi.fn(() => Promise.reject(new Error('empreinte fausse'))) });
    expect(await store.getState().download()).toBe(false);
    expect(store.getState().downloadError).toBe('empreinte fausse');
    expect(store.getState().downloading).toBe(false);
  });

  it('n’annule que pendant un téléchargement', async () => {
    const { deps, store } = setup();
    await store.getState().cancel();
    expect(deps.cancel).not.toHaveBeenCalled();
  });

  it('supprime le moteur et signale un échec', async () => {
    const { deps, store } = setup();
    expect(await store.getState().remove()).toBe(true);
    expect(store.getState().status).toEqual(MISSING);
    const failure = new Error('fichier verrouillé');
    const failing = setup({ remove: vi.fn(() => Promise.reject(failure)) });
    expect(await failing.store.getState().remove()).toBe(false);
    expect(failing.deps.onRemoveError).toHaveBeenCalledWith(failure);
    expect(failing.store.getState().removing).toBe(false);
    expect(deps.onRemoveError).not.toHaveBeenCalled();
  });

  it('retient la langue choisie', () => {
    const { deps, store } = setup();
    expect(store.getState().language).toBe('fr');
    store.getState().setLanguage('auto');
    expect(store.getState().language).toBe('auto');
    expect(deps.saveLanguage).toHaveBeenCalledWith('auto');
  });
});

describe('utilitaires du moteur', () => {
  it('reconnaît les langues admises', () => {
    expect(isDictationLanguage('fr')).toBe(true);
    expect(isDictationLanguage('auto')).toBe(true);
    expect(isDictationLanguage('en')).toBe(false);
    expect(isDictationLanguage(null)).toBe(false);
  });

  it('reconnaît une annulation', () => {
    expect(isCancellation({ kind: 'cancelled' })).toBe(true);
    expect(isCancellation({ kind: 'busy' })).toBe(false);
    expect(isCancellation(new Error('x'))).toBe(false);
    expect(isCancellation(null)).toBe(false);
  });

  it('borne la part téléchargée', () => {
    expect(progressRatio(null)).toBe(0);
    expect(progressRatio({ step: 'engine', received: 5, total: 0 })).toBe(0);
    expect(progressRatio({ step: 'model', received: 300, total: 200 })).toBe(1);
  });
});
