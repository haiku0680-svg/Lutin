import { describe, expect, it } from 'vitest';
import { CANVAS, MOODS } from '@/features/lutin/sprite-frames';
import { litPixelCount, MOOD_NOTES, moodName, nextMood, poseCount, scannerSentence } from '@/features/settings/mood-notes';

describe('nom d’une humeur', () => {
  it('met une majuscule, accent compris', () => {
    expect(moodName('writing')).toBe('Écrit');
    expect(moodName('idle')).toBe('Au repos');
    expect(moodName('done')).toBe('A terminé');
  });

  it('nomme chaque humeur différemment', () => {
    expect(new Set(MOODS.map(moodName)).size).toBe(MOODS.length);
  });
});

describe('notes sur les humeurs', () => {
  it('décrit chaque humeur du lutin, sans en oublier', () => {
    expect(Object.keys(MOOD_NOTES).sort()).toEqual([...MOODS].sort());
  });

  it('donne à chaque humeur deux phrases complètes', () => {
    for (const mood of MOODS) {
      const note = MOOD_NOTES[mood];
      for (const sentence of [note.when, note.gesture]) {
        expect(sentence.length).toBeGreaterThan(12);
        expect(sentence.endsWith('.')).toBe(true);
      }
    }
  });

  it('ne répète pas la même phrase pour deux humeurs', () => {
    const sentences = MOODS.flatMap((mood) => [MOOD_NOTES[mood].when, MOOD_NOTES[mood].gesture]);
    expect(new Set(sentences).size).toBe(sentences.length);
  });
});

describe('phrase du scanner', () => {
  it('décrit chacun des quatre modes par une phrase différente', () => {
    const sentences = (['scan', 'pulse', 'still', 'off'] as const).map(scannerSentence);
    expect(new Set(sentences).size).toBe(4);
    for (const sentence of sentences) expect(sentence.endsWith('.')).toBe(true);
  });
});

describe('nombre de poses', () => {
  it('compte deux dessins au repos : yeux ouverts et clignement', () => {
    expect(poseCount('idle')).toBe(2);
  });

  it('compte quatre dessins quand il écrit', () => {
    expect(poseCount('writing')).toBe(4);
  });

  it('ne compte qu’une fois deux images identiques', () => {
    // La bulle de pensée garde ses trois points pendant plusieurs images de suite.
    expect(poseCount('thinking')).toBeLessThan(8);
  });

  it('trouve au moins deux dessins pour chaque humeur : toutes sont animées', () => {
    for (const mood of MOODS) expect(poseCount(mood)).toBeGreaterThanOrEqual(2);
  });
});

describe('pixels allumés', () => {
  it('reste dans les limites du canevas', () => {
    for (const mood of MOODS) {
      const count = litPixelCount(mood);
      expect(count).toBeGreaterThan(0);
      expect(count).toBeLessThanOrEqual(CANVAS * CANVAS);
    }
  });

  it('compte les accessoires : le lutin qui réfléchit a sa bulle en plus', () => {
    expect(litPixelCount('thinking')).toBeGreaterThan(litPixelCount('idle'));
  });
});

describe('humeur suivante', () => {
  it('avance dans l’ordre de la liste', () => {
    expect(nextMood(['idle', 'thinking', 'writing'], 'idle')).toBe('thinking');
  });

  it('revient au début après la dernière', () => {
    expect(nextMood(['idle', 'thinking', 'writing'], 'writing')).toBe('idle');
  });

  it('repart de la première quand l’humeur n’est pas dans la liste', () => {
    expect(nextMood(['idle', 'thinking'], 'done')).toBe('idle');
  });

  it('garde l’humeur courante si la liste est vide', () => {
    expect(nextMood([], 'done')).toBe('done');
  });
});
