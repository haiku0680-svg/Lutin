/**
 * Transforme ce que l'utilisateur apporte (chemins du bureau, fichiers d'un dépôt HTML5 ou
 * du presse-papiers) en pièces jointes, puis les range dans le brouillon. La logique pure
 * (limites, adresses, noms) est dans `file-attachments.ts` ; ici, les lectures.
 */
import { EMPTY_DRAFT, useDraftStore } from '@/features/composer/draft-store';
import {
  attachmentFromData,
  attachmentFromPath,
  canPreviewPath,
  mergeFiles,
  pastedName,
  problemSummary,
  sizeProblem,
  type AttachedFile,
} from '@/features/composer/file-attachments';
import { inspectPaths, readImagePreview } from '@/platform/backend';
import { useAppStore } from '@/state/app-store';

interface Gathered {
  files: AttachedFile[];
  problems: string[];
}

function readAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('Lecture du fichier impossible.'));
    reader.readAsDataURL(blob);
  });
}

/** Vignette d'une image du disque ; sans elle, la pastille montre une icône. */
async function previewOf(path: string): Promise<string | null> {
  if (!canPreviewPath(path)) return null;
  try {
    return URL.createObjectURL(new Blob([await readImagePreview(path)]));
  } catch (error) {
    console.warn('[pièces jointes] vignette indisponible :', error);
    return null;
  }
}

/** Chemins absolus (bureau) → pièces jointes `file:///`, avec taille et vignette. */
export async function gatherPaths(paths: readonly string[]): Promise<Gathered> {
  const facts = await inspectPaths(paths);
  const gathered: Gathered = { files: [], problems: [] };
  for (const fact of facts) {
    const result = attachmentFromPath(fact);
    if (!result.ok) {
      gathered.problems.push(result.problem);
      continue;
    }
    const preview = result.file.kind === 'image' ? await previewOf(fact.path) : null;
    gathered.files.push({ ...result.file, preview });
  }
  return gathered;
}

/** Fichiers sans chemin (presse-papiers, dépôt dans un navigateur) → pièces jointes `data:`. */
export async function gatherBlobs(blobs: readonly File[]): Promise<Gathered> {
  const gathered: Gathered = { files: [], problems: [] };
  let unnamed = 0;
  for (const blob of blobs) {
    const anonymous = blob.name.length === 0 || blob.name === 'image.png';
    const name = pastedName(blob.name, blob.type, anonymous ? unnamed++ : 0);
    const problem = sizeProblem(name, blob.size, true);
    if (problem !== null) {
      gathered.problems.push(problem);
      continue;
    }
    try {
      gathered.files.push(attachmentFromData(name, blob.type, blob.size, await readAsDataUrl(blob)));
    } catch (error) {
      gathered.problems.push(`« ${name} » n’a pas pu être lu : ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return gathered;
}

/**
 * Range des pièces jointes dans le brouillon de `key` et signale les refus d'un seul avis.
 * Le brouillon est relu au dernier moment : la lecture a pu prendre du temps.
 */
export function addToDraft(key: string, gathered: Gathered): void {
  const drafts = useDraftStore.getState();
  const current = (drafts.drafts[key] ?? EMPTY_DRAFT).files;
  const merged = mergeFiles(current, gathered.files);
  // Ce qui n'entre pas ne doit pas garder sa vignette en mémoire.
  const kept = new Set(merged.files.map((file) => file.uri));
  for (const file of gathered.files) if (!kept.has(file.uri)) releasePreview(file);
  drafts.setFiles(key, merged.files);
  const summary = problemSummary([...gathered.problems, ...merged.problems]);
  if (summary !== null) useAppStore.getState().reportError('Pièce jointe refusée', new Error(summary));
}

/** Libère la vignette `blob:` d'une pièce jointe retirée (les `data:` n'occupent rien de plus). */
export function releasePreview(file: AttachedFile): void {
  if (file.preview?.startsWith('blob:')) URL.revokeObjectURL(file.preview);
}

/**
 * Les vignettes `blob:` vivent tant qu'une pièce jointe d'un brouillon les porte : un envoi,
 * un retrait ou un brouillon effacé les libère. Un seul abonnement pour toute l'app.
 */
let watching = false;
export function watchPreviews(): void {
  if (watching) return;
  watching = true;
  const collect = (drafts: ReturnType<typeof useDraftStore.getState>['drafts']): Set<string> => {
    const urls = new Set<string>();
    for (const draft of Object.values(drafts))
      for (const file of draft.files) if (file.preview?.startsWith('blob:')) urls.add(file.preview);
    return urls;
  };
  let previous = collect(useDraftStore.getState().drafts);
  useDraftStore.subscribe((state) => {
    const next = collect(state.drafts);
    for (const url of previous) if (!next.has(url)) URL.revokeObjectURL(url);
    previous = next;
  });
}
