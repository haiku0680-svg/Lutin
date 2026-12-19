/** Tests de `text-clamp.ts` : où couper, et quand ne pas couper. */
import { describe, expect, it } from 'vitest';
import { clampGroups, clampList, clampText } from '@/features/chat/text-clamp';

function numbered(count: number): string {
  return Array.from({ length: count }, (_, index) => `ligne ${index + 1}`).join('\n');
}

describe('clampText', () => {
  it('laisse intact un texte court', () => {
    expect(clampText('bonjour', 10)).toEqual({ text: 'bonjour', clamped: false, hiddenLines: 0 });
    expect(clampText('', 10)).toEqual({ text: '', clamped: false, hiddenLines: 0 });
  });

  it('ne coupe pas pour masquer une poignée de lignes', () => {
    const text = numbered(14);
    expect(clampText(text, 10)).toEqual({ text, clamped: false, hiddenLines: 0 });
  });

  it('garde les premières lignes et compte celles qu’il masque', () => {
    const clamped = clampText(numbered(100), 10);
    expect(clamped.clamped).toBe(true);
    expect(clamped.text.split('\n')).toHaveLength(10);
    expect(clamped.text.endsWith('ligne 10')).toBe(true);
    expect(clamped.hiddenLines).toBe(90);
  });

  it('coupe en fin de ligne quand la limite de caractères est atteinte avant celle des lignes', () => {
    const text = ['a'.repeat(40), 'b'.repeat(40), 'c'.repeat(40)].join('\n');
    expect(clampText(text, 10, 90)).toEqual({ text: `${'a'.repeat(40)}\n${'b'.repeat(40)}`, clamped: true, hiddenLines: 1 });
  });

  it('coupe net une première ligne démesurée', () => {
    const clamped = clampText(`${'x'.repeat(5000)}\nsuite`, 10, 100);
    expect(clamped).toEqual({ text: `${'x'.repeat(100)}…`, clamped: true, hiddenLines: 1 });
  });
});

describe('clampList', () => {
  it('montre toute une liste qui ne dépasse la limite que de peu', () => {
    expect(clampList([1, 2, 3, 4, 5], 3)).toEqual({ shown: [1, 2, 3, 4, 5], hidden: 0 });
  });

  it('garde les premiers éléments et compte les autres', () => {
    const items = Array.from({ length: 50 }, (_, index) => index);
    expect(clampList(items, 12)).toEqual({ shown: items.slice(0, 12), hidden: 38 });
  });

  it('rend une copie, jamais la liste d’origine', () => {
    const items = [1, 2];
    expect(clampList(items, 5).shown).not.toBe(items);
  });
});

describe('clampGroups', () => {
  const group = (path: string, count: number) => ({ path, matches: Array.from({ length: count }, (_, index) => index + 1) });

  it('montre tous les groupes quand le total ne dépasse la limite que de peu', () => {
    const groups = [group('a.ts', 4), group('b.ts', 3)];
    expect(clampGroups(groups, 5)).toEqual({ shown: groups, hidden: 0 });
  });

  it('garde les premiers groupes entiers puis le début du suivant', () => {
    const groups = [group('a.ts', 4), group('b.ts', 10), group('c.ts', 30)];
    const clamped = clampGroups(groups, 10);
    expect(clamped.hidden).toBe(34);
    expect(clamped.shown.map((entry) => [entry.path, entry.matches.length])).toEqual([
      ['a.ts', 4],
      ['b.ts', 6],
    ]);
    expect(clamped.shown[0]).toBe(groups[0]);
    expect(groups[1]?.matches).toHaveLength(10);
  });
});
