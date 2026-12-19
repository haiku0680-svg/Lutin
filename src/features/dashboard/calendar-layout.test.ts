import { describe, expect, it } from 'vitest';
import { calendarMetrics, calendarWidth, MIN_WEEKS } from '@/features/dashboard/calendar-layout';

describe('calendarWidth', () => {
  it('compte un espace de moins que de colonnes', () => {
    expect(calendarWidth({ weeks: 53, cell: 16, gap: 4 })).toBe(1056);
    expect(calendarWidth({ weeks: 1, cell: 16, gap: 4 })).toBe(16);
    expect(calendarWidth({ weeks: 53, cell: 8, gap: 2 })).toBe(528);
  });
});

describe('calendarMetrics', () => {
  it('part du gabarit le plus généreux tant que la largeur n’est pas mesurée', () => {
    expect(calendarMetrics(null)).toEqual({ weeks: 53, cell: 16, gap: 4 });
    expect(calendarMetrics(Number.NaN)).toEqual({ weeks: 53, cell: 16, gap: 4 });
  });

  it('garde les cases de 16 px dès que l’année tient', () => {
    expect(calendarMetrics(1056)).toEqual({ weeks: 53, cell: 16, gap: 4 });
    expect(calendarMetrics(4000)).toEqual({ weeks: 53, cell: 16, gap: 4 });
  });

  it('rétrécit les cases, et l’espace avec elles, pour continuer à montrer l’année', () => {
    expect(calendarMetrics(1055)).toEqual({ weeks: 53, cell: 15, gap: 4 });
    expect(calendarMetrics(950)).toEqual({ weeks: 53, cell: 14, gap: 4 });
    expect(calendarMetrics(949)).toEqual({ weeks: 53, cell: 13, gap: 3 });
    // Largeur disponible dans la fenêtre la plus étroite de l'app.
    expect(calendarMetrics(776)).toEqual({ weeks: 53, cell: 11, gap: 3 });
    expect(calendarMetrics(581)).toEqual({ weeks: 53, cell: 9, gap: 2 });
    expect(calendarMetrics(528)).toEqual({ weeks: 53, cell: 8, gap: 2 });
  });

  it('montre moins de semaines quand même les plus petites cases ne suffisent plus', () => {
    expect(calendarMetrics(527)).toEqual({ weeks: 52, cell: 8, gap: 2 });
    expect(calendarMetrics(300)).toEqual({ weeks: 30, cell: 8, gap: 2 });
  });

  it('ne descend jamais sous le nombre minimal de semaines', () => {
    expect(MIN_WEEKS).toBe(12);
    expect(calendarMetrics(50)).toEqual({ weeks: 12, cell: 8, gap: 2 });
    expect(calendarMetrics(0)).toEqual({ weeks: 12, cell: 8, gap: 2 });
    expect(calendarMetrics(-200)).toEqual({ weeks: 12, cell: 8, gap: 2 });
  });

  it('ne déborde jamais de la largeur donnée, tant que le minimum de semaines y tient', () => {
    const narrowest = calendarWidth({ weeks: MIN_WEEKS, cell: 8, gap: 2 });
    for (let width = narrowest; width <= 1300; width += 1) {
      expect(calendarWidth(calendarMetrics(width))).toBeLessThanOrEqual(width);
    }
  });

  it('ne grossit jamais les cases ni n’ajoute de semaines quand la largeur diminue', () => {
    let previous = calendarMetrics(1300);
    for (let width = 1299; width >= 0; width -= 1) {
      const metrics = calendarMetrics(width);
      expect(metrics.cell).toBeLessThanOrEqual(previous.cell);
      expect(metrics.weeks).toBeLessThanOrEqual(previous.weeks);
      previous = metrics;
    }
  });

  it('respecte un nombre maximal de semaines plus petit', () => {
    expect(calendarMetrics(2000, 20)).toEqual({ weeks: 20, cell: 16, gap: 4 });
    expect(calendarMetrics(100, 20)).toEqual({ weeks: 12, cell: 8, gap: 2 });
  });
});
