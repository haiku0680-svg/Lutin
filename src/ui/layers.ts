/**
 * Coordination des surfaces flottantes (dialogues, popovers, menus) :
 *   - une pile, pour que la touche Échap ne ferme que la surface du dessus ;
 *   - un numéro de profondeur, pour qu'un clic dans un menu ouvert depuis un popover ne
 *     soit pas pris pour un clic « à l'extérieur » de ce popover ;
 *   - la mise en sommeil (`inert`) de l'arrière-plan pendant qu'un dialogue modal est ouvert.
 */

interface Layer {
  onEscape: () => void;
}

const stack: Layer[] = [];
let depthCounter = 0;
let modalCount = 0;

function onKeyDown(event: KeyboardEvent): void {
  if (event.key !== 'Escape' || event.isComposing) return;
  const top = stack[stack.length - 1];
  if (!top) return;
  // Phase de capture + arrêt de la propagation : les raccourcis de la page (Échap pour
  // interrompre l'agent, par exemple) ne doivent pas se déclencher en même temps.
  event.preventDefault();
  event.stopPropagation();
  top.onEscape();
}

/** Empile une surface. Renvoie sa profondeur (à poser en `data-layer`) et de quoi la dépiler. */
export function pushLayer(layer: Layer): { depth: number; pop: () => void } {
  stack.push(layer);
  depthCounter += 1;
  if (stack.length === 1) document.addEventListener('keydown', onKeyDown, true);
  return {
    depth: depthCounter,
    pop: () => {
      const index = stack.indexOf(layer);
      if (index !== -1) stack.splice(index, 1);
      if (stack.length === 0) document.removeEventListener('keydown', onKeyDown, true);
    },
  };
}

/** Vrai si `target` se trouve dans une surface ouverte après celle de profondeur `depth`. */
export function isInUpperLayer(target: EventTarget | null, depth: number): boolean {
  if (!(target instanceof Element)) return false;
  const host = target.closest<HTMLElement>('[data-layer]');
  return host !== null && Number(host.dataset.layer) > depth;
}

function applyInert(): void {
  for (const element of document.querySelectorAll<HTMLElement>('[data-modal-inert]')) {
    element.inert = modalCount > 0;
  }
}

/**
 * Rend l'arrière-plan (les éléments marqués `data-modal-inert`) inatteignable au clavier
 * comme à la souris tant qu'un dialogue modal est ouvert. Renvoie la fonction de libération.
 */
export function lockBackground(): () => void {
  modalCount += 1;
  applyInert();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    modalCount -= 1;
    applyInert();
  };
}

/** Vrai tant qu'au moins un dialogue modal est ouvert. */
export function isBackgroundLocked(): boolean {
  return modalCount > 0;
}

const FOCUSABLE = [
  'a[href]',
  'button:not(:disabled)',
  'input:not(:disabled):not([type="hidden"])',
  'select:not(:disabled)',
  'textarea:not(:disabled)',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

/** Donne le focus au premier élément pertinent de `container` (`data-autofocus` en priorité). */
export function focusFirst(container: HTMLElement | null): void {
  if (!container) return;
  const preferred = container.querySelector<HTMLElement>('[data-autofocus]');
  const target = preferred ?? container.querySelector<HTMLElement>(FOCUSABLE) ?? container;
  target.focus({ preventScroll: true });
}
