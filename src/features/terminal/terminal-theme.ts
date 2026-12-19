/**
 * Apparence du terminal tirée des jetons de design. xterm veut ses couleurs en JavaScript :
 * on les lit dans le thème courant au lieu de les recopier, sinon les six thèmes de l'app
 * et le terminal finiraient par diverger.
 */
import type { ITheme } from '@xterm/xterm';

/** Lit la valeur calculée d'un jeton CSS (`cssToken` dans l'app, une table dans les tests). */
export type TokenReader = (name: string) => string;

const COLOR_TOKENS = {
  background: '--bg-inset',
  foreground: '--fg',
  cursor: '--accent',
  // Le caractère sous le curseur bloc : la couleur prévue pour du texte posé sur l'accent.
  cursorAccent: '--accent-fg',
  selectionBackground: '--selection',
  // La barre de défilement reprend les teintes de celles du reste de l'app (voir base.css).
  scrollbarSliderBackground: '--line-strong',
  scrollbarSliderHoverBackground: '--fg-faint',
  scrollbarSliderActiveBackground: '--fg-mute',
  black: '--term-black',
  red: '--term-red',
  green: '--term-green',
  yellow: '--term-yellow',
  blue: '--term-blue',
  magenta: '--term-magenta',
  cyan: '--term-cyan',
  white: '--term-white',
  brightBlack: '--term-bright-black',
  brightRed: '--term-bright-red',
  brightGreen: '--term-bright-green',
  brightYellow: '--term-bright-yellow',
  brightBlue: '--term-bright-blue',
  brightMagenta: '--term-bright-magenta',
  brightCyan: '--term-bright-cyan',
  brightWhite: '--term-bright-white',
} as const satisfies Partial<Record<keyof ITheme, string>>;

type ColorName = keyof typeof COLOR_TOKENS;

/** Thème xterm du thème courant de l'app. Un jeton absent laisse la couleur par défaut d'xterm. */
export function terminalTheme(read: TokenReader): ITheme {
  const theme: Partial<Record<ColorName, string>> = {};
  for (const name of Object.keys(COLOR_TOKENS) as ColorName[]) {
    const value = read(COLOR_TOKENS[name]).trim();
    if (value.length > 0) theme[name] = value;
  }
  return theme;
}

const FALLBACK_FONT_FAMILY = 'monospace';
const FALLBACK_FONT_SIZE = 13;

export interface TerminalFont {
  family: string;
  /** En pixels CSS. */
  size: number;
}

/** Police du terminal : la police à chasse fixe de l'app, à la taille de son texte dense. */
export function terminalFont(read: TokenReader): TerminalFont {
  const family = read('--font-mono').trim();
  const size = Number.parseFloat(read('--text-sm'));
  return {
    family: family.length > 0 ? family : FALLBACK_FONT_FAMILY,
    size: Number.isFinite(size) && size >= 6 && size <= 40 ? size : FALLBACK_FONT_SIZE,
  };
}
