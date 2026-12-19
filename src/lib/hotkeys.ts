/**
 * Raccourcis clavier. Un raccourci s'écrit « Mod+Shift+K » : des modificateurs (`Mod`,
 * `Shift`, `Alt`) puis une touche. `Mod` vaut Ctrl sous Windows et Linux, ⌘ sous macOS.
 */
import { useEffect, useRef } from 'react';

/** Forme minimale d'un événement clavier : permet de tester sans DOM. */
export interface KeyLike {
  key: string;
  code: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}

export function isMacPlatform(): boolean {
  return typeof navigator !== 'undefined' && /Mac|iPhone|iPad/i.test(navigator.platform);
}

/** L'événement correspond-il au raccourci ? */
export function matchesShortcut(event: KeyLike, shortcut: string, mac = isMacPlatform()): boolean {
  const parts = shortcut.split('+');
  const key = (parts[parts.length - 1] ?? '').toLowerCase();
  const modifiers = new Set(parts.slice(0, -1).map((part) => part.toLowerCase()));

  const mod = mac ? event.metaKey : event.ctrlKey;
  const otherMod = mac ? event.ctrlKey : event.metaKey;
  if (modifiers.has('mod') !== mod || otherMod) return false;
  if (modifiers.has('shift') !== event.shiftKey) return false;
  if (modifiers.has('alt') !== event.altKey) return false;

  // Les chiffres se comparent par position physique : sur un clavier AZERTY, la touche
  // « 1 » sans Maj produit « & », et `event.key` ne vaudrait jamais « 1 ».
  if (/^[0-9]$/.test(key)) return event.code === `Digit${key}` || event.code === `Numpad${key}`;
  return event.key.toLowerCase() === key;
}

const KEY_LABELS: Record<string, string> = {
  shift: 'Maj',
  alt: 'Alt',
  enter: 'Entrée',
  escape: 'Échap',
  backspace: '⌫',
  delete: 'Suppr',
  tab: 'Tab',
  arrowup: '↑',
  arrowdown: '↓',
  arrowleft: '←',
  arrowright: '→',
  ' ': 'Espace',
};

/** Découpe un raccourci en étiquettes de touches affichables : `Mod+Shift+K` → `['Ctrl', 'Maj', 'K']`. */
export function shortcutParts(shortcut: string, mac = isMacPlatform()): string[] {
  return shortcut.split('+').map((part) => {
    const lower = part.toLowerCase();
    if (lower === 'mod') return mac ? '⌘' : 'Ctrl';
    return KEY_LABELS[lower] ?? (part.length === 1 ? part.toUpperCase() : part);
  });
}

/** Forme texte d'un raccourci, pour les infobulles : « Ctrl+Maj+K ». */
export function shortcutLabel(shortcut: string): string {
  return shortcutParts(shortcut).join('+');
}

/** Vrai si l'utilisateur est en train de saisir du texte dans l'élément visé. */
export function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

interface HotkeyOptions {
  enabled?: boolean;
  /**
   * Par défaut, un raccourci sans `Mod` ni `Alt` est ignoré pendant une saisie de texte
   * (sinon taper une lettre déclencherait des actions). `true` lève cette protection.
   */
  allowInInput?: boolean;
}

/** Associe un raccourci global à une action pendant la durée de vie du composant. */
export function useHotkey(shortcut: string, handler: (event: KeyboardEvent) => void, options: HotkeyOptions = {}): void {
  const { enabled = true, allowInInput = false } = options;
  const latest = useRef(handler);
  useEffect(() => {
    latest.current = handler;
  });

  useEffect(() => {
    if (!enabled) return undefined;
    const hasModifier = /(^|\+)(mod|alt)\+/i.test(shortcut);
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || event.isComposing) return;
      if (!matchesShortcut(event, shortcut)) return;
      if (!hasModifier && !allowInInput && isEditableTarget(event.target)) return;
      event.preventDefault();
      latest.current(event);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [shortcut, enabled, allowInInput]);
}
