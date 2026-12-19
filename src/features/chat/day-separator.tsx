import { DAY_BUCKET_LABELS, dayBucket, formatDateTime, formatRelativeDay } from '@/lib/format';
import { useNow } from '@/lib/use-now';

interface DaySeparatorProps {
  /** Début du premier tour de ce jour (ms). */
  timestamp: number;
}

/** Repère de date entre deux tours qui ne sont pas du même jour. */
export function DaySeparator({ timestamp }: DaySeparatorProps) {
  // Rafraîchi de loin en loin : « Aujourd'hui » doit devenir « Hier » une fois minuit passé.
  const now = useNow(60_000);
  const bucket = dayBucket(timestamp, now);
  const label = bucket === 'today' || bucket === 'yesterday' ? DAY_BUCKET_LABELS[bucket] : formatRelativeDay(timestamp, now);
  return (
    <div className="thread-day">
      <time className="label" dateTime={new Date(timestamp).toISOString()} title={formatDateTime(timestamp)}>
        {label}
      </time>
    </div>
  );
}
