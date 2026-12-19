/**
 * Le lutin, pixel par pixel. Logique pure : pour une humeur et un instant donnés, quels
 * pixels allumer et de quelle encre. Le composant `LutinSprite` se contente de dessiner.
 *
 * Le lutin fait 11×12 pixels, posé dans un canevas de 15×15 qui laisse de la place autour
 * pour ses accessoires (bulle de pensée, étincelles, point d'interrogation…).
 */
import type { Mood } from '@/state/session-reducer';

export type Ink = 'hat' | 'shine' | 'body' | 'eye' | 'mark';

export interface Pixel {
  x: number;
  y: number;
  ink: Ink;
}

/** Côté du canevas, en pixels du lutin. */
export const CANVAS = 15;
/** Images par seconde de l'animation : volontairement saccadé, comme un sprite de jeu. */
export const SPRITE_FPS = 8;

const ORIGIN_X = 2;
const ORIGIN_Y = 3;

type Point = readonly [x: number, y: number];

// H : chapeau, S : reflet du chapeau, B : corps.
const SILHOUETTE = [
  '......HH...',
  '.....HH....',
  '....HHH....',
  '...HSHHH...',
  '..HHHHHHH..',
  '.HHHHHHHHH.',
  '..BBBBBBB..',
  '.BBBBBBBBB.',
  '.BBBBBBBBB.',
  '.BBBBBBBBB.',
  '..BBBBBBB..',
] as const;

const FEET_Y = 11;
const LEFT_FOOT: readonly Point[] = [[2, FEET_Y], [3, FEET_Y]];
const RIGHT_FOOT: readonly Point[] = [[7, FEET_Y], [8, FEET_Y]];

type EyeStyle = 'open' | 'blink' | 'closed' | 'left' | 'right' | 'down' | 'up' | 'happy' | 'squint';

/** Pixels des yeux, en coordonnées du lutin. */
const EYES: Record<EyeStyle, readonly Point[]> = {
  open: [[3, 7], [3, 8], [7, 7], [7, 8]],
  blink: [[3, 8], [7, 8]],
  closed: [[2, 8], [3, 8], [7, 8], [8, 8]],
  left: [[2, 7], [2, 8], [6, 7], [6, 8]],
  right: [[4, 7], [4, 8], [8, 7], [8, 8]],
  down: [[3, 8], [3, 9], [7, 8], [7, 9]],
  up: [[3, 6], [3, 7], [7, 6], [7, 7]],
  // « ^ ^ » : deux petits arcs.
  happy: [[3, 7], [2, 8], [4, 8], [7, 7], [6, 8], [8, 8]],
  // « > < » : les yeux plissés de quelqu'un qui vient de se cogner.
  squint: [[2, 7], [3, 8], [2, 9], [8, 7], [7, 8], [8, 9]],
};

/* Accessoires, en coordonnées du canevas. */
const THOUGHT_DOTS: readonly (readonly Point[])[] = [
  [[12, 6]],
  [[13, 4]],
  [[13, 1], [14, 1], [13, 2], [14, 2]],
];
const SPARKS: readonly (readonly Point[])[] = [
  [[1, 5], [13, 9], [12, 2]],
  [[0, 8], [14, 6], [2, 13]],
  [[1, 11], [13, 12], [3, 2]],
];
const QUESTION_MARK: readonly Point[] = [[11, 0], [12, 0], [13, 1], [12, 2], [12, 4]];
const EXCLAMATION_MARK: readonly Point[] = [[12, 0], [12, 1], [12, 2], [12, 4]];
const STAR_LEFT: readonly Point[] = [[1, 4], [0, 5], [1, 5], [2, 5], [1, 6]];
const STAR_RIGHT: readonly Point[] = [[13, 2], [12, 3], [13, 3], [14, 3], [13, 4]];
const TYPED: readonly Point[] = [[12, 14], [13, 14], [14, 14]];

function letterZ(x: number, y: number): Point[] {
  return [[x, y], [x + 1, y], [x + 2, y], [x + 1, y + 1], [x, y + 2], [x + 1, y + 2], [x + 2, y + 2]];
}

interface Pose {
  dx?: number;
  dy?: number;
  eyes: EyeStyle;
  feet?: 'both' | 'left' | 'right';
  marks?: readonly Point[];
}

interface MoodSpec {
  /** Durée de la boucle, en images. */
  period: number;
  /** Numéro de pose pour une image de la boucle. Deux images de même numéro sont identiques. */
  key: (frame: number) => number;
  pose: (key: number) => Pose;
  /** Pose affichée quand les animations sont désactivées. */
  rest: number;
}

const at = <T>(list: readonly T[], index: number, fallback: T): T => list[index] ?? fallback;

const SPECS: Record<Mood, MoodSpec> = {
  // Immobile, un clignement toutes les cinq secondes.
  idle: {
    period: 40,
    key: (frame) => (frame === 37 || frame === 38 ? 1 : 0),
    pose: (key) => ({ eyes: key === 1 ? 'blink' : 'open' }),
    rest: 0,
  },
  // Regarde sa bulle de pensée se former, puis jette un œil de l'autre côté.
  thinking: {
    period: 16,
    key: (frame) => frame >> 1,
    pose: (key) => ({
      eyes: key < 5 ? 'right' : 'left',
      marks: THOUGHT_DOTS.slice(0, at([0, 1, 2, 3, 3, 3, 3, 0], key, 0)).flat(),
    }),
    rest: 3,
  },
  // Yeux baissés, tape du pied, et les caractères s'alignent au sol.
  writing: {
    period: 8,
    key: (frame) => frame >> 1,
    pose: (key) => ({ eyes: 'down', feet: key % 2 === 1 ? 'left' : 'both', marks: TYPED.slice(0, key) }),
    rest: 3,
  },
  // Un petit saut par seconde, des étincelles autour.
  working: {
    period: 8,
    key: (frame) => frame,
    pose: (key) => ({
      eyes: 'open',
      dy: at([0, -1, -2, -1, 0, 0, 0, 0], key, 0),
      marks: at(SPARKS, key >> 1, []),
    }),
    rest: 0,
  },
  // Lève les yeux vers un point d'interrogation qui clignote.
  waiting: {
    period: 16,
    key: (frame) => frame >> 1,
    pose: (key) => ({ eyes: 'up', marks: key === 7 ? [] : QUESTION_MARK }),
    rest: 0,
  },
  // Sursaute, puis reste les yeux plissés.
  error: {
    period: 16,
    key: (frame) => frame,
    pose: (key) => ({
      eyes: 'squint',
      dx: at([-1, 1, -1, 1], key, 0),
      marks: key < 12 ? EXCLAMATION_MARK : [],
    }),
    rest: 4,
  },
  // Deux sauts de joie, des étoiles qui scintillent.
  done: {
    period: 16,
    key: (frame) => frame,
    pose: (key) => ({
      eyes: 'happy',
      dy: at([0, -1, -2, -3, -2, -1, 0, 0, 0, -1, -2, -1, 0, 0, 0, 0], key, 0),
      marks: key % 4 < 2 ? [...STAR_LEFT, [13, 3]] : [[1, 5], ...STAR_RIGHT],
    }),
    rest: 6,
  },
  // Yeux fermés, un « z » qui monte.
  sleeping: {
    period: 32,
    key: (frame) => frame >> 2,
    pose: (key) => {
      const step = key % 4;
      const marks = step === 1 ? letterZ(11, 4) : step === 2 ? letterZ(12, 2) : step === 3 ? letterZ(12, 0) : [];
      return { eyes: 'closed', marks };
    },
    rest: 1,
  },
};

/** Numéro de la pose à afficher à l'instant `tick` (compteur d'images depuis le lancement). */
export function frameKey(mood: Mood, tick: number): number {
  const spec = SPECS[mood];
  return spec.key(((tick % spec.period) + spec.period) % spec.period);
}

/** Pose fixe représentative d'une humeur, pour « réduire les animations ». */
export function restKey(mood: Mood): number {
  return SPECS[mood].rest;
}

function compose(pose: Pose): Pixel[] {
  const pixels: Pixel[] = [];
  const dx = ORIGIN_X + (pose.dx ?? 0);
  const dy = ORIGIN_Y + (pose.dy ?? 0);
  const eyes = new Set(EYES[pose.eyes].map(([x, y]) => `${x},${y}`));

  SILHOUETTE.forEach((row, y) => {
    for (let x = 0; x < row.length; x += 1) {
      const cell = row[x];
      if (cell === '.' || cell === undefined) continue;
      const ink: Ink = eyes.has(`${x},${y}`) ? 'eye' : cell === 'H' ? 'hat' : cell === 'S' ? 'shine' : 'body';
      pixels.push({ x: x + dx, y: y + dy, ink });
    }
  });

  const feet = pose.feet ?? 'both';
  if (feet !== 'right') for (const [x, y] of LEFT_FOOT) pixels.push({ x: x + dx, y: y + dy, ink: 'body' });
  if (feet !== 'left') for (const [x, y] of RIGHT_FOOT) pixels.push({ x: x + dx, y: y + dy, ink: 'body' });

  for (const [x, y] of pose.marks ?? []) pixels.push({ x, y, ink: 'mark' });

  return pixels.filter((pixel) => pixel.x >= 0 && pixel.x < CANVAS && pixel.y >= 0 && pixel.y < CANVAS);
}

/** Pixels d'une pose, dans le repère du canevas. */
export function spritePixels(mood: Mood, key: number): Pixel[] {
  return compose(SPECS[mood].pose(key));
}

export type InkPaths = Record<Ink, string>;

/**
 * Convertit des pixels en un tracé SVG par encre. Les pixels voisins d'une même ligne sont
 * fusionnés en un seul rectangle : cinq tracés courts au lieu d'une centaine de `<rect>`.
 */
export function pixelsToPaths(pixels: readonly Pixel[]): InkPaths {
  const paths: InkPaths = { hat: '', shine: '', body: '', eye: '', mark: '' };
  const sorted = [...pixels].sort((a, b) => a.ink.localeCompare(b.ink) || a.y - b.y || a.x - b.x);
  let index = 0;
  while (index < sorted.length) {
    const start = sorted[index];
    if (!start) break;
    let length = 1;
    for (;;) {
      const next = sorted[index + length];
      if (!next || next.ink !== start.ink || next.y !== start.y || next.x !== start.x + length) break;
      length += 1;
    }
    paths[start.ink] += `M${start.x} ${start.y}h${length}v1h-${length}z`;
    index += length;
  }
  return paths;
}

const cache = new Map<string, InkPaths>();

/** Tracés SVG d'une pose (mis en cache : il n'y a que quelques dizaines de poses). */
export function spritePaths(mood: Mood, key: number): InkPaths {
  const id = `${mood}:${key}`;
  let paths = cache.get(id);
  if (!paths) {
    paths = pixelsToPaths(spritePixels(mood, key));
    cache.set(id, paths);
  }
  return paths;
}

/** Nom de chaque humeur, pour les lecteurs d'écran et le terrain de jeu des réglages. */
export const MOOD_LABELS: Record<Mood, string> = {
  idle: 'au repos',
  thinking: 'réfléchit',
  writing: 'écrit',
  working: 'travaille',
  waiting: 'attend',
  error: 'en erreur',
  done: 'a terminé',
  sleeping: 'dort',
};

export const MOODS = Object.keys(MOOD_LABELS) as Mood[];
