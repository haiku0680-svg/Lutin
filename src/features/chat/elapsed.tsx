import { cx } from '@/lib/cx';
import { formatElapsed } from '@/lib/format';
import { useNow } from '@/lib/use-now';

interface ElapsedProps {
  /** Début de l'activité (ms). */
  since: number;
  className?: string;
}

/**
 * Chronomètre d'une activité en cours. Isolé dans son propre composant pour que lui seul
 * se redessine chaque seconde, et pas la carte qui le contient.
 */
export function Elapsed({ since, className }: ElapsedProps) {
  const now = useNow(1000);
  return <span className={cx('num', className)}>{formatElapsed(now - since)}</span>;
}
