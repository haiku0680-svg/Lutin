/**
 * Lecture de la saisie de la palette : un premier caractère réservé restreint la recherche
 * à une seule source (« > » actions, « # » conversations, « @ » fichiers, « : » thèmes).
 */

export type PaletteMode = 'all' | 'actions' | 'sessions' | 'files' | 'themes';
export type FocusedMode = Exclude<PaletteMode, 'all'>;

export const FOCUSED_MODES: readonly FocusedMode[] = ['actions', 'sessions', 'files', 'themes'];

export const MODE_PREFIXES: Readonly<Record<FocusedMode, string>> = {
  actions: '>',
  sessions: '#',
  files: '@',
  themes: ':',
};

export interface ParsedQuery {
  mode: PaletteMode;
  /** Texte cherché, sans le préfixe ni les espaces autour. */
  text: string;
}

export function parseQuery(input: string): ParsedQuery {
  const trimmed = input.trim();
  for (const mode of FOCUSED_MODES) {
    if (trimmed.startsWith(MODE_PREFIXES[mode])) return { mode, text: trimmed.slice(1).trim() };
  }
  return { mode: 'all', text: trimmed };
}

/** Saisie équivalente dans un autre mode : le préfixe change, le texte cherché reste. */
export function withMode(input: string, mode: PaletteMode): string {
  const { text } = parseQuery(input);
  return mode === 'all' ? text : `${MODE_PREFIXES[mode]}${text}`;
}

/**
 * Mot à confier à la recherche de conversations du serveur. Celui-ci cherche le texte tel
 * quel dans les titres, d'un seul tenant : on lui donne le mot le plus long de la saisie
 * (le plus discriminant), et la recherche floue locale vérifie ensuite les autres.
 * `null` quand la saisie est trop courte pour valoir un aller-retour.
 */
export function serverSearchWord(text: string, minLength = 2): string | null {
  let longest = '';
  for (const word of text.split(/\s+/)) {
    if (word.length > longest.length) longest = word;
  }
  return longest.length >= minLength ? longest : null;
}
