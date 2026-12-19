/**
 * Coloration syntaxique (highlight.js) pour l'aperçu de fichiers, les diffs et les blocs
 * de code. Les classes `hljs-*` produites sont reliées aux jetons du thème dans `base.css`.
 */
import hljs from 'highlight.js/lib/common';
import dockerfile from 'highlight.js/lib/languages/dockerfile';
import powershell from 'highlight.js/lib/languages/powershell';
import { basename, extname } from '@/lib/path';

// Absents du jeu « common » mais fréquents dans un dépôt, surtout sous Windows.
hljs.registerLanguage('powershell', powershell);
hljs.registerLanguage('dockerfile', dockerfile);

/** Extensions dont le nom n'est pas déjà un alias connu de highlight.js. */
const BY_EXTENSION: Record<string, string> = {
  mjs: 'javascript',
  cjs: 'javascript',
  mts: 'typescript',
  cts: 'typescript',
  jsonc: 'json',
  json5: 'json',
  mdx: 'markdown',
  htm: 'xml',
  html: 'xml',
  svg: 'xml',
  vue: 'xml',
  svelte: 'xml',
  toml: 'ini',
  conf: 'ini',
  cfg: 'ini',
  env: 'ini',
  yml: 'yaml',
  ps1: 'powershell',
  psm1: 'powershell',
  psd1: 'powershell',
  bat: 'bash',
  cmd: 'bash',
  zsh: 'bash',
  fish: 'bash',
  h: 'c',
  hpp: 'cpp',
  cc: 'cpp',
  cxx: 'cpp',
  kts: 'kotlin',
  pyi: 'python',
  lock: 'yaml',
};

const BY_FILENAME: Record<string, string> = {
  dockerfile: 'dockerfile',
  makefile: 'makefile',
  '.gitignore': 'bash',
  '.env': 'ini',
  '.editorconfig': 'ini',
};

/** Au-delà, la coloration coûte plus qu'elle n'apporte : le texte reste brut. */
const MAX_HIGHLIGHT_LENGTH = 400_000;

/** Langage highlight.js d'un fichier d'après son nom, ou `undefined` s'il est inconnu. */
export function languageForPath(path: string): string | undefined {
  const name = basename(path).toLowerCase();
  const extension = extname(path);
  const candidate = BY_FILENAME[name] ?? BY_EXTENSION[extension] ?? extension;
  return candidate && hljs.getLanguage(candidate) ? candidate : undefined;
}

export function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/**
 * Rend `code` en HTML coloré. Le résultat ne contient que du texte échappé et des
 * `<span class="hljs-…">` : il peut être injecté tel quel (`dangerouslySetInnerHTML`).
 */
export function highlightCode(code: string, language: string | undefined): string {
  if (!language || code.length > MAX_HIGHLIGHT_LENGTH || !hljs.getLanguage(language)) return escapeHtml(code);
  try {
    return hljs.highlight(code, { language, ignoreIllegals: true }).value;
  } catch (error) {
    console.warn(`[coloration] échec pour « ${language} » :`, error);
    return escapeHtml(code);
  }
}

/**
 * Découpe un HTML coloré en lignes autonomes : un `<span>` ouvert sur plusieurs lignes
 * (commentaire, chaîne multiligne) est refermé en fin de ligne et rouvert à la suivante,
 * pour que chaque ligne puisse être affichée dans sa propre cellule.
 */
export function splitHighlightedLines(html: string): string[] {
  const lines: string[] = [];
  const open: string[] = [];
  let current = '';
  let last = 0;
  for (const match of html.matchAll(/(<span[^>]*>)|(<\/span>)|(\n)/g)) {
    current += html.slice(last, match.index);
    last = match.index + match[0].length;
    if (match[1] !== undefined) {
      open.push(match[1]);
      current += match[1];
    } else if (match[2] !== undefined) {
      open.pop();
      current += match[2];
    } else {
      lines.push(current + '</span>'.repeat(open.length));
      current = open.join('');
    }
  }
  lines.push(current + html.slice(last) + '</span>'.repeat(open.length));
  return lines;
}

/** Colore `code` et renvoie une chaîne HTML par ligne. */
export function highlightLines(code: string, language: string | undefined): string[] {
  return splitHighlightedLines(highlightCode(code, language));
}
