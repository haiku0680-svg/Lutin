/** Tests de la règle de prise de focus à l'apparition du panneau du terminal. */
import { describe, expect, it } from 'vitest';
import { shouldFocusOnReveal, type RevealContext } from '@/features/terminal/terminal-focus';

function reveal(overrides: Partial<RevealContext> = {}): RevealContext {
  return { initial: false, userActive: true, keyboardOnTab: false, modalOpen: false, ...overrides };
}

describe('shouldFocusOnReveal', () => {
  it('donne le focus au terminal quand l’utilisateur vient d’ouvrir son onglet', () => {
    expect(shouldFocusOnReveal(reveal())).toBe(true);
  });

  it('le donne aussi à la première visite de l’onglet, qui monte le panneau', () => {
    expect(shouldFocusOnReveal(reveal({ initial: true }))).toBe(true);
  });

  it('ne le prend pas au démarrage de l’app, sans geste de l’utilisateur', () => {
    expect(shouldFocusOnReveal(reveal({ initial: true, userActive: false }))).toBe(false);
  });

  it('ne le prend pas à qui parcourt les onglets aux flèches', () => {
    expect(shouldFocusOnReveal(reveal({ keyboardOnTab: true }))).toBe(false);
  });

  it('ne le prend pas sous un dialogue modal', () => {
    expect(shouldFocusOnReveal(reveal({ modalOpen: true }))).toBe(false);
    expect(shouldFocusOnReveal(reveal({ modalOpen: true, userActive: null }))).toBe(false);
  });

  it('quand le navigateur ne dit rien de l’activité, s’abstient seulement au montage', () => {
    expect(shouldFocusOnReveal(reveal({ userActive: null, initial: true }))).toBe(false);
    expect(shouldFocusOnReveal(reveal({ userActive: null, initial: false }))).toBe(true);
  });
});
