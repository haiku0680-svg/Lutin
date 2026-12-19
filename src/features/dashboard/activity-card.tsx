import { useMemo } from 'react';
import { ActivityCalendar } from '@/features/dashboard/activity-calendar';
import {
  buildActivityGrid,
  levelRange,
  streaks,
  type ActivityGrid,
  type Intensity,
} from '@/features/dashboard/activity-grid';
import { calendarMetrics } from '@/features/dashboard/calendar-layout';
import { DashboardCard } from '@/features/dashboard/dashboard-card';
import { formatDay } from '@/features/dashboard/dashboard-format';
import type { DayKey } from '@/features/dashboard/day-key';
import type { DayActivity } from '@/features/dashboard/stats-shape';
import { useElementWidth } from '@/features/dashboard/use-element-width';
import { formatInteger, plural } from '@/lib/format';
import { ErrorState } from '@/ui/states';

interface ActivityCardProps {
  /** Jours actifs de l'année écoulée ; `null` tant que la réponse n'est pas arrivée. */
  activity: readonly DayActivity[] | null;
  /** Échec du chargement ; n'est montré que s'il n'y a aucune activité à afficher. */
  error: string | null;
  onRetry: () => void;
  today: DayKey;
  /** Premier jour de la période choisie ; `null` : tout l'historique. */
  periodStart: DayKey | null;
}

/** Largeur de la colonne des noms de jours : doit rester égale à `--dash-weekday` (dashboard.css). */
const WEEKDAY_COLUMN = 32;
/**
 * Chaque case occupe son carré plus l'espace qui la sépare de la suivante ; la dernière
 * colonne traîne donc un espace invisible, qu'il faut réserver pour ne pas déborder.
 */
const TRAILING_GAP = 4;

const LEVELS: readonly Intensity[] = [0, 1, 2, 3, 4];

function levelTitle(level: Intensity, max: number): string | undefined {
  if (level === 0) return 'Aucune activité';
  const range = levelRange(level, max);
  if (!range) return undefined;
  return range.from === range.to
    ? plural(range.to, 'étape')
    : `${formatInteger(range.from)} à ${plural(range.to, 'étape')}`;
}

function Legend({ grid, showOutside }: { grid: ActivityGrid; showOutside: boolean }) {
  const scale =
    grid.max > 0
      ? `Échelle d’intensité : quatre paliers, jusqu’à ${plural(grid.max, 'étape')} par jour`
      : 'Échelle d’intensité : quatre paliers';
  return (
    <div className="dash-legend">
      {showOutside ? (
        <span className="dash-legend-key">
          <span className="dash-swatch" data-level="2" data-out="" aria-hidden="true" />
          Hors période
        </span>
      ) : null}
      <span className="dash-legend-scale" role="img" aria-label={scale}>
        <span>Moins</span>
        {LEVELS.map((level) => (
          <span key={level} className="dash-swatch" data-level={level} title={levelTitle(level, grid.max)} />
        ))}
        <span>Plus</span>
      </span>
    </div>
  );
}

/**
 * Carte « Activité » : le calendrier de l'année écoulée, quelle que soit la période
 * choisie. Les jours de la période y sont à l'encre d'accent, les autres en ton neutre :
 * on voit d'un coup d'œil où la période se situe dans l'année.
 */
export function ActivityCard({ activity, error, onRetry, today, periodStart }: ActivityCardProps) {
  const { ref, width } = useElementWidth<HTMLDivElement>();
  const metrics = calendarMetrics(width === null ? null : width - WEEKDAY_COLUMN - TRAILING_GAP);

  const grid = useMemo(
    () => (activity ? buildActivityGrid(activity, { today, weeks: metrics.weeks, periodStart }) : null),
    [activity, today, metrics.weeks, periodStart],
  );

  // Les jours actifs réellement visibles : sur un écran étroit la grille montre moins d'un an.
  const visible = useMemo(
    () => (activity && grid ? activity.filter((day) => day.date >= grid.first && day.date <= grid.last) : []),
    [activity, grid],
  );
  const longest = useMemo(() => streaks(visible, today).longest, [visible, today]);

  const weeks = grid?.weeks.length ?? metrics.weeks;

  return (
    <DashboardCard title="Activité" meta={plural(weeks, 'dernière semaine', 'dernières semaines')}>
      <div className="dash-card-body">
        <div ref={ref} className="dash-cal-fit">
          {grid ? (
            <ActivityCalendar grid={grid} metrics={metrics} />
          ) : error !== null ? (
            <ErrorState compact title="Impossible de charger le calendrier" message={error} onRetry={onRetry} />
          ) : (
            <div className="dash-cal-skeleton" role="status">
              <span className="sr-only">Chargement du calendrier…</span>
            </div>
          )}
        </div>

        {grid ? (
          <>
            <div className="dash-cal-footer">
              {grid.best ? (
                <p className="dash-facts">
                  <span className="dash-fact">
                    Jour le plus chargé
                    <strong className="num">
                      {formatDay(grid.best.date)}, {plural(grid.best.steps, 'étape')}
                    </strong>
                  </span>
                  <span className="dash-fact">
                    Plus longue série
                    <strong className="num">{plural(longest, 'jour')}</strong>
                  </span>
                </p>
              ) : (
                <p className="dash-facts">Aucune activité sur ces semaines</p>
              )}
              <Legend grid={grid} showOutside={periodStart !== null && grid.first < periodStart} />
            </div>

            {visible.length > 0 ? (
              <table className="sr-only">
                <caption>
                  Étapes par jour, du {formatDay(grid.first, 'long')} au {formatDay(grid.last, 'long')}. Les jours
                  absents du tableau n’ont eu aucune activité.
                </caption>
                <thead>
                  <tr>
                    <th scope="col">Jour</th>
                    <th scope="col">Étapes</th>
                  </tr>
                </thead>
                <tbody>
                  {[...visible].reverse().map((day) => (
                    <tr key={day.date}>
                      <th scope="row">{formatDay(day.date, 'long')}</th>
                      <td>{formatInteger(day.steps)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : null}
          </>
        ) : null}
      </div>
    </DashboardCard>
  );
}
