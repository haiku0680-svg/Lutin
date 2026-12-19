/** Tests de `reasoning-preview.ts`. */
import { describe, expect, it } from 'vitest';
import { reasoningPreview } from '@/features/chat/reasoning-preview';

describe('reasoningPreview', () => {
  it('rend la première ligne d’une réflexion', () => {
    expect(reasoningPreview('Je dois lire le fichier.\nPuis corriger le calcul.')).toBe('Je dois lire le fichier.');
  });

  it('retire la syntaxe Markdown du titre que le modèle se donne', () => {
    expect(reasoningPreview('**Analyse du calcul de TVA**\n\nLe taux est appliqué deux fois.')).toBe('Analyse du calcul de TVA');
    expect(reasoningPreview('## Plan\n1. Lire')).toBe('Plan');
    expect(reasoningPreview('- regarder `prix.ts` et _corriger_')).toBe('regarder prix.ts et corriger');
    expect(reasoningPreview('> 1. vérifier les tests')).toBe('vérifier les tests');
  });

  it('saute les lignes vides ou sans texte', () => {
    expect(reasoningPreview('\n\n---\n```\nVoyons ce fichier…')).toBe('Voyons ce fichier…');
  });

  it('garde les astérisques qui ne sont pas de l’emphase', () => {
    expect(reasoningPreview('Le motif src/**/*.ts couvre tout')).toBe('Le motif src/**/*.ts couvre tout');
    expect(reasoningPreview('2 * 3 vaut 6')).toBe('2 * 3 vaut 6');
  });

  it('coupe une ligne interminable', () => {
    const preview = reasoningPreview('mot '.repeat(100));
    expect(preview.length).toBeLessThanOrEqual(140);
    expect(preview.endsWith('…')).toBe(true);
  });

  it('rend une chaîne vide quand il n’y a rien à dire', () => {
    expect(reasoningPreview('')).toBe('');
    expect(reasoningPreview('  \n***\n')).toBe('');
  });
});
