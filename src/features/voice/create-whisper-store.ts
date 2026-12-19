/**
 * État du moteur de dictée (whisper.cpp) : installé ou non, téléchargement en cours, langue
 * choisie. Partagé par les réglages et par le dialogue d'installation du compositeur.
 *
 * La fabrique reçoit ses dépendances pour être testable sans Tauri ; l'app n'utilise que
 * l'instance de `whisper-store.ts`.
 */
import { create, type StoreApi, type UseBoundStore } from 'zustand';
import type { DictationLanguage, WhisperProgress, WhisperStatus } from '@/platform/backend';

export interface WhisperState {
  /** `null` tant que l'état n'a pas été lu. */
  status: WhisperStatus | null;
  /** L'état n'a pas pu être lu. */
  statusError: string | null;
  /** Vrai pendant un téléchargement lancé depuis l'interface. */
  downloading: boolean;
  /** Dernier avancement reçu ; `null` avant le premier. */
  progress: WhisperProgress | null;
  /** Échec du dernier téléchargement (une annulation n'en est pas un). */
  downloadError: string | null;
  removing: boolean;
  language: DictationLanguage;

  /** Relit l'état sur le disque. Renvoie `null` s'il est illisible. */
  refresh: () => Promise<WhisperStatus | null>;
  /** Télécharge ce qui manque. Vrai si la dictée est prête à la fin. */
  download: () => Promise<boolean>;
  cancel: () => Promise<void>;
  /** Supprime le moteur et le modèle. Vrai si c'est fait. */
  remove: () => Promise<boolean>;
  setLanguage: (language: DictationLanguage) => void;
}

export interface WhisperStoreDeps {
  status: () => Promise<WhisperStatus>;
  download: () => Promise<WhisperStatus>;
  cancel: () => Promise<boolean>;
  remove: () => Promise<WhisperStatus>;
  onProgress: (handler: (progress: WhisperProgress) => void) => Promise<() => void>;
  loadLanguage: () => DictationLanguage;
  saveLanguage: (language: DictationLanguage) => void;
  message: (error: unknown) => string;
  /** Échec de la suppression : il n'a pas d'autre endroit où s'afficher. */
  onRemoveError: (error: unknown) => void;
}

export type WhisperStore = UseBoundStore<StoreApi<WhisperState>>;

export const isDictationLanguage = (value: unknown): value is DictationLanguage => value === 'fr' || value === 'auto';

/** L'erreur est-elle l'annulation demandée par l'utilisateur ? */
export function isCancellation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { kind?: unknown }).kind === 'cancelled';
}

/** Part déjà téléchargée, entre 0 et 1. */
export function progressRatio(progress: WhisperProgress | null): number {
  if (!progress || progress.total <= 0) return 0;
  return Math.min(1, Math.max(0, progress.received / progress.total));
}

export function createWhisperStore(deps: WhisperStoreDeps): WhisperStore {
  return create<WhisperState>()((set, get) => ({
    status: null,
    statusError: null,
    downloading: false,
    progress: null,
    downloadError: null,
    removing: false,
    language: deps.loadLanguage(),

    refresh: async () => {
      try {
        const status = await deps.status();
        set({ status, statusError: null });
        return status;
      } catch (error) {
        set({ statusError: deps.message(error) });
        return null;
      }
    },

    download: async () => {
      if (get().downloading) return false;
      set({ downloading: true, progress: null, downloadError: null });
      let unlisten = (): void => undefined;
      try {
        unlisten = await deps.onProgress((progress) => {
          if (get().downloading) set({ progress });
        });
        const status = await deps.download();
        set({ status, statusError: null });
        return status.ready;
      } catch (error) {
        if (!isCancellation(error)) set({ downloadError: deps.message(error) });
        return false;
      } finally {
        unlisten();
        set({ downloading: false, progress: null });
        // Annulé ou échoué : le `.part` gardé pour la reprise change la place occupée.
        if (get().status?.ready !== true) await get().refresh();
      }
    },

    cancel: async () => {
      if (!get().downloading) return;
      try {
        await deps.cancel();
      } catch (error) {
        set({ downloadError: deps.message(error) });
      }
    },

    remove: async () => {
      if (get().downloading || get().removing) return false;
      set({ removing: true });
      try {
        const status = await deps.remove();
        set({ status, statusError: null, downloadError: null });
        return true;
      } catch (error) {
        deps.onRemoveError(error);
        return false;
      } finally {
        set({ removing: false });
      }
    },

    setLanguage: (language) => {
      set({ language });
      deps.saveLanguage(language);
    },
  }));
}
