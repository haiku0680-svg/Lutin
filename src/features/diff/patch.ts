/**
 * Analyse d'un patch unifié au format `git diff`, pour un seul fichier.
 *
 * Le serveur OpenCode renvoie un patch par fichier modifié : par défaut un patch « fichier
 * entier » (un seul bloc qui couvre tout le fichier), ou plusieurs blocs quand le contexte
 * est limité. L'analyse est tolérante : un patch vide, binaire ou coupé en plein milieu
 * donne un résultat partiel, jamais une exception.
 */

export type LineKind = 'context' | 'add' | 'del';

export interface PatchLine {
  kind: LineKind;
  /** Contenu de la ligne, sans son préfixe (`+`, `-`, espace) ni sa fin de ligne. */
  text: string;
  /** Numéro dans l'ancien fichier ; `null` pour une ligne ajoutée. */
  oldNumber: number | null;
  /** Numéro dans le nouveau fichier ; `null` pour une ligne supprimée. */
  newNumber: number | null;
  /**
   * Ligne du nouveau fichier où mène cette ligne : elle-même, ou, pour une ligne
   * supprimée, celle qui occupe désormais sa place.
   */
  anchor: number;
  /** La ligne est suivie de « \ No newline at end of file ». */
  noNewline: boolean;
}

export interface PatchHunk {
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  /** Texte qui suit le second `@@` : en général la fonction ou la classe englobante. */
  section: string;
  lines: PatchLine[];
  /** Le bloc annonce plus de lignes qu'il n'en contient : le patch a été coupé. */
  incomplete: boolean;
}

export type PatchChange = 'added' | 'deleted' | 'modified' | 'renamed' | 'copied';

export interface ParsedPatch {
  /** Chemin avant la modification ; `null` pour un fichier créé (ou un patch sans en-tête). */
  oldPath: string | null;
  /** Chemin après la modification ; `null` pour un fichier supprimé. */
  newPath: string | null;
  change: PatchChange;
  binary: boolean;
  /** Similarité annoncée par git pour un renommage ou une copie, de 0 à 100. */
  similarity: number | null;
  /** Droits du fichier (`100644`, `100755`…) quand le patch les mentionne. */
  oldMode: string | null;
  newMode: string | null;
  hunks: PatchHunk[];
  additions: number;
  deletions: number;
  /** Au moins un bloc est incomplet. */
  incomplete: boolean;
}

const HUNK_HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(?: (.*))?$/;

const ESCAPES: Record<string, number> = { a: 7, b: 8, t: 9, n: 10, v: 11, f: 12, r: 13, '"': 34, '\\': 92 };

function splitLines(text: string): string[] {
  if (text.length === 0) return [];
  const lines = text.split('\n');
  // Un patch se termine par un saut de ligne : le dernier élément, vide, n'est pas une ligne.
  if (lines[lines.length - 1] === '') lines.pop();
  return lines;
}

/** Les fichiers aux fins de ligne Windows gardent leur `\r` dans le patch : il ne s'affiche pas. */
function withoutCarriageReturn(line: string): string {
  return line.endsWith('\r') ? line.slice(0, -1) : line;
}

/** Position du guillemet fermant d'un chemin entre guillemets commençant à l'index 0, ou -1. */
function closingQuote(value: string): number {
  for (let index = 1; index < value.length; index += 1) {
    if (value[index] === '\\') index += 1;
    else if (value[index] === '"') return index;
  }
  return -1;
}

/**
 * Décode un chemin que git a mis entre guillemets (caractères spéciaux ou non ASCII) :
 * échappements du C, et octets en octal (`\303\251` pour « é ») à relire en UTF-8.
 */
export function unquotePath(quoted: string): string {
  const end = closingQuote(quoted);
  const inner = quoted.slice(1, end === -1 ? undefined : end);
  const encoder = new TextEncoder();
  const bytes: number[] = [];
  let literal = '';
  const flush = (): void => {
    if (literal.length === 0) return;
    bytes.push(...encoder.encode(literal));
    literal = '';
  };
  for (let index = 0; index < inner.length; index += 1) {
    const char = inner[index] ?? '';
    if (char !== '\\') {
      literal += char;
      continue;
    }
    flush();
    const octal = /^[0-7]{1,3}/.exec(inner.slice(index + 1, index + 4));
    if (octal) {
      bytes.push(Number.parseInt(octal[0], 8) & 0xff);
      index += octal[0].length;
      continue;
    }
    const next = inner[index + 1] ?? '';
    const code = ESCAPES[next];
    if (code === undefined) literal += next;
    else bytes.push(code);
    index += 1;
  }
  flush();
  return new TextDecoder().decode(new Uint8Array(bytes));
}

/** Chemin d'une ligne `---` ou `+++` ; `null` pour `/dev/null`. */
function readPath(raw: string, prefix: 'a/' | 'b/'): string | null {
  let value: string;
  if (raw.startsWith('"')) {
    value = unquotePath(raw);
  } else {
    // git ajoute une tabulation après un nom contenant des espaces, et `diff -u` y met la
    // date du fichier : dans les deux cas le chemin s'arrête là.
    const tab = raw.indexOf('\t');
    value = tab === -1 ? raw : raw.slice(0, tab);
  }
  if (value === '/dev/null') return null;
  return value.startsWith(prefix) ? value.slice(prefix.length) : value;
}

/**
 * Chemins de la ligne `diff --git a/… b/…`. Elle ne fait foi qu'à défaut de lignes `---` /
 * `+++` (fichier binaire, vide, ou simple changement de droits), où les deux chemins sont
 * identiques : c'est le seul cas qu'on sache découper sans ambiguïté quand ils contiennent
 * des espaces.
 */
function readGitHeader(rest: string): { oldPath: string; newPath: string } | null {
  if (rest.startsWith('"')) {
    const end = closingQuote(rest);
    if (end === -1) return null;
    const second = rest.slice(end + 1).trimStart();
    const oldPath = readPath(rest.slice(0, end + 1), 'a/');
    const newPath = readPath(second, 'b/');
    return oldPath !== null && newPath !== null ? { oldPath, newPath } : null;
  }
  const half = (rest.length - 1) / 2;
  if (Number.isInteger(half) && rest[half] === ' ') {
    const left = rest.slice(0, half);
    const right = rest.slice(half + 1);
    if (left.startsWith('a/') && right.startsWith('b/') && left.slice(2) === right.slice(2)) {
      return { oldPath: left.slice(2), newPath: right.slice(2) };
    }
  }
  const quoted = rest.indexOf(' "b/');
  const cut = quoted !== -1 ? quoted : rest.indexOf(' b/');
  if (cut === -1) return null;
  const oldPath = readPath(rest.slice(0, cut), 'a/');
  const newPath = readPath(rest.slice(cut + 1), 'b/');
  return oldPath !== null && newPath !== null ? { oldPath, newPath } : null;
}

interface Header {
  gitOld: string | null;
  gitNew: string | null;
  /** `undefined` : pas de ligne `---` ; `null` : `/dev/null`. */
  minus: string | null | undefined;
  plus: string | null | undefined;
  renameFrom: string | null;
  renameTo: string | null;
  copied: boolean;
  created: boolean;
  deleted: boolean;
  binary: boolean;
  similarity: number | null;
  oldMode: string | null;
  newMode: string | null;
}

const after = (line: string, prefix: string): string | null => (line.startsWith(prefix) ? line.slice(prefix.length) : null);

const plainOrQuoted = (value: string): string => (value.startsWith('"') ? unquotePath(value) : value);

/** Lit une ligne d'en-tête. Renvoie `false` quand la suite du patch n'a plus rien à nous apprendre. */
function readHeaderLine(header: Header, line: string): boolean {
  let value: string | null;
  if ((value = after(line, 'diff --git ')) !== null) {
    const paths = readGitHeader(value);
    header.gitOld = paths?.oldPath ?? null;
    header.gitNew = paths?.newPath ?? null;
  } else if ((value = after(line, '--- ')) !== null) {
    header.minus = readPath(value, 'a/');
  } else if ((value = after(line, '+++ ')) !== null) {
    header.plus = readPath(value, 'b/');
  } else if ((value = after(line, 'new file mode ')) !== null) {
    header.created = true;
    header.newMode = value.trim();
  } else if ((value = after(line, 'deleted file mode ')) !== null) {
    header.deleted = true;
    header.oldMode = value.trim();
  } else if ((value = after(line, 'old mode ')) !== null) {
    header.oldMode = value.trim();
  } else if ((value = after(line, 'new mode ')) !== null) {
    header.newMode = value.trim();
  } else if ((value = after(line, 'rename from ')) !== null) {
    header.renameFrom = plainOrQuoted(value);
  } else if ((value = after(line, 'rename to ')) !== null) {
    header.renameTo = plainOrQuoted(value);
  } else if ((value = after(line, 'copy from ')) !== null) {
    header.renameFrom = plainOrQuoted(value);
    header.copied = true;
  } else if ((value = after(line, 'copy to ')) !== null) {
    header.renameTo = plainOrQuoted(value);
    header.copied = true;
  } else if ((value = after(line, 'similarity index ')) !== null) {
    const percent = Number.parseInt(value, 10);
    header.similarity = Number.isFinite(percent) ? percent : null;
  } else if ((value = after(line, 'index ')) !== null) {
    // « index abc..def 100644 » : les droits n'y figurent que s'ils ne changent pas.
    const mode = /^\S+ (\d{6})$/.exec(value.trim())?.[1];
    if (mode) {
      header.oldMode ??= mode;
      header.newMode ??= mode;
    }
  } else if (line.startsWith('Binary files ') || line.startsWith('GIT binary patch')) {
    header.binary = true;
    // Ce qui suit « GIT binary patch » est le contenu encodé : inutile de le parcourir.
    return !line.startsWith('GIT binary patch');
  }
  return true;
}

function readHunk(lines: readonly string[], start: number, match: RegExpExecArray): { hunk: PatchHunk; next: number } {
  const oldStart = Number(match[1]);
  const oldLines = match[2] === undefined ? 1 : Number(match[2]);
  const newStart = Number(match[3]);
  const newLines = match[4] === undefined ? 1 : Number(match[4]);
  const hunk: PatchHunk = {
    oldStart,
    oldLines,
    newStart,
    newLines,
    section: (match[5] ?? '').trim(),
    lines: [],
    incomplete: false,
  };

  // Avec un compte nul, git désigne la ligne qui PRÉCÈDE le point d'insertion.
  let oldNumber = oldLines === 0 ? oldStart + 1 : oldStart;
  let newNumber = newLines === 0 ? newStart + 1 : newStart;
  let oldLeft = oldLines;
  let newLeft = newLines;

  let index = start;
  for (; index < lines.length; index += 1) {
    const line = withoutCarriageReturn(lines[index] ?? '');
    const marker = line[0];
    if (marker === '\\') {
      const last = hunk.lines[hunk.lines.length - 1];
      if (last) last.noNewline = true;
      continue;
    }
    // Les comptes de l'en-tête délimitent le bloc : une ligne supprimée « -- note » s'écrit
    // « --- note » dans le patch et se confondrait sinon avec un en-tête de fichier.
    if (oldLeft <= 0 && newLeft <= 0) break;
    const text = line.slice(1);
    if (marker === '+' && newLeft > 0) {
      hunk.lines.push({ kind: 'add', text, oldNumber: null, newNumber, anchor: newNumber, noNewline: false });
      newNumber += 1;
      newLeft -= 1;
    } else if (marker === '-' && oldLeft > 0) {
      hunk.lines.push({ kind: 'del', text, oldNumber, newNumber: null, anchor: Math.max(1, newNumber), noNewline: false });
      oldNumber += 1;
      oldLeft -= 1;
    } else if ((marker === ' ' || marker === undefined) && oldLeft > 0 && newLeft > 0) {
      // Une ligne de contexte vide a parfois perdu son espace de préfixe en route.
      hunk.lines.push({ kind: 'context', text, oldNumber, newNumber, anchor: newNumber, noNewline: false });
      oldNumber += 1;
      newNumber += 1;
      oldLeft -= 1;
      newLeft -= 1;
    } else {
      break;
    }
  }
  hunk.incomplete = oldLeft > 0 || newLeft > 0;
  return { hunk, next: index };
}

/** Analyse le patch d'un fichier. Ne lève jamais : un texte inattendu donne un patch sans bloc. */
export function parsePatch(patch: string): ParsedPatch {
  const lines = splitLines(patch);
  const header: Header = {
    gitOld: null,
    gitNew: null,
    minus: undefined,
    plus: undefined,
    renameFrom: null,
    renameTo: null,
    copied: false,
    created: false,
    deleted: false,
    binary: false,
    similarity: null,
    oldMode: null,
    newMode: null,
  };

  let index = 0;
  for (; index < lines.length; index += 1) {
    const line = withoutCarriageReturn(lines[index] ?? '');
    if (HUNK_HEADER.test(line)) break;
    if (!readHeaderLine(header, line)) {
      index = lines.length;
      break;
    }
  }

  const hunks: PatchHunk[] = [];
  while (index < lines.length) {
    const line = withoutCarriageReturn(lines[index] ?? '');
    const match = HUNK_HEADER.exec(line);
    if (match) {
      const result = readHunk(lines, index + 1, match);
      hunks.push(result.hunk);
      index = result.next;
      continue;
    }
    // Un second fichier dans le même texte sort du contrat (un patch, un fichier).
    if (line.startsWith('diff --git ')) break;
    index += 1;
  }

  const created = header.created || (header.minus === null && header.plus !== null);
  const deleted = header.deleted || (header.plus === null && header.minus !== null);
  const moved = header.renameFrom !== null && header.renameTo !== null;
  let change: PatchChange = 'modified';
  if (created) change = 'added';
  else if (deleted) change = 'deleted';
  else if (moved) change = header.copied ? 'copied' : 'renamed';

  let additions = 0;
  let deletions = 0;
  for (const hunk of hunks) {
    for (const line of hunk.lines) {
      if (line.kind === 'add') additions += 1;
      else if (line.kind === 'del') deletions += 1;
    }
  }

  return {
    oldPath: created ? null : (header.minus ?? header.renameFrom ?? header.gitOld),
    newPath: deleted ? null : (header.plus ?? header.renameTo ?? header.gitNew),
    change,
    binary: header.binary,
    similarity: header.similarity,
    oldMode: header.oldMode,
    newMode: header.newMode,
    hunks,
    additions,
    deletions,
    incomplete: hunks.some((hunk) => hunk.incomplete),
  };
}

/** Plus grand numéro de ligne du patch : fixe la largeur de la gouttière. */
export function maxLineNumber(hunks: readonly PatchHunk[]): number {
  let max = 0;
  for (const hunk of hunks) {
    max = Math.max(max, hunk.oldStart + hunk.oldLines - 1, hunk.newStart + hunk.newLines - 1);
  }
  return max;
}

/** Ligne du nouveau fichier où commence la première modification, s'il y en a une. */
export function firstChangedLine(hunks: readonly PatchHunk[]): number | undefined {
  for (const hunk of hunks) {
    for (const line of hunk.lines) {
      if (line.kind !== 'context') return line.anchor;
    }
  }
  return undefined;
}
