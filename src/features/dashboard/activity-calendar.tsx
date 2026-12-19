import { memo, useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { monthMarks, type ActivityGrid, type DayCell, type WeekColumn } from '@/features/dashboard/activity-grid';
import type { CalendarMetrics } from '@/features/dashboard/calendar-layout';
import { moveDay, moveForKey } from '@/features/dashboard/calendar-navigation';
import { CalendarTooltip } from '@/features/dashboard/calendar-tooltip';
import { formatDay, formatMonth, WEEKDAYS } from '@/features/dashboard/dashboard-format';
import { clampDay, type DayKey } from '@/features/dashboard/day-key';
import { plural } from '@/lib/format';

interface ActivityCalendarProps {
  grid: ActivityGrid;
  metrics: CalendarMetrics;
}

/** Jours dont le nom est écrit à gauche de la grille : un sur deux, les autres se devinent. */
const NAMED_ROWS = new Set([0, 2, 4]);

/** Largeur minimale (px) à laisser à un nom de mois pour qu'il ne touche pas le suivant. */
const MONTH_LABEL_WIDTH = 44;

function stepsText(cell: DayCell): string {
  return cell.steps > 0 ? plural(cell.steps, 'étape') : 'aucune activité';
}

function cellLabel(cell: DayCell): string {
  return `${formatDay(cell.date, 'long')} : ${stepsText(cell)}${cell.inPeriod ? '' : ', hors période'}`;
}

function dayOf(target: EventTarget | null): DayKey | null {
  return target instanceof HTMLElement ? (target.dataset.date ?? null) : null;
}

interface CalendarRowsProps {
  weeks: readonly WeekColumn[];
  /** La seule case atteignable par Tab ; les flèches font le reste. */
  tabStop: DayKey;
}

// Mémoïsé : survoler une case ne change que la bulle, pas les 371 cases.
const CalendarRows = memo(function CalendarRows({ weeks, tabStop }: CalendarRowsProps) {
  return WEEKDAYS.map((weekday, row) => (
    <div key={weekday.name} role="row" className="dash-cal-row">
      <span role="rowheader" className="dash-cal-weekday label" aria-label={weekday.name}>
        {NAMED_ROWS.has(row) ? weekday.short : null}
      </span>
      {weeks.map((week) => {
        const cell = week.days[row];
        // Jour à venir de la semaine en cours : la place est gardée, sans case.
        if (!cell) return <span key={week.start} role="gridcell" className="dash-cal-void" />;
        return (
          <span
            key={week.start}
            role="gridcell"
            className="dash-cal-cell"
            tabIndex={cell.date === tabStop ? 0 : -1}
            data-date={cell.date}
            data-level={cell.level}
            data-out={cell.inPeriod ? undefined : ''}
            aria-label={cellLabel(cell)}
          />
        );
      })}
    </div>
  ));
});

/**
 * La grille du calendrier : une case par jour, les semaines en colonnes. Une bulle décrit
 * la case survolée ou atteinte au clavier (Tab entre dans la grille, les flèches s'y déplacent).
 */
export function ActivityCalendar({ grid, metrics }: ActivityCalendarProps) {
  const gridRef = useRef<HTMLDivElement>(null);
  const [cursor, setCursor] = useState<DayKey>(grid.last);
  const [hovered, setHovered] = useState<DayKey | null>(null);
  const [focused, setFocused] = useState<DayKey | null>(null);

  // Le défilement déplace les cases sous un pointeur immobile sans émettre de survol : la
  // bulle décrirait alors une case qui n'est plus sous la souris. On la retire.
  useEffect(() => {
    if (hovered === null) return undefined;
    const forget = (): void => setHovered(null);
    window.addEventListener('scroll', forget, { capture: true, passive: true });
    return () => window.removeEventListener('scroll', forget, { capture: true });
  }, [hovered]);

  const days = useMemo(() => {
    const byDate = new Map<DayKey, DayCell>();
    for (const week of grid.weeks) for (const day of week.days) if (day) byDate.set(day.date, day);
    return byDate;
  }, [grid]);

  const pitch = metrics.cell + metrics.gap;
  const labelSpan = Math.max(1, Math.ceil(MONTH_LABEL_WIDTH / pitch));
  const marks = useMemo(() => monthMarks(grid.weeks, labelSpan), [grid, labelSpan]);

  // La grille peut rétrécir (fenêtre plus étroite) ou avancer d'un jour : l'arrêt de
  // tabulation suit, pour ne jamais désigner une case qui n'existe plus.
  const tabStop = clampDay(cursor, grid.first, grid.last);
  const shownDay = hovered ?? focused;
  const shown = shownDay === null ? undefined : days.get(shownDay);

  const cellElement = (day: DayKey): HTMLElement | null =>
    gridRef.current?.querySelector<HTMLElement>(`[data-date="${day}"]`) ?? null;

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'Escape') {
      if (shown === undefined) return;
      // La touche a servi à fermer la bulle : elle ne doit rien déclencher d'autre.
      event.preventDefault();
      event.stopPropagation();
      setHovered(null);
      setFocused(null);
      return;
    }
    const move = moveForKey(event);
    const current = dayOf(event.target);
    if (move === null || current === null) return;
    event.preventDefault();
    const next = moveDay(current, move, { first: grid.first, last: grid.last });
    if (next !== current) cellElement(next)?.focus();
  };

  const style = {
    '--dash-cell': `${metrics.cell}px`,
    '--dash-gap': `${metrics.gap}px`,
    '--dash-weeks': grid.weeks.length,
  } as CSSProperties;

  return (
    <div className="dash-cal" style={style}>
      <div className="dash-cal-months" aria-hidden="true">
        {marks.map((mark) => {
          // Près du bord droit, le nom s'aligne à droite pour ne pas dépasser de la grille.
          const start = Math.min(mark.column, Math.max(0, grid.weeks.length - labelSpan));
          return (
            <span
              key={mark.month}
              className="dash-cal-month label"
              data-align={start < mark.column ? 'end' : undefined}
              style={{ gridColumn: `${start + 2} / span ${labelSpan}` }}
            >
              {formatMonth(mark.month)}
            </span>
          );
        })}
      </div>

      <div
        ref={gridRef}
        className="dash-cal-grid"
        role="grid"
        aria-label="Calendrier d’activité : étapes par jour"
        onKeyDown={onKeyDown}
        onPointerOver={(event) => setHovered(dayOf(event.target))}
        onPointerLeave={() => setHovered(null)}
        onFocus={(event) => {
          const day = dayOf(event.target);
          if (day === null) return;
          setCursor(day);
          // Un clic donne aussi le focus : la bulle « au focus » est réservée au clavier,
          // la souris a déjà la sienne au survol.
          setFocused(event.target.matches(':focus-visible') ? day : null);
        }}
        onBlur={() => setFocused(null)}
      >
        <CalendarRows weeks={grid.weeks} tabStop={tabStop} />
      </div>

      {shown ? (
        <CalendarTooltip anchor={() => cellElement(shown.date)} anchorKey={shown.date} anchorSize={metrics.cell}>
          <span className="dash-tip-date">{formatDay(shown.date, 'long')}</span>
          <span className="dash-tip-value num" data-active={shown.steps > 0 || undefined}>
            {stepsText(shown)}
          </span>
          {shown.inPeriod ? null : <span className="dash-tip-note">hors de la période choisie</span>}
        </CalendarTooltip>
      ) : null}
    </div>
  );
}
