import '@/features/voice/voice.css';

/**
 * Sensibilité de chaque barre : la deuxième réagit la première, les autres suivent. Avec un
 * seul niveau mesuré, ce décalage suffit à donner l'allure d'un vumètre.
 */
const BAR_GAINS = [0.6, 1, 0.8, 0.45] as const;

/** Hauteur maximale d'une barre, en pixels de lutin (4 px chacun). */
export const METER_STEPS = 4;

/** Hauteur de chaque barre, en nombre de pixels (1 à `METER_STEPS`), pour un niveau de 0 à 1. */
export function meterSteps(level: number): number[] {
  const safe = Number.isFinite(level) ? Math.min(1, Math.max(0, level)) : 0;
  return BAR_GAINS.map((gain) => Math.min(METER_STEPS, Math.max(1, Math.ceil(safe * gain * METER_STEPS))));
}

/** Vumètre du micro : quatre barres qui montent par paliers de 4 px, sans animation. */
export function LevelMeter({ level }: { level: number }) {
  return (
    <span className="level-meter" aria-hidden="true">
      {meterSteps(level).map((steps, index) => (
        <i key={index} style={{ height: `calc(var(--px) * ${steps})` }} />
      ))}
    </span>
  );
}
