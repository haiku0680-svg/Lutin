/**
 * Diff d'un appel d'outil d'écriture (`edit`, `write`, `patch`) : pris dans les métadonnées
 * quand l'outil a terminé, reconstitué à partir des arguments sinon. Un diff s'affiche ainsi
 * dès que le modèle a écrit ses arguments, sans attendre le résultat.
 */
import {
  additionsOnly,
  countChanges,
  diffTexts,
  parsePatchText,
  parseUnifiedPatch,
  type FileDiff,
} from '@/features/chat/diff-lines';
import { isRecord, listField, numberField, textField } from '@/features/chat/tool-fields';

/** Diffs publiés par l'outil : `metadata.files[] = { file, patch, status, additions, deletions }`. */
export function metadataDiffs(metadata: unknown): FileDiff[] {
  const diffs: FileDiff[] = [];
  for (const entry of listField(metadata, 'files')) {
    const path = textField(entry, 'file', 'path');
    if (path === undefined) continue;
    const hunks = parseUnifiedPatch(textField(entry, 'patch') ?? '');
    const counted = countChanges(hunks);
    const status = textField(entry, 'status');
    diffs.push({
      path,
      status: status === 'added' || status === 'deleted' ? status : 'modified',
      movedTo: null,
      additions: numberField(entry, 'additions') ?? counted.additions,
      deletions: numberField(entry, 'deletions') ?? counted.deletions,
      hunks,
      numbered: true,
    });
  }
  return diffs;
}

function editDiffs(input: unknown): FileDiff[] {
  if (!isRecord(input)) return [];
  const path = textField(input, 'path');
  const { oldString, newString } = input;
  if (path === undefined || typeof oldString !== 'string' || typeof newString !== 'string') return [];
  const hunks = diffTexts(oldString, newString);
  // Les deux extraits ne disent pas où ils se trouvent dans le fichier : pas de numéros.
  return [{ path, status: 'modified', movedTo: null, ...countChanges(hunks), hunks, numbered: false }];
}

function writeDiffs(input: unknown, output: string): FileDiff[] {
  if (!isRecord(input)) return [];
  const path = textField(input, 'path');
  const { content } = input;
  if (path === undefined || typeof content !== 'string') return [];
  const hunks = additionsOnly(content);
  const status = output.startsWith('Created') ? 'added' : 'modified';
  return [{ path, status, movedTo: null, ...countChanges(hunks), hunks, numbered: true }];
}

/**
 * Diffs à montrer pour un appel `edit`, `write` ou `patch`. `output` est le texte du
 * résultat (vide tant que l'outil n'a pas répondu). Liste vide si rien n'est reconstituable.
 */
export function toolDiffs(name: string, input: unknown, metadata: unknown, output: string): FileDiff[] {
  if (name !== 'edit' && name !== 'write' && name !== 'patch') return [];
  const published = metadataDiffs(metadata);
  if (published.some((diff) => diff.hunks.length > 0)) return published;
  if (name === 'edit') return editDiffs(input);
  if (name === 'write') return writeDiffs(input, output);
  const parsed = parsePatchText(textField(input, 'patchText') ?? '');
  return parsed.length > 0 ? parsed : published;
}
