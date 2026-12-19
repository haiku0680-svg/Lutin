/**
 * Brouillons du compositeur, un par conversation, gardés en mémoire le temps de la
 * session de travail. Le compositeur n'est pas recréé quand on change de conversation :
 * c'est la clé du brouillon qui change, et chaque conversation retrouve son texte.
 */
import { create } from 'zustand';
import type { SessionID } from '@/api/types';
import type { AttachedFile } from '@/features/composer/file-attachments';
import type { Attachment } from '@/features/composer/mentions';
import { loadPreference, savePreference } from '@/lib/storage';
import { normalizePath } from '@/lib/path';

export interface ComposerDraft {
  text: string;
  /** Pièces jointes choisies ; celles dont la mention a disparu du texte ne partent pas. */
  attachments: readonly Attachment[];
  /** Fichiers glissés, collés ou choisis : ils partent tous, mention ou pas. */
  files: readonly AttachedFile[];
}

/** Brouillon vide partagé : un sélecteur doit rendre le même objet d'un appel à l'autre. */
export const EMPTY_DRAFT: ComposerDraft = { text: '', attachments: [], files: [] };

/**
 * Clé du brouillon : la conversation ouverte, sinon la « nouvelle conversation » du
 * dossier courant (chaque projet garde la sienne).
 */
export function draftKey(sessionID: SessionID | null, directory: string | null): string {
  if (sessionID !== null) return `session:${sessionID}`;
  return `new:${directory ? normalizePath(directory).toLowerCase() : ''}`;
}

interface DraftState {
  drafts: Record<string, ComposerDraft>;
  /** Brouillons dont l'envoi est en cours : leur texte est figé jusqu'à la réponse. */
  sending: Record<string, true>;
  /**
   * Dernière insertion « venue d'ailleurs » (`composerInsert`) déjà placée dans un champ.
   * Gardée ici plutôt que dans le composant : s'il est recréé, il ne doit pas la rejouer.
   */
  handledInsert: number;

  setText: (key: string, text: string) => void;
  setAttachments: (key: string, attachments: readonly Attachment[]) => void;
  setFiles: (key: string, files: readonly AttachedFile[]) => void;
  clear: (key: string) => void;
  /** Rattache un brouillon (et son envoi en cours) à une autre clé : conversation tout juste créée. */
  move: (from: string, to: string) => void;
  setSending: (key: string, sending: boolean) => void;
  markInsertHandled: (nonce: number) => void;
}

function without<T>(record: Record<string, T>, key: string): Record<string, T> {
  if (!(key in record)) return record;
  const next = { ...record };
  delete next[key];
  return next;
}

const DRAFTS_KEY = 'composer.text-drafts';
function isTextDrafts(value: unknown): value is Record<string, string> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) &&
    Object.values(value).every((text: unknown) => typeof text === 'string');
}

const stored = typeof window === 'undefined' ? {} : loadPreference(DRAFTS_KEY, {}, isTextDrafts);
const initialDrafts = Object.fromEntries(
  Object.entries(stored).map(([key, text]) => [key, { ...EMPTY_DRAFT, text }]),
);

export const useDraftStore = create<DraftState>()((set, get) => {
  const patch = (key: string, change: Partial<ComposerDraft>): void => {
    const next = { ...(get().drafts[key] ?? EMPTY_DRAFT), ...change };
    // Un brouillon redevenu vide ne laisse pas de trace.
    const empty = next.text.length === 0 && next.attachments.length === 0 && next.files.length === 0;
    set({ drafts: empty ? without(get().drafts, key) : { ...get().drafts, [key]: next } });
  };

  return {
    drafts: initialDrafts,
    sending: {},
    handledInsert: 0,

    setText: (key, text) => {
      if ((get().drafts[key] ?? EMPTY_DRAFT).text !== text) patch(key, { text });
    },

    setAttachments: (key, attachments) => patch(key, { attachments }),

    setFiles: (key, files) => patch(key, { files }),

    clear: (key) => set({ drafts: without(get().drafts, key) }),

    move: (from, to) => {
      if (from === to) return;
      const { drafts, sending } = get();
      const draft = drafts[from];
      const rest = without(drafts, from);
      set({
        drafts: draft ? { ...rest, [to]: draft } : rest,
        sending: sending[from] ? { ...without(sending, from), [to]: true } : sending,
      });
    },

    setSending: (key, sending) =>
      set({ sending: sending ? { ...get().sending, [key]: true } : without(get().sending, key) }),

    markInsertHandled: (nonce) => {
      if (nonce > get().handledInsert) set({ handledInsert: nonce });
    },
  };
});

if (typeof window !== 'undefined') {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const persist = (): void => {
    clearTimeout(timer);
    timer = undefined;
    const texts = Object.entries(useDraftStore.getState().drafts)
      .filter(([, draft]) => draft.text.length > 0)
      .map(([key, draft]) => [key, draft.text]);
    savePreference(DRAFTS_KEY, Object.fromEntries(texts));
  };
  useDraftStore.subscribe((state, previous) => {
    if (state.drafts === previous.drafts) return;
    clearTimeout(timer);
    timer = setTimeout(persist, 300);
  });
  window.addEventListener('pagehide', () => { if (timer !== undefined) persist(); });
}
