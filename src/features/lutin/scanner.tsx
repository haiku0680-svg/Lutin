import type { CSSProperties } from 'react';
import '@/features/lutin/lutin.css';
import { cx } from '@/lib/cx';
import type { Mood } from '@/state/session-reducer';

export type ScannerMode = 'scan' | 'pulse' | 'still' | 'off';
export type ScannerTone = 'accent' | 'think' | 'info' | 'warn' | 'err' | 'ok';

interface ScannerProps {
  mode?: ScannerMode;
  tone?: ScannerTone;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

// Le nombre de cellules est lié aux images clés de `scanner-pass` (voir lutin.css).
const CELLS = [0, 1, 2, 3, 4, 5, 6, 7] as const;

/**
 * Le « petit machin qui bouge » du CLI : une rangée de blocs balayée par une tête
 * lumineuse qui laisse une traînée. Entièrement en CSS (aucun rendu React par image).
 */
export function Scanner({ mode = 'scan', tone = 'accent', size = 'md', className }: ScannerProps) {
  return (
    <span className={cx('scanner', className)} data-mode={mode} data-tone={tone} data-size={size} aria-hidden="true">
      {CELLS.map((index) => (
        <span key={index} className="scanner-cell" style={{ '--i': index } as CSSProperties} />
      ))}
    </span>
  );
}

/** Aspect du scanner pour chaque humeur de l'agent. */
export function scannerForMood(mood: Mood): { mode: ScannerMode; tone: ScannerTone } {
  switch (mood) {
    case 'thinking':
      return { mode: 'scan', tone: 'think' };
    case 'writing':
      return { mode: 'scan', tone: 'accent' };
    case 'working':
      return { mode: 'scan', tone: 'info' };
    case 'waiting':
      return { mode: 'pulse', tone: 'warn' };
    case 'error':
      return { mode: 'still', tone: 'err' };
    case 'done':
      return { mode: 'still', tone: 'ok' };
    case 'idle':
    case 'sleeping':
      return { mode: 'off', tone: 'accent' };
  }
}
