import '@/features/lutin/lutin.css';
import { CANVAS, frameKey, MOOD_LABELS, restKey, spritePaths } from '@/features/lutin/sprite-frames';
import { usePrefersReducedMotion, useTickValue } from '@/features/lutin/ticker';
import { cx } from '@/lib/cx';
import type { Mood } from '@/state/session-reducer';

interface LutinSpriteProps {
  mood?: Mood;
  /** Taille d'un pixel du lutin, en pixels CSS. Le sprite mesure 15 fois cette valeur. */
  scale?: number;
  /** Faux : pose fixe (aperçus, listes denses). */
  animated?: boolean;
  /** Description pour les lecteurs d'écran ; sans elle le lutin est purement décoratif. */
  label?: string;
  className?: string;
}

/** Le lutin : la mascotte en pixels, dont la pose reflète ce que fait l'agent. */
export function LutinSprite({ mood = 'idle', scale = 3, animated = true, label, className }: LutinSpriteProps) {
  const reducedMotion = usePrefersReducedMotion();
  const moving = animated && !reducedMotion;
  const key = useTickValue((tick) => frameKey(mood, tick), moving);
  const paths = spritePaths(mood, moving ? key : restKey(mood));
  const size = CANVAS * scale;

  return (
    <svg
      className={cx('lutin', className)}
      data-mood={mood}
      width={size}
      height={size}
      viewBox={`0 0 ${CANVAS} ${CANVAS}`}
      shapeRendering="crispEdges"
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      <path className="lutin-hat" d={paths.hat} />
      <path className="lutin-shine" d={paths.shine} />
      <path className="lutin-body" d={paths.body} />
      <path className="lutin-eye" d={paths.eye} />
      <path className="lutin-mark" d={paths.mark} />
    </svg>
  );
}

/** « Le lutin réfléchit », « Le lutin dort »… */
export function moodSentence(mood: Mood): string {
  return `Le lutin ${MOOD_LABELS[mood]}`;
}
