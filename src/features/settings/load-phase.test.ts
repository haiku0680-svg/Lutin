import { describe, expect, it } from 'vitest';
import { catalogPhase, combinePhases, resourcePhase } from '@/features/settings/load-phase';

describe('état d’une ressource', () => {
  it('reprend les états prêt et erreur tels quels', () => {
    expect(resourcePhase('ready')).toBe('ready');
    expect(resourcePhase('error')).toBe('error');
  });

  it('présente comme un chargement ce qui n’a pas encore abouti', () => {
    expect(resourcePhase('loading')).toBe('loading');
    expect(resourcePhase('idle')).toBe('loading');
  });
});

describe('état du catalogue', () => {
  it('attend tant que rien n’a été chargé', () => {
    expect(catalogPhase('idle', false)).toBe('loading');
    expect(catalogPhase('loading', false)).toBe('loading');
  });

  it('garde le contenu affiché pendant un rechargement', () => {
    expect(catalogPhase('loading', true)).toBe('ready');
  });

  it('est prêt même vide, une fois le chargement abouti', () => {
    expect(catalogPhase('ready', false)).toBe('ready');
    expect(catalogPhase('ready', true)).toBe('ready');
  });

  it('signale l’erreur même s’il reste un contenu précédent', () => {
    expect(catalogPhase('error', false)).toBe('error');
    expect(catalogPhase('error', true)).toBe('error');
  });
});

describe('état d’un bloc à plusieurs chargements', () => {
  it('est prêt quand tout est prêt', () => {
    expect(combinePhases('ready', 'ready')).toBe('ready');
    expect(combinePhases()).toBe('ready');
  });

  it('attend dès qu’un chargement est en cours', () => {
    expect(combinePhases('ready', 'loading')).toBe('loading');
  });

  it('fait passer l’erreur avant l’attente', () => {
    expect(combinePhases('loading', 'error', 'ready')).toBe('error');
  });
});
