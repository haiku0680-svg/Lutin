import { describe, expect, it } from 'vitest';
import { pushRecent, sanitizeRecent } from '@/features/palette/recents';

describe('pushRecent', () => {
  it('place l’action en tête sans doublon', () => {
    expect(pushRecent(['a', 'b', 'c'], 'b')).toEqual(['b', 'a', 'c']);
  });

  it('oublie les plus anciennes au-delà de la capacité', () => {
    expect(pushRecent(['a', 'b', 'c'], 'd', 3)).toEqual(['d', 'a', 'b']);
  });
});

describe('sanitizeRecent', () => {
  it('retire doublons et entrées vides, et borne la liste', () => {
    expect(sanitizeRecent(['a', '', 'a', 'b', 'c'], 2)).toEqual(['a', 'b']);
  });
});
