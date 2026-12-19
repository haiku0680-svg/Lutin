/** Tests des raccourcis que le terminal garde pour lui. */
import { describe, expect, it } from 'vitest';
import type { KeyLike } from '@/lib/hotkeys';
import { terminalShortcut } from '@/features/terminal/terminal-keys';

function key(key: string, modifiers: Partial<Omit<KeyLike, 'key' | 'code'>> = {}, code = ''): KeyLike {
  return { key, code, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...modifiers };
}

describe('terminalShortcut (Windows et Linux)', () => {
  const on = (event: KeyLike) => terminalShortcut(event, false);

  it('reconnaît Ctrl+Maj+C et Ctrl+Maj+V', () => {
    // Avec Maj, le navigateur rapporte la lettre en capitale.
    expect(on(key('C', { ctrlKey: true, shiftKey: true }, 'KeyC'))).toBe('copy');
    expect(on(key('V', { ctrlKey: true, shiftKey: true }, 'KeyV'))).toBe('paste');
    expect(on(key('c', { ctrlKey: true, shiftKey: true }, 'KeyC'))).toBe('copy');
  });

  it('laisse Ctrl+C et Ctrl+V au shell', () => {
    expect(on(key('c', { ctrlKey: true }, 'KeyC'))).toBeNull();
    expect(on(key('v', { ctrlKey: true }, 'KeyV'))).toBeNull();
  });

  it('reconnaît Maj+Échap comme la sortie du terminal', () => {
    expect(on(key('Escape', { shiftKey: true }, 'Escape'))).toBe('leave');
  });

  it('laisse Échap seule, et Échap avec d’autres modificateurs, au shell', () => {
    expect(on(key('Escape', {}, 'Escape'))).toBeNull();
    expect(on(key('Escape', { ctrlKey: true, shiftKey: true }, 'Escape'))).toBeNull();
    expect(on(key('Escape', { altKey: true, shiftKey: true }, 'Escape'))).toBeNull();
  });

  it('ne retient pas les combinaisons voisines', () => {
    expect(on(key('C', { shiftKey: true }, 'KeyC'))).toBeNull();
    expect(on(key('C', { ctrlKey: true, shiftKey: true, altKey: true }, 'KeyC'))).toBeNull();
    expect(on(key('C', { ctrlKey: true, shiftKey: true, metaKey: true }, 'KeyC'))).toBeNull();
    expect(on(key('X', { ctrlKey: true, shiftKey: true }, 'KeyX'))).toBeNull();
  });

  it('laisse passer les raccourcis globaux de l’app et la frappe ordinaire', () => {
    expect(on(key('T', { ctrlKey: true, shiftKey: true }, 'KeyT'))).toBeNull();
    expect(on(key('a', {}, 'KeyQ'))).toBeNull();
    expect(on(key('Tab', {}, 'Tab'))).toBeNull();
  });
});

describe('terminalShortcut (macOS)', () => {
  const on = (event: KeyLike) => terminalShortcut(event, true);

  it('utilise la touche Commande à la place de Ctrl', () => {
    expect(on(key('C', { metaKey: true, shiftKey: true }, 'KeyC'))).toBe('copy');
    expect(on(key('V', { metaKey: true, shiftKey: true }, 'KeyV'))).toBe('paste');
    expect(on(key('C', { ctrlKey: true, shiftKey: true }, 'KeyC'))).toBeNull();
  });

  it('garde Maj+Échap pour sortir', () => {
    expect(on(key('Escape', { shiftKey: true }, 'Escape'))).toBe('leave');
  });
});
