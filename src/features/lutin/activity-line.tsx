import type { SessionID } from '@/api/types';
import '@/features/lutin/lutin.css';
import { LutinSprite } from '@/features/lutin/lutin-sprite';
import { Scanner, scannerForMood } from '@/features/lutin/scanner';
import { useSettledMood } from '@/features/lutin/use-mood';
import { cx } from '@/lib/cx';
import { formatElapsed } from '@/lib/format';
import { useNow } from '@/lib/use-now';
import { useActivity, useIsBusy } from '@/state/session-store';

interface ActivityLineProps {
  sessionID: SessionID | null;
  className?: string;
}

/**
 * Ce que fait l'agent, en une ligne : le lutin, le scanner, un verbe (« lit », « exécute »…),
 * sa cible et un chronomètre. Rien n'est affiché quand l'agent est au repos.
 */
export function ActivityLine({ sessionID, className }: ActivityLineProps) {
  const activity = useActivity(sessionID);
  const busy = useIsBusy(sessionID);
  const mood = useSettledMood(activity);
  const running = busy || mood === 'thinking' || mood === 'writing' || mood === 'working' || mood === 'waiting';
  const now = useNow(1000, running);

  if (mood === 'idle' || mood === 'sleeping') return null;

  const scanner = scannerForMood(mood);
  return (
    <div className={cx('activity-line', className)} data-mood={mood} role="status" aria-live="polite">
      <LutinSprite mood={mood} scale={2} />
      <Scanner mode={scanner.mode} tone={scanner.tone} />
      <span className="activity-line-label">{activity.label}</span>
      {activity.detail ? <span className="activity-line-detail truncate">{activity.detail}</span> : null}
      {running ? <span className="activity-line-time num">{formatElapsed(now - activity.since)}</span> : null}
    </div>
  );
}
