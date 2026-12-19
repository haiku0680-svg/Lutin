/**
 * Lecture des résultats d'outils. OpenCode les rend sous forme de texte destiné au modèle
 * (« Read file …, lines 1-40 », « Found 3 matches »…) ; ces fonctions en retrouvent la
 * structure pour l'afficher proprement. Formats relevés sur OpenCode 2.4.2 : tout ce qui ne
 * s'y conforme pas est rendu tel quel par l'appelant, jamais deviné.
 */
import { isRecord, listField, numberField, textField } from '@/features/chat/tool-fields';

/* ── Contenu brut ─────────────────────────────────────────────────────────────────────── */

/** Textes d'un résultat, un par bloc. Un contenu absent ou mal formé donne une liste vide. */
export function contentTexts(content: unknown): string[] {
  if (!Array.isArray(content)) return [];
  const texts: string[] = [];
  for (const block of content) {
    if (isRecord(block) && block.type === 'text' && typeof block.text === 'string') texts.push(block.text);
  }
  return texts;
}

export function contentText(content: unknown): string {
  return contentTexts(content).join('\n');
}

export interface ContentFile {
  name: string | null;
  mime: string;
  /** Bounded inline images or local image paths may be rendered in the transcript. */
  src: string | null;
}

const INLINE_IMAGE = /^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/i;
const MAX_INLINE_IMAGE = 8 * 1024 * 1024;

/**
 * Fichiers joints à un résultat. Only small raster data URLs and short local paths are kept.
 */
export function contentFiles(content: unknown): ContentFile[] {
  if (!Array.isArray(content)) return [];
  const files: ContentFile[] = [];
  for (const block of content) {
    if (!isRecord(block) || block.type !== 'file') continue;
    const uri = textField(block, 'uri');
    const mime = textField(block, 'mime') ?? 'fichier';
    const raster = /^image\/(?:png|jpeg|webp|gif)$/i.test(mime);
    const inline = uri && uri.length <= MAX_INLINE_IMAGE && INLINE_IMAGE.test(uri);
    const localPath = uri && uri.length <= 2048 && !/^https?:|^data:/i.test(uri) && raster;
    files.push({ name: textField(block, 'name') ?? null, mime, src: inline && raster ? uri : localPath ? uri : null });
  }
  return files;
}

// Construits à partir de codes plutôt qu'écrits en clair : le source ne doit contenir
// aucun caractère de contrôle, même échappé dans une expression régulière.
const ESC = String.fromCharCode(27);
const BEL = String.fromCharCode(7);
const ANSI_SEQUENCE = new RegExp(
  `${ESC}(?:\\[[0-?]*[ -/]*[@-~]|\\][^${BEL}${ESC}]*(?:${BEL}|${ESC}\\\\)?|[@-Z\\\\^_])`,
  'g',
);

/**
 * Nettoie une sortie de terminal pour l'afficher comme du texte : retire les séquences
 * ANSI (couleurs, déplacements de curseur) et applique les retours chariot, qui servent
 * aux barres de progression à réécrire leur ligne.
 */
export function cleanTerminalText(text: string): string {
  return text
    .replace(ANSI_SEQUENCE, '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => {
      const rewrite = line.lastIndexOf('\r');
      return rewrite === -1 ? line : line.slice(rewrite + 1);
    })
    .join('\n');
}

/* ── Commande ─────────────────────────────────────────────────────────────────────────── */

export interface ShellResult {
  output: string;
  /** Code de sortie, ou `null` s'il n'est pas connu (commande en cours, arrière-plan). */
  exit: number | null;
}

const EXIT_LINE = /^Exit code: (-?\d+)\s*$/;

export function parseShellResult(content: unknown, metadata: unknown): ShellResult {
  let exit = numberField(metadata, 'exit') ?? null;
  const output: string[] = [];
  for (const text of contentTexts(content)) {
    const match = EXIT_LINE.exec(text);
    if (match) exit ??= Number(match[1]);
    else output.push(text);
  }
  // Les lignes vides ou faites d'espaces en fin de sortie (PowerShell en ajoute) ne disent rien.
  return { output: cleanTerminalText(output.join('\n')).replace(/\s+$/, ''), exit };
}

/* ── Lecture de fichier ───────────────────────────────────────────────────────────────── */

export interface ReadOutput {
  kind: 'file' | 'directory';
  path: string;
  /** Lignes du fichier avec leur numéro (vide pour un dossier). */
  lines: { number: number; text: string }[];
  /** Entrées du dossier (vide pour un fichier). */
  entries: string[];
  /** L'outil s'est arrêté avant la fin : il reste du contenu non lu. */
  truncated: boolean;
}

const READ_HEADER = /^Read (file|directory) (.+?), (?:(?:lines|entries) \d+-\d+|0 (?:lines|entries))(?: \(.*\))?$/;
const READ_LINE = /^(\d+): ?(.*)$/;
const READ_TRUNCATED = /^\[Output truncated\..*\]$/;

/** Structure d'un résultat de `read`, ou `null` si le texte n'a pas la forme attendue. */
export function parseReadOutput(text: string): ReadOutput | null {
  const rows = text.replace(/\r\n/g, '\n').split('\n');
  const header = READ_HEADER.exec(rows[0] ?? '');
  if (!header) return null;
  const kind = header[1] === 'directory' ? 'directory' : 'file';
  const body = rows.slice(1);
  while (body.length > 0 && body[body.length - 1] === '') body.pop();
  let truncated = false;
  if (READ_TRUNCATED.test(body[body.length - 1] ?? '')) {
    truncated = true;
    body.pop();
    while (body.length > 0 && body[body.length - 1] === '') body.pop();
  }
  const output: ReadOutput = { kind, path: header[2] ?? '', lines: [], entries: [], truncated };
  if (kind === 'directory') {
    output.entries = body.filter((row) => row.trim() !== '');
    return output;
  }
  for (const row of body) {
    const match = READ_LINE.exec(row);
    // Une ligne sans numéro contredit le format : mieux vaut tout rendre tel quel.
    if (!match) return null;
    output.lines.push({ number: Number(match[1]), text: match[2] ?? '' });
  }
  return output;
}

/* ── Recherches ───────────────────────────────────────────────────────────────────────── */

const NOTICE_LINE = /^\(.*\)$/;

export interface GlobOutput {
  paths: string[];
  /** La liste a été coupée par l'outil. */
  truncated: boolean;
}

export function parseGlobOutput(text: string): GlobOutput {
  const output: GlobOutput = { paths: [], truncated: false };
  for (const row of text.split(/\r?\n/)) {
    const line = row.trim();
    if (line === '' || line === 'No files found') continue;
    if (NOTICE_LINE.test(line)) output.truncated = true;
    else output.paths.push(line);
  }
  return output;
}

export interface GrepFile {
  path: string;
  matches: { line: number; text: string }[];
}

export interface GrepOutput {
  files: GrepFile[];
  /** Nombre de correspondances annoncé par l'outil, s'il le donne. */
  total: number | null;
  truncated: boolean;
}

const GREP_TOTAL = /^Found (\d+) match(?:es)?/;
const GREP_MATCH = /^\s+Line (\d+): ?(.*)$/;

export function parseGrepOutput(text: string): GrepOutput {
  const output: GrepOutput = { files: [], total: null, truncated: false };
  let current: GrepFile | null = null;
  for (const row of text.split(/\r?\n/)) {
    if (row.trim() === '' || row.trim() === 'No matches found') continue;
    const total = GREP_TOTAL.exec(row);
    if (total && current === null) {
      output.total = Number(total[1]);
      continue;
    }
    const match = GREP_MATCH.exec(row);
    if (match && current) {
      current.matches.push({ line: Number(match[1]), text: match[2] ?? '' });
      continue;
    }
    if (NOTICE_LINE.test(row.trim())) {
      output.truncated = true;
      continue;
    }
    // Hors des lignes « Line N: », une ligne non indentée terminée par « : » ouvre un fichier.
    if (/^\S.*:$/.test(row)) {
      current = { path: row.slice(0, -1), matches: [] };
      output.files.push(current);
    }
  }
  return output;
}

export interface WebResult {
  title: string;
  url: string;
  /** Date de publication (ISO), si le moteur la donne. */
  published: string | null;
  snippet: string;
}

const WEB_HEADING = /^## \[(.+)\]\((\S+)\)\s*$/;
const WEB_PUBLISHED = /^Published: (.+)$/;

export function parseWebResults(text: string): WebResult[] {
  const results: WebResult[] = [];
  let current: WebResult | null = null;
  const snippet: string[] = [];
  const flush = (): void => {
    if (current) current.snippet = snippet.join('\n').trim();
    snippet.length = 0;
  };
  for (const row of text.split(/\r?\n/)) {
    const heading = WEB_HEADING.exec(row);
    if (heading) {
      flush();
      current = { title: heading[1] ?? '', url: heading[2] ?? '', published: null, snippet: '' };
      results.push(current);
      continue;
    }
    if (!current) continue;
    const published = snippet.length === 0 && current.published === null ? WEB_PUBLISHED.exec(row) : null;
    if (published) current.published = (published[1] ?? '').trim();
    else snippet.push(row);
  }
  flush();
  return results;
}

/* ── Tâches, sous-agents, questions ───────────────────────────────────────────────────── */

export type TodoStatus = 'pending' | 'in_progress' | 'completed' | 'cancelled';

export interface TodoItem {
  content: string;
  status: TodoStatus;
}

const TODO_STATUSES: readonly TodoStatus[] = ['pending', 'in_progress', 'completed', 'cancelled'];

/** Liste de tâches d'un appel `todowrite` (dans ses arguments comme dans ses métadonnées). */
export function parseTodos(source: unknown): TodoItem[] {
  const todos: TodoItem[] = [];
  for (const entry of listField(source, 'todos')) {
    const content = textField(entry, 'content');
    if (content === undefined) continue;
    const status = TODO_STATUSES.find((candidate) => candidate === textField(entry, 'status')) ?? 'pending';
    todos.push({ content, status });
  }
  return todos;
}

/** Sous-conversation ouverte par un appel `subagent`, quand son identifiant est connu. */
export function subagentSessionID(input: unknown, metadata: unknown, output: string): string | undefined {
  return textField(metadata, 'sessionID') ?? textField(input, 'sessionID') ?? /\(sessionID: ([\w-]+)\)/.exec(output)?.[1];
}

export interface AskedQuestion {
  header: string | null;
  question: string;
  options: { label: string; description: string | null }[];
  multiple: boolean;
  /** Réponses données par l'utilisateur ; vide tant qu'il n'a pas répondu. */
  answers: string[];
}

export function parseQuestions(input: unknown, metadata: unknown): AskedQuestion[] {
  const answers = listField(metadata, 'answers');
  const questions: AskedQuestion[] = [];
  listField(input, 'questions').forEach((entry, index) => {
    const question = textField(entry, 'question');
    if (question === undefined || !isRecord(entry)) return;
    const options: AskedQuestion['options'] = [];
    for (const option of listField(entry, 'options')) {
      const label = textField(option, 'label');
      if (label !== undefined) options.push({ label, description: textField(option, 'description') ?? null });
    }
    const given: unknown = answers[index];
    questions.push({
      header: textField(entry, 'header') ?? null,
      question,
      options,
      multiple: entry.multiple === true,
      answers: Array.isArray(given) ? given.filter((answer): answer is string => typeof answer === 'string') : [],
    });
  });
  return questions;
}
