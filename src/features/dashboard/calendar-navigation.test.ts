/**
 * Tests de `calendar-navigation.ts`, sur une grille de deux colonnes : du lundi
 * 23 novembre au jeudi 3 décembre 2026 (les vendredi, samedi et dimanche de la seconde
 * semaine sont à venir).
 */
import { describe, expect, it } from 'vitest';
import { moveDay, moveForKey, type CalendarMove } from '@/features/dashboard/calendar-navigation';
import { addDays, daysBetween } from '@/features/dashboard/day-key';

const BOUNDS = { first: '2026-11-23', last: '2026-12-03' };

const key = (name: string, modifiers: { ctrlKey?: boolean; metaKey?: boolean } = {}) => ({
  key: name,
  ctrlKey: false,
  metaKey: false,
  ...modifiers,
});

describe('moveForKey', () => {
  it('associe les flèches aux quatre directions', () => {
    expect(moveForKey(key('ArrowUp'))).toBe('up');
    expect(moveForKey(key('ArrowDown'))).toBe('down');
    expect(moveForKey(key('ArrowLeft'))).toBe('left');
    expect(moveForKey(key('ArrowRight'))).toBe('right');
  });

  it('envoie Début et Fin aux extrémités de la rangée', () => {
    expect(moveForKey(key('Home'))).toBe('rowStart');
    expect(moveForKey(key('End'))).toBe('rowEnd');
  });

  it('envoie Ctrl ou Cmd + Début et Fin aux extrémités de la grille', () => {
    expect(moveForKey(key('Home', { ctrlKey: true }))).toBe('first');
    expect(moveForKey(key('End', { ctrlKey: true }))).toBe('last');
    expect(moveForKey(key('Home', { metaKey: true }))).toBe('first');
    expect(moveForKey(key('End', { metaKey: true }))).toBe('last');
  });

  it('laisse passer les autres touches', () => {
    for (const name of ['Enter', ' ', 'Tab', 'Escape', 'a', 'PageDown']) expect(moveForKey(key(name))).toBeNull();
  });
});

describe('moveDay', () => {
  it('monte et descend d’un jour dans la colonne', () => {
    expect(moveDay('2026-11-24', 'up', BOUNDS)).toBe('2026-11-23');
    expect(moveDay('2026-11-23', 'down', BOUNDS)).toBe('2026-11-24');
  });

  it('ne sort pas de la colonne par le haut ni par le bas', () => {
    expect(moveDay('2026-11-23', 'up', BOUNDS)).toBe('2026-11-23');
    expect(moveDay('2026-11-30', 'up', BOUNDS)).toBe('2026-11-30');
    expect(moveDay('2026-11-29', 'down', BOUNDS)).toBe('2026-11-29');
  });

  it('ne descend pas sur un jour à venir', () => {
    expect(moveDay('2026-12-03', 'down', BOUNDS)).toBe('2026-12-03');
  });

  it('change de semaine avec gauche et droite', () => {
    expect(moveDay('2026-12-01', 'left', BOUNDS)).toBe('2026-11-24');
    expect(moveDay('2026-11-24', 'right', BOUNDS)).toBe('2026-12-01');
  });

  it('s’arrête au bord gauche de la grille', () => {
    expect(moveDay('2026-11-24', 'left', BOUNDS)).toBe('2026-11-24');
  });

  it('entre dans la dernière colonne par aujourd’hui quand le jour visé est à venir', () => {
    expect(moveDay('2026-11-27', 'right', BOUNDS)).toBe('2026-12-03');
    expect(moveDay('2026-11-29', 'right', BOUNDS)).toBe('2026-12-03');
  });

  it('s’arrête au bord droit de la grille', () => {
    expect(moveDay('2026-12-01', 'right', BOUNDS)).toBe('2026-12-01');
    expect(moveDay('2026-12-03', 'right', BOUNDS)).toBe('2026-12-03');
  });

  it('va au début et à la fin de la rangée', () => {
    expect(moveDay('2026-12-02', 'rowStart', BOUNDS)).toBe('2026-11-25');
    expect(moveDay('2026-11-25', 'rowEnd', BOUNDS)).toBe('2026-12-02');
    expect(moveDay('2026-11-25', 'rowStart', BOUNDS)).toBe('2026-11-25');
  });

  it('arrête la rangée une colonne plus tôt quand son dernier jour est à venir', () => {
    expect(moveDay('2026-11-28', 'rowEnd', BOUNDS)).toBe('2026-11-28');
    const wide = { first: '2026-11-16', last: '2026-12-03' };
    expect(moveDay('2026-11-21', 'rowEnd', wide)).toBe('2026-11-28');
  });

  it('va au premier et au dernier jour de la grille', () => {
    expect(moveDay('2026-11-27', 'first', BOUNDS)).toBe('2026-11-23');
    expect(moveDay('2026-11-27', 'last', BOUNDS)).toBe('2026-12-03');
  });

  it('reste sur place dans une grille d’un seul jour', () => {
    const single = { first: '2026-11-30', last: '2026-11-30' };
    const moves: CalendarMove[] = ['up', 'down', 'left', 'right', 'rowStart', 'rowEnd', 'first', 'last'];
    for (const move of moves) expect(moveDay('2026-11-30', move, single)).toBe('2026-11-30');
  });

  it('ne quitte jamais la grille, quel que soit le déplacement et le point de départ', () => {
    const moves: CalendarMove[] = ['up', 'down', 'left', 'right', 'rowStart', 'rowEnd', 'first', 'last'];
    const length = daysBetween(BOUNDS.first, BOUNDS.last) + 1;
    for (let offset = 0; offset < length; offset += 1) {
      const from = addDays(BOUNDS.first, offset);
      for (const move of moves) {
        const to = moveDay(from, move, BOUNDS);
        expect(to >= BOUNDS.first && to <= BOUNDS.last).toBe(true);
      }
    }
  });

  it('garde la colonne avec haut et bas, et la rangée avec gauche et droite', () => {
    // Une semaine entière sépare deux cases voisines d'une même rangée.
    expect(daysBetween(moveDay('2026-12-02', 'left', BOUNDS), '2026-12-02')).toBe(7);
    expect(daysBetween('2026-11-25', moveDay('2026-11-25', 'down', BOUNDS))).toBe(1);
  });
});
