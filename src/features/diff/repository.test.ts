/** Relecture de l'état du dépôt : les formes viennent de réponses réelles de `/api/vcs`. */
import { describe, expect, it } from 'vitest';
import { readRepository, UNKNOWN_REPOSITORY } from '@/features/diff/repository';

describe('readRepository', () => {
  it('lit la branche courante et la branche de base d’un dépôt', () => {
    expect(readRepository({ provider: 'git', branch: { current: 'feat/remises', default: 'main' } })).toEqual({
      known: true,
      current: 'feat/remises',
      base: 'main',
    });
  });

  it('reconnaît un dossier hors dépôt à sa réponse vide', () => {
    expect(readRepository({ branch: {} })).toEqual({ known: false, current: null, base: null });
  });

  it('reconnaît un dépôt sur un commit détaché, sans branche courante', () => {
    expect(readRepository({ provider: 'git', branch: { default: 'main' } })).toEqual({ known: true, current: null, base: 'main' });
  });

  it('se fie à la branche quand le fournisseur manque', () => {
    expect(readRepository({ branch: { current: 'main' } })).toEqual({ known: true, current: 'main', base: null });
  });

  it('écarte les valeurs qui ne sont pas des noms de branche', () => {
    expect(readRepository({ provider: 'git', branch: { current: '', default: 42 } })).toEqual({ known: true, current: null, base: null });
  });

  it('ne conclut rien d’une réponse inutilisable', () => {
    expect(readRepository(undefined)).toBe(UNKNOWN_REPOSITORY);
    expect(readRepository(null)).toBe(UNKNOWN_REPOSITORY);
    expect(readRepository('git')).toBe(UNKNOWN_REPOSITORY);
  });

  it('tient pour hors dépôt une réponse sans branche du tout', () => {
    expect(readRepository({})).toEqual({ known: false, current: null, base: null });
    expect(readRepository({ branch: null })).toEqual({ known: false, current: null, base: null });
  });
});
