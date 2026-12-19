/**
 * Tests de `activity-grid.ts`. « Aujourd'hui » est toujours passé en argument (le jeudi
 * 3 décembre 2026) : rien ne dépend de l'horloge de la machine.
 */
import { describe, expect, it } from 'vitest';
import {
  buildActivityGrid,
  CALENDAR_WEEKS,
  calendarStart,
  fillDays,
  intensityLevel,
  levelRange,
  monthMarks,
  streaks,
  type Intensity,
} from '@/features/dashboard/activity-grid';
import { addDays, daysBetween, weekdayIndex } from '@/features/dashboard/day-key';
import type { DayActivity } from '@/features/dashboard/stats-shape';

const TODAY = '2026-12-03';

/** Jours actifs consécutifs à partir de `first`, avec `steps` étapes chacun. */
function run(first: string, length: number, steps = 10): DayActivity[] {
  return Array.from({ length }, (_, index) => ({ date: addDays(first, index), steps }));
}

describe('calendarStart', () => {
  it('commence un lundi, la semaine d’aujourd’hui étant la dernière', () => {
    expect(calendarStart(TODAY, 1)).toBe('2026-11-30');
    expect(calendarStart(TODAY, 2)).toBe('2026-11-23');
    expect(calendarStart('2026-11-30', 1)).toBe('2026-11-30');
    expect(calendarStart('2026-12-06', 1)).toBe('2026-11-30');
  });

  it('remonte d’un an pour 53 semaines', () => {
    expect(CALENDAR_WEEKS).toBe(53);
    const start = calendarStart(TODAY, CALENDAR_WEEKS);
    expect(start).toBe('2025-12-01');
    expect(weekdayIndex(start)).toBe(0);
  });

  it('garde au moins une semaine', () => {
    expect(calendarStart(TODAY, 0)).toBe('2026-11-30');
    expect(calendarStart(TODAY, -4)).toBe('2026-11-30');
  });
});

describe('fillDays', () => {
  it('comble les jours manquants par des zéros', () => {
    const activity = [
      { date: '2026-12-01', steps: 5 },
      { date: '2026-12-03', steps: 2 },
    ];
    expect(fillDays(activity, '2026-11-30', '2026-12-03')).toEqual([
      { date: '2026-11-30', steps: 0 },
      { date: '2026-12-01', steps: 5 },
      { date: '2026-12-02', steps: 0 },
      { date: '2026-12-03', steps: 2 },
    ]);
  });

  it('ignore ce qui tombe hors de l’intervalle', () => {
    const activity = [
      { date: '2012-06-01', steps: 53 },
      { date: '2026-12-02', steps: 4 },
      { date: '2026-12-25', steps: 9 },
    ];
    expect(fillDays(activity, '2026-12-01', '2026-12-03')).toEqual([
      { date: '2026-12-01', steps: 0 },
      { date: '2026-12-02', steps: 4 },
      { date: '2026-12-03', steps: 0 },
    ]);
  });

  it('additionne deux entrées du même jour', () => {
    const activity = [
      { date: '2026-12-03', steps: 4 },
      { date: '2026-12-03', steps: 6 },
    ];
    expect(fillDays(activity, '2026-12-03', '2026-12-03')).toEqual([{ date: '2026-12-03', steps: 10 }]);
  });

  it('rend un jour par jour, sans trou ni doublon, sur une année entière', () => {
    const days = fillDays([], '2025-12-01', TODAY);
    expect(days).toHaveLength(daysBetween('2025-12-01', TODAY) + 1);
    expect(days[0]?.date).toBe('2025-12-01');
    expect(days.at(-1)?.date).toBe(TODAY);
    expect(new Set(days.map((day) => day.date)).size).toBe(days.length);
  });

  it('ne rend rien si la fin précède le début', () => {
    expect(fillDays([], '2026-12-03', '2026-12-01')).toEqual([]);
  });
});

describe('intensityLevel', () => {
  it('vaut zéro sans activité, ou sans référence', () => {
    expect(intensityLevel(0, 100)).toBe(0);
    expect(intensityLevel(-3, 100)).toBe(0);
    expect(intensityLevel(5, 0)).toBe(0);
    expect(intensityLevel(Number.NaN, 100)).toBe(0);
  });

  it('découpe le maximum en quatre tranches égales, bornes hautes incluses', () => {
    expect(intensityLevel(1, 100)).toBe(1);
    expect(intensityLevel(25, 100)).toBe(1);
    expect(intensityLevel(26, 100)).toBe(2);
    expect(intensityLevel(50, 100)).toBe(2);
    expect(intensityLevel(51, 100)).toBe(3);
    expect(intensityLevel(75, 100)).toBe(3);
    expect(intensityLevel(76, 100)).toBe(4);
    expect(intensityLevel(100, 100)).toBe(4);
  });

  it('donne toujours le palier le plus haut au jour le plus chargé', () => {
    for (const max of [1, 2, 3, 7, 53, 1212]) expect(intensityLevel(max, max)).toBe(4);
  });

  it('plafonne au-delà du maximum', () => {
    expect(intensityLevel(150, 100)).toBe(4);
  });

  it('ne décroît jamais quand l’activité augmente', () => {
    for (const max of [1, 3, 10, 97, 1212]) {
      let previous = 0;
      for (let steps = 0; steps <= max; steps += 1) {
        const level = intensityLevel(steps, max);
        expect(level).toBeGreaterThanOrEqual(previous);
        previous = level;
      }
    }
  });
});

describe('levelRange', () => {
  it('donne les bornes de chaque palier', () => {
    expect(levelRange(1, 100)).toEqual({ from: 1, to: 25 });
    expect(levelRange(2, 100)).toEqual({ from: 26, to: 50 });
    expect(levelRange(3, 100)).toEqual({ from: 51, to: 75 });
    expect(levelRange(4, 100)).toEqual({ from: 76, to: 100 });
  });

  it('n’a pas de bornes pour le palier zéro ni sans activité', () => {
    expect(levelRange(0, 100)).toBeNull();
    expect(levelRange(2, 0)).toBeNull();
  });

  it('signale un palier qu’aucun nombre entier n’atteint', () => {
    // Avec 3 étapes au plus, 1 étape tombe déjà dans le deuxième quart.
    expect(levelRange(1, 3)).toBeNull();
    expect(levelRange(2, 3)).toEqual({ from: 1, to: 1 });
    expect(levelRange(4, 3)).toEqual({ from: 3, to: 3 });
  });

  it('s’accorde avec intensityLevel : chaque nombre d’étapes est dans les bornes de son palier', () => {
    for (let max = 1; max <= 60; max += 1) {
      for (let steps = 1; steps <= max; steps += 1) {
        const range = levelRange(intensityLevel(steps, max), max);
        expect(range).not.toBeNull();
        if (range) {
          expect(steps).toBeGreaterThanOrEqual(range.from);
          expect(steps).toBeLessThanOrEqual(range.to);
        }
      }
    }
  });

  it('pave l’échelle sans trou ni recouvrement', () => {
    for (const max of [4, 10, 53, 1212]) {
      const levels: Intensity[] = [1, 2, 3, 4];
      const ranges = levels.map((level) => levelRange(level, max)).filter((range) => range !== null);
      expect(ranges[0]?.from).toBe(1);
      expect(ranges.at(-1)?.to).toBe(max);
      for (let index = 1; index < ranges.length; index += 1) {
        expect(ranges[index]?.from).toBe((ranges[index - 1]?.to ?? 0) + 1);
      }
    }
  });
});

describe('buildActivityGrid', () => {
  const activity: DayActivity[] = [
    { date: '2026-11-01', steps: 7 },
    { date: '2026-11-24', steps: 4 },
    { date: '2026-11-27', steps: 10 },
    { date: '2026-12-03', steps: 20 },
    { date: '2026-12-25', steps: 99 },
  ];
  const grid = buildActivityGrid(activity, { today: TODAY, weeks: 2, periodStart: '2026-11-27' });

  it('range les jours en colonnes de sept, du lundi au dimanche', () => {
    expect(grid.first).toBe('2026-11-23');
    expect(grid.last).toBe(TODAY);
    expect(grid.weeks.map((week) => week.start)).toEqual(['2026-11-23', '2026-11-30']);
    for (const week of grid.weeks) expect(week.days).toHaveLength(7);
    expect(grid.weeks[0]?.days.map((day) => day?.date)).toEqual([
      '2026-11-23',
      '2026-11-24',
      '2026-11-25',
      '2026-11-26',
      '2026-11-27',
      '2026-11-28',
      '2026-11-29',
    ]);
  });

  it('laisse vides les jours à venir de la semaine en cours', () => {
    expect(grid.weeks[1]?.days.map((day) => day?.date ?? null)).toEqual([
      '2026-11-30',
      '2026-12-01',
      '2026-12-02',
      '2026-12-03',
      null,
      null,
      null,
    ]);
  });

  it('fait exister les jours sans activité, au palier zéro', () => {
    const quiet = grid.weeks[0]?.days[0];
    expect(quiet).toEqual({ date: '2026-11-23', steps: 0, level: 0, inPeriod: false });
  });

  it('ne compte que ce qui tombe dans la grille', () => {
    expect(grid.steps).toBe(34);
    expect(grid.activeDays).toBe(3);
    expect(grid.max).toBe(20);
    expect(grid.best).toEqual({ date: '2026-12-03', steps: 20 });
  });

  /** Les cases de la grille, par date. */
  const cells = new Map(
    grid.weeks
      .flatMap((week) => week.days)
      .filter((day) => day !== null)
      .map((day) => [day.date, day] as const),
  );

  it('attribue les paliers par rapport au jour le plus chargé de la grille', () => {
    expect(cells.get('2026-11-24')?.level).toBe(1);
    expect(cells.get('2026-11-27')?.level).toBe(2);
    expect(cells.get('2026-12-03')?.level).toBe(4);
  });

  it('distingue les jours de la période choisie des jours antérieurs', () => {
    expect(cells.get('2026-11-26')?.inPeriod).toBe(false);
    expect(cells.get('2026-11-27')?.inPeriod).toBe(true);
    expect(cells.get('2026-12-03')?.inPeriod).toBe(true);
  });

  it('met toute la grille dans la période quand celle-ci n’a pas de début', () => {
    const whole = buildActivityGrid(activity, { today: TODAY, weeks: 2, periodStart: null });
    for (const week of whole.weeks) for (const day of week.days) if (day) expect(day.inPeriod).toBe(true);
  });

  it('retient le plus récent des jours les plus chargés', () => {
    const tied = buildActivityGrid(
      [
        { date: '2026-11-24', steps: 5 },
        { date: '2026-12-01', steps: 5 },
      ],
      { today: TODAY, weeks: 2, periodStart: null },
    );
    expect(tied.best).toEqual({ date: '2026-12-01', steps: 5 });
  });

  it('reste cohérente sans aucune activité', () => {
    const empty = buildActivityGrid([], { today: TODAY, weeks: 3, periodStart: null });
    expect(empty.weeks).toHaveLength(3);
    expect(empty.max).toBe(0);
    expect(empty.steps).toBe(0);
    expect(empty.activeDays).toBe(0);
    expect(empty.best).toBeNull();
    for (const week of empty.weeks) for (const day of week.days) if (day) expect(day.level).toBe(0);
  });

  it('remplit la dernière colonne un dimanche, et n’y met qu’une case un lundi', () => {
    const sunday = buildActivityGrid([], { today: '2026-12-06', weeks: 1, periodStart: null });
    expect(sunday.weeks[0]?.days.every((day) => day !== null)).toBe(true);
    const monday = buildActivityGrid([], { today: '2026-11-30', weeks: 1, periodStart: null });
    expect(monday.weeks[0]?.days.filter((day) => day !== null)).toHaveLength(1);
  });

  it('tient une année entière en 53 colonnes', () => {
    const year = buildActivityGrid(run('2026-11-29', 5), { today: TODAY, weeks: CALENDAR_WEEKS, periodStart: null });
    expect(year.weeks).toHaveLength(53);
    expect(year.first).toBe('2025-12-01');
    expect(year.activeDays).toBe(5);
  });
});

describe('monthMarks', () => {
  const marksFor = (today: string, weeks: number, minGap?: number) =>
    monthMarks(buildActivityGrid([], { today, weeks, periodStart: null }).weeks, minGap);

  it('annonce un mois au-dessus de la colonne qui contient son premier jour', () => {
    // Dix colonnes du lundi 28 septembre au jeudi 3 décembre 2026.
    expect(marksFor(TODAY, 10)).toEqual([
      { column: 0, month: '2026-10-01' },
      { column: 4, month: '2026-11-01' },
      { column: 9, month: '2026-12-01' },
    ]);
  });

  it('annonce aussi le mois de la première colonne quand il y a la place', () => {
    // Huit colonnes à partir du lundi 12 octobre : novembre commence à la colonne 2.
    expect(marksFor(TODAY, 8, 2)).toEqual([
      { column: 0, month: '2026-10-01' },
      { column: 2, month: '2026-11-01' },
      { column: 7, month: '2026-12-01' },
    ]);
  });

  it('y renonce quand l’étiquette suivante est trop proche', () => {
    expect(marksFor(TODAY, 8, 3)).toEqual([
      { column: 2, month: '2026-11-01' },
      { column: 7, month: '2026-12-01' },
    ]);
  });

  it('n’annonce pas un mois dont le premier jour est encore à venir', () => {
    // Lundi 30 novembre : le 1er décembre est dans la colonne, mais pas encore arrivé.
    expect(marksFor('2026-11-30', 2)).toEqual([{ column: 0, month: '2026-11-01' }]);
  });

  it('ne rend rien sans colonne', () => {
    expect(monthMarks([])).toEqual([]);
  });
});

describe('streaks', () => {
  it('compte les jours actifs d’affilée jusqu’à aujourd’hui', () => {
    expect(streaks(run('2026-11-29', 5), TODAY)).toEqual({ current: 5, longest: 5, activeToday: true, open: false });
  });

  it('garde la série en cours tant que la journée d’aujourd’hui n’est pas finie', () => {
    expect(streaks(run('2026-11-29', 5), '2026-12-04')).toEqual({
      current: 5,
      longest: 5,
      activeToday: false,
      open: false,
    });
  });

  it('la rompt dès qu’une journée entière a été manquée', () => {
    const result = streaks(run('2026-11-29', 5), '2026-12-05');
    expect(result.current).toBe(0);
    expect(result.longest).toBe(5);
  });

  it('distingue la série en cours de la plus longue', () => {
    const activity = [...run('2026-11-20', 3), ...run('2026-11-25', 1), ...run('2026-12-02', 2)];
    const result = streaks(activity, TODAY);
    expect(result.current).toBe(2);
    expect(result.longest).toBe(3);
  });

  it('ignore les jours postérieurs à aujourd’hui (horloge déréglée)', () => {
    expect(streaks(run(TODAY, 3), TODAY)).toEqual({ current: 1, longest: 1, activeToday: true, open: false });
  });

  it('ignore les jours sans étape et l’ordre des entrées', () => {
    const activity = [
      { date: '2026-12-03', steps: 4 },
      { date: '2026-12-02', steps: 0 },
      { date: '2026-12-01', steps: 9 },
    ];
    expect(streaks(activity, TODAY).current).toBe(1);
    expect(streaks(activity, TODAY).longest).toBe(1);
  });

  it('signale une série qui touche le début de la fenêtre observée', () => {
    const activity = run('2026-11-29', 5);
    expect(streaks(activity, TODAY, '2026-11-29').open).toBe(true);
    expect(streaks(activity, TODAY, '2026-11-30').open).toBe(true);
    expect(streaks(activity, TODAY, '2026-11-28').open).toBe(false);
  });

  it('vaut zéro sans activité', () => {
    expect(streaks([], TODAY, '2025-12-01')).toEqual({ current: 0, longest: 0, activeToday: false, open: false });
  });
});
