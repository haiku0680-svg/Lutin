/**
 * Déplacement au clavier dans le calendrier d'activité. La grille est transposée par
 * rapport à un agenda : les semaines sont des colonnes, donc ← → changent de semaine et
 * ↑ ↓ de jour. Le focus ne quitte jamais sa colonne ni la grille : une flèche déplace
 * d'une case dans sa direction, ou ne fait rien.
 */
import { addDays, startOfWeek, weekdayIndex, type DayKey } from '@/features/dashboard/day-key';

export type CalendarMove = 'up' | 'down' | 'left' | 'right' | 'rowStart' | 'rowEnd' | 'first' | 'last';

interface KeyPress {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
}

/** Traduit une touche en déplacement ; `null` si la touche ne concerne pas la grille. */
export function moveForKey(event: KeyPress): CalendarMove | null {
  const whole = event.ctrlKey || event.metaKey;
  switch (event.key) {
    case 'ArrowUp':
      return 'up';
    case 'ArrowDown':
      return 'down';
    case 'ArrowLeft':
      return 'left';
    case 'ArrowRight':
      return 'right';
    case 'Home':
      return whole ? 'first' : 'rowStart';
    case 'End':
      return whole ? 'last' : 'rowEnd';
    default:
      return null;
  }
}

interface Bounds {
  /** Premier jour de la grille : toujours un lundi. */
  first: DayKey;
  /** Dernier jour de la grille : aujourd'hui, n'importe quel jour de la semaine. */
  last: DayKey;
}

/** Jour atteint depuis `current` ; `current` lui-même quand le déplacement est impossible. */
export function moveDay(current: DayKey, move: CalendarMove, bounds: Bounds): DayKey {
  const { first, last } = bounds;
  const weekday = weekdayIndex(current);
  switch (move) {
    case 'up':
      return weekday === 0 ? current : addDays(current, -1);
    case 'down': {
      const target = addDays(current, 1);
      return weekday === 6 || target > last ? current : target;
    }
    case 'left': {
      const target = addDays(current, -7);
      return target < first ? current : target;
    }
    case 'right': {
      const target = addDays(current, 7);
      if (target <= last) return target;
      // La dernière colonne s'arrête à aujourd'hui : on y entre par sa dernière case.
      return startOfWeek(current) === startOfWeek(last) ? current : last;
    }
    case 'rowStart':
      return addDays(first, weekday);
    case 'rowEnd': {
      const target = addDays(startOfWeek(last), weekday);
      if (target <= last) return target;
      // Ce jour de la semaine n'est pas encore arrivé : la rangée s'arrête une colonne avant.
      const previous = addDays(target, -7);
      return previous < first ? current : previous;
    }
    case 'first':
      return first;
    case 'last':
      return last;
  }
}
