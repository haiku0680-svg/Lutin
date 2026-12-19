/** Tests de `mention-segments.ts`. */
import { describe, expect, it } from 'vitest';
import type { PromptMention } from '@/api/types';
import { splitMentions } from '@/features/chat/mention-segments';

const TEXT = 'Regarde @src/prix.ts puis @src/stock.ts';

function mention(text: string, from = 0): PromptMention {
  const start = TEXT.indexOf(text, from);
  return { start, end: start + text.length, text };
}

function joined(segments: { text: string }[]): string {
  return segments.map((segment) => segment.text).join('');
}

describe('splitMentions', () => {
  it('rend le texte entier quand il n’y a pas de mention', () => {
    expect(splitMentions(TEXT, [])).toEqual([{ text: TEXT, mention: false }]);
    expect(splitMentions('', [])).toEqual([{ text: '', mention: false }]);
  });

  it('isole chaque mention, dans l’ordre du texte', () => {
    const segments = splitMentions(TEXT, [mention('@src/stock.ts'), undefined, mention('@src/prix.ts')]);
    expect(segments).toEqual([
      { text: 'Regarde ', mention: false },
      { text: '@src/prix.ts', mention: true },
      { text: ' puis ', mention: false },
      { text: '@src/stock.ts', mention: true },
    ]);
    expect(joined(segments)).toBe(TEXT);
  });

  it('gère une mention en tout début de texte', () => {
    expect(splitMentions('@build aide-moi', [{ start: 0, end: 6, text: '@build' }])).toEqual([
      { text: '@build', mention: true },
      { text: ' aide-moi', mention: false },
    ]);
  });

  it('ignore les positions hors du texte, vides ou non entières', () => {
    const broken: PromptMention[] = [
      { start: -2, end: 4, text: 'Rega' },
      { start: 5, end: 5, text: '' },
      { start: 10, end: 400, text: 'x' },
      { start: 1.5, end: 3, text: 'eg' },
    ];
    expect(splitMentions(TEXT, broken)).toEqual([{ text: TEXT, mention: false }]);
  });

  it('ignore une mention dont la position ne retombe pas sur son texte', () => {
    expect(splitMentions(TEXT, [{ start: 0, end: 7, text: '@src/prix.ts' }])).toEqual([{ text: TEXT, mention: false }]);
  });

  it('ne garde que la première de deux mentions qui se chevauchent', () => {
    const segments = splitMentions(TEXT, [mention('@src/prix.ts'), { start: 12, end: 20, text: '/prix.ts' }]);
    expect(segments.filter((segment) => segment.mention)).toEqual([{ text: '@src/prix.ts', mention: true }]);
    expect(joined(segments)).toBe(TEXT);
  });
});
