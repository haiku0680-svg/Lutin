/**
 * Raccourcis que le terminal garde pour lui. Tout le reste part au shell, sauf les
 * raccourcis globaux de l'app qui comportent Maj (voir `use-global-hotkeys.ts`).
 */
import { matchesShortcut, type KeyLike } from '@/lib/hotkeys';

export type TerminalShortcut = 'copy' | 'paste' | 'leave';

/**
 * Ctrl+C et Ctrl+V appartiennent au shell (interruption, saisie littérale) : le
 * presse-papiers passe par Maj, comme dans les terminaux de Linux et de Windows.
 *
 * Maj+Échap sort du terminal : sans cette issue, le clavier y resterait prisonnier, Tab
 * étant envoyé au shell. Le shell n'y perd rien, il ne distingue pas Maj+Échap d'Échap.
 */
export const TERMINAL_SHORTCUTS: Readonly<Record<TerminalShortcut, string>> = {
  copy: 'Mod+Shift+C',
  paste: 'Mod+Shift+V',
  leave: 'Shift+Escape',
};

const NAMES = Object.keys(TERMINAL_SHORTCUTS) as TerminalShortcut[];

/** Le raccourci du terminal que porte cet appui de touche, ou `null` s'il revient au shell. */
export function terminalShortcut(event: KeyLike, mac?: boolean): TerminalShortcut | null {
  return NAMES.find((name) => matchesShortcut(event, TERMINAL_SHORTCUTS[name], mac)) ?? null;
}
