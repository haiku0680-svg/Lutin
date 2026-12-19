/** Tests de `scroll-math.ts` : quand suivre la fin du fil, quand lâcher prise. */
import { describe, expect, it } from 'vitest';
import {
  anchoredScrollTop,
  distanceFromBottom,
  isNearTop,
  nextStuck,
  shouldOfferJump,
  type ScrollMetrics,
} from '@/features/chat/scroll-math';

/** Vue de 600 px sur un contenu de 3000 px, à `fromBottom` pixels du bas. */
function at(fromBottom: number, scrollHeight = 3000): ScrollMetrics {
  return { scrollTop: scrollHeight - 600 - fromBottom, scrollHeight, clientHeight: 600 };
}

describe('distanceFromBottom', () => {
  it('mesure ce qu’il reste à défiler', () => {
    expect(distanceFromBottom(at(0))).toBe(0);
    expect(distanceFromBottom(at(250))).toBe(250);
  });

  it('ne devient jamais négative, même sur un contenu plus court que la vue', () => {
    expect(distanceFromBottom({ scrollTop: 0, scrollHeight: 200, clientHeight: 600 })).toBe(0);
  });
});

describe('nextStuck', () => {
  it('recolle dès qu’on revient près du bas', () => {
    expect(nextStuck(false, 0, at(10))).toBe(true);
    expect(nextStuck(false, 5000, at(48))).toBe(true);
  });

  it('décolle quand l’utilisateur remonte au-delà du seuil', () => {
    const now = at(200);
    expect(nextStuck(true, now.scrollTop + 150, now)).toBe(false);
  });

  it('reste collé quand le contenu grandit sous une vue immobile', () => {
    const before = at(0);
    const grown: ScrollMetrics = { ...before, scrollHeight: before.scrollHeight + 400 };
    expect(distanceFromBottom(grown)).toBe(400);
    expect(nextStuck(true, before.scrollTop, grown)).toBe(true);
  });

  it('reste décollé quand l’utilisateur redescend sans atteindre le bas', () => {
    const now = at(500);
    expect(nextStuck(false, now.scrollTop - 100, now)).toBe(false);
  });

  it('tolère un pixel d’arrondi sans y voir une remontée', () => {
    const now = at(200);
    expect(nextStuck(true, now.scrollTop + 0.6, now)).toBe(true);
  });
});

describe('shouldOfferJump', () => {
  it('ne propose rien tant que le fil suit la fin', () => {
    expect(shouldOfferJump(true, true, at(900))).toBe(false);
  });

  it('propose de redescendre quand on est loin du bas', () => {
    expect(shouldOfferJump(false, false, at(900))).toBe(true);
    expect(shouldOfferJump(false, false, at(120))).toBe(false);
  });

  it('propose de redescendre dès qu’une nouveauté arrive plus bas, même tout près', () => {
    expect(shouldOfferJump(false, true, at(120))).toBe(true);
  });
});

describe('isNearTop', () => {
  it('se déclenche en approchant du début chargé', () => {
    expect(isNearTop({ scrollTop: 0, scrollHeight: 3000, clientHeight: 600 })).toBe(true);
    expect(isNearTop({ scrollTop: 480, scrollHeight: 3000, clientHeight: 600 })).toBe(true);
    expect(isNearTop({ scrollTop: 1200, scrollHeight: 3000, clientHeight: 600 })).toBe(false);
  });
});

describe('anchoredScrollTop', () => {
  it('compense le déplacement du repère après une insertion au-dessus', () => {
    expect(anchoredScrollTop(0, 24, 1824)).toBe(1800);
    expect(anchoredScrollTop(300, 120, 120)).toBe(300);
  });

  it('ne rend jamais une position négative', () => {
    expect(anchoredScrollTop(50, 400, 100)).toBe(0);
  });
});
