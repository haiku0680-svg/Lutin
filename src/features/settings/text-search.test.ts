import { describe, expect, it } from 'vitest';
import { foldText, matchesQuery } from '@/features/settings/text-search';

describe('forme de comparaison', () => {
  it('ignore la casse et les accents', () => {
    expect(foldText('Compétences')).toBe('competences');
    expect(foldText('ÉLÈVE Noël')).toBe('eleve noel');
  });

  it('réduit les espaces', () => {
    expect(foldText('  deux   mots\t ici ')).toBe('deux mots ici');
  });
});

describe('filtre de texte', () => {
  it('accepte tout quand la recherche est vide', () => {
    expect(matchesQuery('', 'n’importe quoi')).toBe(true);
    expect(matchesQuery('   ', 'n’importe quoi')).toBe(true);
    expect(matchesQuery('')).toBe(true);
  });

  it('trouve un mot sans tenir compte de la casse ni des accents', () => {
    expect(matchesQuery('competence', 'Compétences du projet')).toBe(true);
    expect(matchesQuery('COMPÉTENCE', 'competences')).toBe(true);
  });

  it('cherche dans tous les champs', () => {
    expect(matchesQuery('revue', 'review', 'Fait une revue des modifications')).toBe(true);
  });

  it('exige tous les mots, dans n’importe quel ordre et n’importe quel champ', () => {
    expect(matchesQuery('claude rapide', 'Claude Sonnet', 'modèle rapide')).toBe(true);
    expect(matchesQuery('rapide claude', 'Claude Sonnet', 'modèle rapide')).toBe(true);
    expect(matchesQuery('claude lent', 'Claude Sonnet', 'modèle rapide')).toBe(false);
  });

  it('ne colle pas deux champs pour fabriquer une correspondance', () => {
    expect(matchesQuery('abcd', 'ab', 'cd')).toBe(false);
  });

  it('ignore les champs absents', () => {
    expect(matchesQuery('plan', undefined, null, 'Plan')).toBe(true);
    expect(matchesQuery('plan', undefined, null)).toBe(false);
  });

  it('trouve les identifiants techniques avec leur ponctuation', () => {
    expect(matchesQuery('gpt-6.2', 'gpt-6.2-sol')).toBe(true);
    expect(matchesQuery('rea:audit', 'rea:audit_residual_unknowns')).toBe(true);
  });
});
