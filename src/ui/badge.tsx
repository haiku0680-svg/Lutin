import type { ReactNode } from 'react';
import { cx } from '@/lib/cx';
import { shortcutParts } from '@/lib/hotkeys';
import '@/ui/ui.css';

export type Tone = 'neutral' | 'accent' | 'ok' | 'warn' | 'err' | 'info' | 'think';

interface BadgeProps {
  tone?: Tone;
  /** Petit carré de couleur devant le texte. */
  dot?: boolean;
  title?: string;
  className?: string;
  children: ReactNode;
}

/** Étiquette courte et colorée : un état, un compteur, un type. */
export function Badge({ tone = 'neutral', dot = false, title, className, children }: BadgeProps) {
  return (
    <span className={cx('ui-badge', className)} data-tone={tone} title={title}>
      {dot ? <span className="ui-badge-dot" aria-hidden="true" /> : null}
      {children}
    </span>
  );
}

interface KbdProps {
  /** Raccourci au format de `lib/hotkeys` : `Mod+Shift+K`. */
  keys: string;
  className?: string;
}

/** Affiche un raccourci clavier, une touche par capsule. */
export function Kbd({ keys, className }: KbdProps) {
  return (
    <span className={cx('ui-kbd-group', className)}>
      {shortcutParts(keys).map((part, index) => (
        <kbd key={index} className="ui-kbd">
          {part}
        </kbd>
      ))}
    </span>
  );
}
