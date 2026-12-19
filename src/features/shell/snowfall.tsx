import type { CSSProperties } from 'react';

const FLAKES = Array.from({ length: 38 }, (_, index) => ({
  left: `${(index * 47 + 11) % 100}%`,
  top: `${-12 + ((index * 29) % 84)}%`,
  delay: `${-((index * 17) % 43)}s`,
  duration: `${7 + ((index * 11) % 8)}s`,
  size: `${1.5 + ((index * 7) % 6) * 0.42}px`,
  drift: `${((index * 31) % 150) - 75}px`,
  blur: `${index % 7 === 0 ? 1.4 : index % 3 === 0 ? 0.6 : 0}px`,
  opacity: 0.14 + ((index * 13) % 43) / 100,
}));

/** Decorative and pointer-transparent winter snowfall, kept light and motion-reduction aware. */
export function Snowfall() {
  return (
    <div className="snowfall-layer" aria-hidden="true">
      {FLAKES.map((flake, index) => (
        <i key={index} style={{
          '--snow-left': flake.left,
          '--snow-top': flake.top,
          '--snow-delay': flake.delay,
          '--snow-duration': flake.duration,
          '--snow-size': flake.size,
          '--snow-drift': flake.drift,
          '--snow-blur': flake.blur,
          '--snow-opacity': flake.opacity,
        } as CSSProperties} />
      ))}
    </div>
  );
}
