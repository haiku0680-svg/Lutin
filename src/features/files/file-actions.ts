/**
 * Actions sur un fichier partagées par l'arbre, les onglets et l'en-tête de l'aperçu.
 * Chacune signale elle-même son échec : l'appelant n'a rien à rattraper.
 */
import { nativePath } from '@/features/files/file-paths';
import { revealInFileManager } from '@/platform/backend';
import { useAppStore } from '@/state/app-store';

/** Écrit la mention du fichier dans le message en cours de rédaction. */
export function mentionFile(path: string): void {
  useAppStore.getState().insertInComposer(`@${path} `);
}

/** Copie `text` et le confirme par une notification (`done` : « Chemin copié »). */
export function copyText(text: string, done: string): void {
  // Le premier maillon rattrape aussi l'absence de presse-papiers (contexte non sécurisé).
  Promise.resolve()
    .then(() => navigator.clipboard.writeText(text))
    .then(
      () => useAppStore.getState().toast('ok', done),
      (error: unknown) => useAppStore.getState().reportError('Copie impossible', error),
    );
}

/** Montre le fichier ou le dossier dans l'explorateur du système (application de bureau seulement). */
export function revealInExplorer(directory: string, path: string): void {
  revealInFileManager(nativePath(directory, path)).catch((error: unknown) =>
    useAppStore.getState().reportError('Impossible d’afficher l’élément dans l’explorateur', error),
  );
}
