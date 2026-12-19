/** Tests de `structural-sharing.ts` : les références survivent là où rien n'a changé. */
import { describe, expect, it } from 'vitest';
import { shareStructure } from '@/features/chat/structural-sharing';

describe('shareStructure', () => {
  it('rend la nouvelle valeur quand il n’y a rien à réutiliser', () => {
    const next = { a: 1 };
    expect(shareStructure(undefined, next)).toBe(next);
    expect(shareStructure('texte', next)).toBe(next);
    expect(shareStructure({ a: 1 }, 2)).toBe(2);
  });

  it('réutilise l’ancien objet quand le contenu est identique en profondeur', () => {
    const previous = { id: 'm1', parts: [{ type: 'text', text: 'Bonjour' }], time: { created: 1 } };
    const next = { id: 'm1', parts: [{ type: 'text', text: 'Bonjour' }], time: { created: 1 } };
    expect(shareStructure(previous, next)).toBe(previous);
  });

  it('ne refait que la branche qui a changé', () => {
    const previous = { head: { title: 'A' }, body: [{ key: 'x', text: 'un' }, { key: 'y', text: 'deux' }] };
    const next = { head: { title: 'A' }, body: [{ key: 'x', text: 'un' }, { key: 'y', text: 'trois' }] };
    const shared = shareStructure(previous, next);
    expect(shared).toEqual(next);
    expect(shared).not.toBe(previous);
    expect(shared.head).toBe(previous.head);
    expect(shared.body).not.toBe(previous.body);
    expect(shared.body[0]).toBe(previous.body[0]);
    expect(shared.body[1]).not.toBe(previous.body[1]);
    expect(shared.body[1]).toEqual({ key: 'y', text: 'trois' });
  });

  it('retrouve par leur clé les éléments d’une liste qui grandit en tête', () => {
    const previous = [
      { key: 'b', rows: [1, 2] },
      { key: 'c', rows: [3] },
    ];
    const next = [
      { key: 'a', rows: [0] },
      { key: 'b', rows: [1, 2] },
      { key: 'c', rows: [3] },
    ];
    const shared = shareStructure(previous, next);
    expect(shared).toEqual(next);
    expect(shared[0]).toBe(next[0]);
    expect(shared[1]).toBe(previous[0]);
    expect(shared[2]).toBe(previous[1]);
  });

  it('ne rend pas l’ancienne liste quand seul l’ordre a changé', () => {
    const previous = [{ key: 'a' }, { key: 'b' }];
    const next = [{ key: 'b' }, { key: 'a' }];
    const shared = shareStructure(previous, next);
    expect(shared).not.toBe(previous);
    expect(shared[0]).toBe(previous[1]);
    expect(shared[1]).toBe(previous[0]);
  });

  it('compare par position les listes sans clés', () => {
    const previous = [{ n: 1 }, { n: 2 }];
    const next = [{ n: 1 }, { n: 2 }, { n: 3 }];
    const shared = shareStructure(previous, next);
    expect(shared[0]).toBe(previous[0]);
    expect(shared[1]).toBe(previous[1]);
    expect(shareStructure(previous, [{ n: 1 }, { n: 2 }])).toBe(previous);
  });

  it('distingue un champ absent d’un champ indéfini et un champ retiré', () => {
    const previous = { a: 1, b: undefined };
    expect(shareStructure(previous, { a: 1 })).toEqual({ a: 1 });
    expect(shareStructure(previous, { a: 1 })).not.toBe(previous);
    const widened = shareStructure({ a: 1 }, { a: 1, b: undefined });
    expect(Object.hasOwn(widened, 'b')).toBe(true);
  });

  it('ne confond pas tableau, objet et valeur nulle', () => {
    expect(shareStructure({ 0: 'a' }, ['a'])).toEqual(['a']);
    expect(shareStructure({ a: null }, { a: {} })).toEqual({ a: {} });
    expect(shareStructure({ a: {} }, { a: null })).toEqual({ a: null });
  });

  it('ne modifie ni l’ancienne ni la nouvelle valeur', () => {
    const previous = Object.freeze({ list: Object.freeze([Object.freeze({ key: 'a', v: 1 })]) });
    const next = Object.freeze({ list: Object.freeze([Object.freeze({ key: 'a', v: 2 })]) });
    expect(shareStructure(previous, next)).toEqual({ list: [{ key: 'a', v: 2 }] });
  });
});
