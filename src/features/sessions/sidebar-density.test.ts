import { describe, expect, it } from 'vitest';
import { isScopeChoice } from '@/features/sessions/scope-choice';
import { densityFor } from '@/features/sessions/sidebar-density';

// Bornes du panneau (`SIDEBAR_WIDTH` du store de l'app, qui ne se charge pas hors navigateur).
const SIDEBAR_WIDTH = { min: 220, max: 460, initial: 288 };

describe('place disponible dans le panneau', () => {
  it('est étroite à la largeur minimale du panneau', () => {
    expect(densityFor(SIDEBAR_WIDTH.min)).toBe('narrow');
    expect(densityFor(239)).toBe('narrow');
  });

  it('est normale entre les deux seuils', () => {
    expect(densityFor(240)).toBe('regular');
    expect(densityFor(279)).toBe('regular');
  });

  it('est large à la largeur par défaut et au-delà', () => {
    expect(densityFor(280)).toBe('wide');
    expect(densityFor(SIDEBAR_WIDTH.initial)).toBe('wide');
    expect(densityFor(SIDEBAR_WIDTH.max)).toBe('wide');
  });
});

describe('choix « Ce projet / Tous » mémorisé', () => {
  it('reconnaît les deux choix', () => {
    expect(isScopeChoice('project')).toBe(true);
    expect(isScopeChoice('all')).toBe(true);
  });

  it('rejette toute autre valeur lue dans les préférences', () => {
    expect(isScopeChoice('tous')).toBe(false);
    expect(isScopeChoice(null)).toBe(false);
    expect(isScopeChoice(1)).toBe(false);
    expect(isScopeChoice(undefined)).toBe(false);
  });
});
