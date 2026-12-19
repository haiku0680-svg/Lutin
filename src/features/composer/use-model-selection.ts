import type { ModelInfo, ModelRef, SessionID } from '@/api/types';
import { effectiveModelRef } from '@/features/composer/models';
import { findModel, useAppStore } from '@/state/app-store';
import { useSession, useSessionStore } from '@/state/session-store';

export interface ModelSelection {
  /** Modèle qui servira au prochain envoi ; `null` tant que rien n'est connu. */
  ref: ModelRef | null;
  /** Sa fiche dans le catalogue, s'il y figure. */
  model: ModelInfo | undefined;
  /** Change de modèle (ou de niveau de réflexion) : conversation ouverte, sinon brouillon. */
  apply: (next: ModelRef) => void;
}

/** Modèle en vigueur pour le compositeur, et de quoi en changer. */
export function useModelSelection(sessionID: SessionID | null): ModelSelection {
  const session = useSession(sessionID);
  const models = useAppStore((state) => state.catalog.models);
  const defaultModel = useAppStore((state) => state.catalog.defaultModel);
  const draftModel = useAppStore((state) => state.draft.model);

  const ref = effectiveModelRef(sessionID !== null, session?.model, draftModel, defaultModel);
  // Le modèle par défaut du serveur peut ne pas figurer dans la liste filtrée du catalogue.
  const model =
    findModel(models, ref) ??
    (defaultModel && ref && defaultModel.id === ref.id && defaultModel.providerID === ref.providerID ? defaultModel : undefined);

  const apply = (next: ModelRef): void => {
    useAppStore.getState().setAutoModelEnabled(false);
    if (sessionID === null) {
      useAppStore.getState().setDraft({ model: next });
      return;
    }
    useSessionStore
      .getState()
      .switchModel(sessionID, next)
      .catch((error: unknown) => useAppStore.getState().reportError('Changement de modèle impossible', error));
  };

  return { ref, model, apply };
}
