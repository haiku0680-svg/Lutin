/** Catalogue des thèmes. Les couleurs elles-mêmes vivent dans `styles/tokens.css`. */

export interface ThemeInfo {
  id: string;
  name: string;
  tagline: string;
  scheme: 'dark' | 'light';
  /** Aperçu : fond, surface, accent, couleur du chapeau du lutin. */
  swatch: readonly [string, string, string, string];
}

export const THEMES = [
  { id: 'phosphore', name: 'Phosphore', tagline: 'Encre noire, citron vert', scheme: 'dark', swatch: ['#0b0b0f', '#17171f', '#c5f53d', '#a593ff'] },
  { id: 'papier', name: 'Papier', tagline: 'Crème et vermillon, façon riso', scheme: 'light', swatch: ['#e8e2d5', '#faf7f0', '#e0401f', '#2648cf'] },
  { id: 'braise', name: 'Braise', tagline: 'Charbon chaud, orange vif', scheme: 'dark', swatch: ['#100c0a', '#1f1713', '#ff7a3c', '#ffcc55'] },
  { id: 'abysse', name: 'Abysse', tagline: 'Bleu nuit, cyan électrique', scheme: 'dark', swatch: ['#070c14', '#111a28', '#3fd9ff', '#ff6b81'] },
  { id: 'guimauve', name: 'Guimauve', tagline: 'Pastel rose et menthe', scheme: 'light', swatch: ['#efe4f0', '#fffafd', '#d12f89', '#2fa894'] },
  { id: 'cathode', name: 'Cathode', tagline: 'Monochrome vert, vieux tube', scheme: 'dark', swatch: ['#030603', '#091209', '#8dffa0', '#d6ff8c'] },
] as const satisfies readonly ThemeInfo[];

export type ThemeID = (typeof THEMES)[number]['id'];

export const DEFAULT_THEME: ThemeID = 'phosphore';

export function isThemeID(value: unknown): value is ThemeID {
  return typeof value === 'string' && THEMES.some((theme) => theme.id === value);
}

export function themeInfo(id: ThemeID): ThemeInfo {
  return THEMES.find((theme) => theme.id === id) ?? THEMES[0];
}

/** Applique un thème au document. Tout le style en découle via `[data-theme]`. */
export function applyTheme(id: ThemeID): void {
  const root = document.documentElement;
  root.dataset.theme = id;
  // Évite un liseré de l'ancienne couleur pendant le redimensionnement de la fenêtre.
  root.style.background = themeInfo(id).swatch[0];
}

/**
 * Lit la valeur calculée d'un jeton CSS (ex. `--accent`). Pour les rares bibliothèques
 * qui veulent des couleurs en JavaScript (xterm, canvas) ; partout ailleurs, `var(--…)`.
 */
export function cssToken(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}
