/** Tests de la traduction des jetons de design en thème et en police pour xterm. */
import { describe, expect, it } from 'vitest';
import { terminalFont, terminalTheme, type TokenReader } from '@/features/terminal/terminal-theme';

/** Un extrait du thème « phosphore », tel que `getComputedStyle` le rend (espaces compris). */
const PHOSPHORE: Record<string, string> = {
  '--bg-inset': '#08080b',
  '--fg': ' #edece6',
  '--accent': '#c5f53d',
  '--accent-fg': '#10140a',
  '--selection': 'rgba(197, 245, 61, 0.26)',
  '--line-strong': '#363646',
  '--fg-faint': '#585764',
  '--fg-mute': '#82818f',
  '--term-black': '#17171f',
  '--term-red': '#ff6a5a',
  '--term-green': '#5fe08a',
  '--term-yellow': '#ffc24a',
  '--term-blue': '#7aa2ff',
  '--term-magenta': '#a593ff',
  '--term-cyan': '#62d4ff',
  '--term-white': '#d6d5cf',
  '--term-bright-black': '#585764',
  '--term-bright-red': '#ff9a8e',
  '--term-bright-green': '#8ff0ac',
  '--term-bright-yellow': '#ffd98a',
  '--term-bright-blue': '#a9c1ff',
  '--term-bright-magenta': '#c6baff',
  '--term-bright-cyan': '#9be5ff',
  '--term-bright-white': '#ffffff',
  '--font-mono': " 'JetBrains Mono Variable', 'Cascadia Code', Consolas, monospace",
  '--text-sm': '12.5px',
};

const reader =
  (tokens: Record<string, string>): TokenReader =>
  (name) =>
    tokens[name] ?? '';

describe('terminalTheme', () => {
  const theme = terminalTheme(reader(PHOSPHORE));

  it('prend le fond en creux et la couleur de texte de l’app', () => {
    expect(theme.background).toBe('#08080b');
    expect(theme.foreground).toBe('#edece6');
  });

  it('met le curseur à la couleur d’accent, et le caractère qu’il recouvre à celle du texte sur accent', () => {
    expect(theme.cursor).toBe('#c5f53d');
    expect(theme.cursorAccent).toBe('#10140a');
  });

  it('reprend la sélection du thème, transparence comprise', () => {
    expect(theme.selectionBackground).toBe('rgba(197, 245, 61, 0.26)');
  });

  it('associe les seize couleurs ANSI à leurs jetons', () => {
    expect([theme.black, theme.red, theme.green, theme.yellow, theme.blue, theme.magenta, theme.cyan, theme.white]).toEqual(
      ['#17171f', '#ff6a5a', '#5fe08a', '#ffc24a', '#7aa2ff', '#a593ff', '#62d4ff', '#d6d5cf'],
    );
    expect([
      theme.brightBlack,
      theme.brightRed,
      theme.brightGreen,
      theme.brightYellow,
      theme.brightBlue,
      theme.brightMagenta,
      theme.brightCyan,
      theme.brightWhite,
    ]).toEqual(['#585764', '#ff9a8e', '#8ff0ac', '#ffd98a', '#a9c1ff', '#c6baff', '#9be5ff', '#ffffff']);
  });

  it('donne à la barre de défilement les teintes de celles de l’app', () => {
    expect(theme.scrollbarSliderBackground).toBe('#363646');
    expect(theme.scrollbarSliderHoverBackground).toBe('#585764');
    expect(theme.scrollbarSliderActiveBackground).toBe('#82818f');
  });

  it('omet une couleur dont le jeton est absent, pour laisser celle d’xterm', () => {
    const partial = terminalTheme(reader({ '--fg': '#111111', '--term-red': '   ' }));

    expect(partial).toEqual({ foreground: '#111111' });
  });

  it('suit le thème lu : un autre jeu de jetons donne un autre thème', () => {
    const papier = terminalTheme(reader({ ...PHOSPHORE, '--bg-inset': '#ebe5d9', '--accent': '#e0401f' }));

    expect(papier.background).toBe('#ebe5d9');
    expect(papier.cursor).toBe('#e0401f');
    expect(papier.red).toBe(theme.red);
  });
});

describe('terminalFont', () => {
  it('lit la police à chasse fixe et la taille du texte dense', () => {
    expect(terminalFont(reader(PHOSPHORE))).toEqual({
      family: "'JetBrains Mono Variable', 'Cascadia Code', Consolas, monospace",
      size: 12.5,
    });
  });

  it('retombe sur une police à chasse fixe générique quand les jetons manquent', () => {
    expect(terminalFont(reader({}))).toEqual({ family: 'monospace', size: 13 });
  });

  it.each<[string]>([['gros'], ['0px'], ['-4px'], ['400px'], ['']])(
    'écarte une taille inutilisable : « %s »',
    (value) => {
      expect(terminalFont(reader({ '--text-sm': value })).size).toBe(13);
    },
  );
});
