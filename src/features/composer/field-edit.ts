/**
 * Édition du champ de saisie par le programme (suggestion validée, texte venu d'ailleurs)
 * comme si l'utilisateur l'avait tapée : Ctrl+Z la défait, et React en est prévenu par
 * l'événement `input` habituel.
 */
import { clampRange, type TextEdit } from '@/features/composer/text-edit';

/**
 * Applique `edit` dans le champ. Renvoie `false` si le navigateur a refusé (champ en
 * lecture seule, commande indisponible) : à l'appelant de modifier alors le texte lui-même.
 */
export function replaceInField(field: HTMLTextAreaElement, edit: TextEdit): boolean {
  if (field.readOnly || field.disabled) return false;
  const { start, end } = clampRange(field.value, edit.range);
  field.focus({ preventScroll: true });
  field.setSelectionRange(start, end);
  if (edit.insert.length === 0 && start === end) return true;
  // `execCommand` est déprécié, mais c'est le seul moyen de modifier un champ sans vider
  // sa pile d'annulation : affecter `value` ferait perdre à l'utilisateur son Ctrl+Z.
  return edit.insert.length > 0 ? document.execCommand('insertText', false, edit.insert) : document.execCommand('delete');
}

/** Place le curseur et s'assure qu'il est visible dans un champ qui défile. */
export function placeCaret(field: HTMLTextAreaElement, position: number): void {
  field.setSelectionRange(position, position);
  // Un champ qui vient de recevoir un long texte reste défilé en haut : on suit le curseur.
  if (position >= field.value.length) field.scrollTop = field.scrollHeight;
}
