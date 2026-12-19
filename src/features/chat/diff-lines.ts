/**
 * Modèle de diff ligne à ligne pour les cartes d'outils : lecture d'un correctif unifié,
 * du format « *** Begin Patch » d'OpenCode, et comparaison de deux textes quand l'outil ne
 * fournit que l'avant et l'après. Logique pure, sans React.
 */

export type DiffLineKind = 'context' | 'add' | 'del';

export interface DiffLine {
  kind: DiffLineKind;
  text: string;
  /** Numéro dans l'ancienne version ; `null` pour une ligne ajoutée. */
  oldNumber: number | null;
  /** Numéro dans la nouvelle version ; `null` pour une ligne retirée. */
  newNumber: number | null;
}

export interface DiffHunk {
  /** Repère libre donné par le correctif (souvent la fonction englobante), s'il y en a un. */
  label: string | null;
  lines: DiffLine[];
}

export interface FileDiff {
  path: string;
  status: 'added' | 'deleted' | 'modified';
  /** Nouveau chemin quand le fichier est aussi déplacé. */
  movedTo: string | null;
  additions: number;
  deletions: number;
  hunks: DiffHunk[];
  /**
   * Les numéros de ligne sont ceux du fichier. Faux quand le diff est reconstitué à partir
   * d'extraits : les numéros ne seraient alors que des positions dans l'extrait.
   */
  numbered: boolean;
}

function splitLines(text: string): string[] {
  if (text === '') return [];
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  // Le saut de ligne final termine la dernière ligne, il n'en ouvre pas une nouvelle.
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

export function countChanges(hunks: readonly DiffHunk[]): { additions: number; deletions: number } {
  let additions = 0;
  let deletions = 0;
  for (const hunk of hunks) {
    for (const line of hunk.lines) {
      if (line.kind === 'add') additions += 1;
      else if (line.kind === 'del') deletions += 1;
    }
  }
  return { additions, deletions };
}

/* ── Correctif unifié ─────────────────────────────────────────────────────────────────── */

const HUNK_HEADER = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@ ?(.*)$/;

/**
 * Lit les blocs d'un correctif unifié (`@@ -a,b +c,d @@`). Tout ce qui précède le premier
 * bloc (en-têtes `Index:`, `---`, `+++`) est ignoré.
 */
export function parseUnifiedPatch(patch: string): DiffHunk[] {
  const hunks: DiffHunk[] = [];
  let current: DiffHunk | null = null;
  let oldNumber = 0;
  let newNumber = 0;
  for (const row of splitLines(patch)) {
    const header = HUNK_HEADER.exec(row);
    if (header) {
      oldNumber = Number(header[1]);
      newNumber = Number(header[2]);
      current = { label: header[3]?.trim() || null, lines: [] };
      hunks.push(current);
      continue;
    }
    // En-tête d'un autre fichier dans le même correctif : ses lignes `---`/`+++` ne sont
    // pas des modifications, on attend son premier bloc.
    if (row.startsWith('Index: ') || row.startsWith('diff --git ')) current = null;
    if (!current || row.startsWith('\\')) continue;
    const sign = row.charAt(0);
    const text = row.slice(1);
    if (sign === '+') {
      current.lines.push({ kind: 'add', text, oldNumber: null, newNumber });
      newNumber += 1;
    } else if (sign === '-') {
      current.lines.push({ kind: 'del', text, oldNumber, newNumber: null });
      oldNumber += 1;
    } else {
      // Espace initial, ou ligne vide dont l'espace a été rogné en route.
      current.lines.push({ kind: 'context', text, oldNumber, newNumber });
      oldNumber += 1;
      newNumber += 1;
    }
  }
  return hunks.filter((hunk) => hunk.lines.length > 0);
}

/* ── Comparaison de deux textes ───────────────────────────────────────────────────────── */

/** Au-delà, le tableau de la plus longue sous-suite commune coûterait trop de mémoire. */
const MAX_LCS_CELLS = 1_000_000;

/** Suite d'opérations qui transforme `before` en `after`, par plus longue sous-suite commune. */
function editScript(before: readonly string[], after: readonly string[]): DiffLineKind[] {
  const rows = before.length;
  const columns = after.length;
  if (rows * columns > MAX_LCS_CELLS) {
    // Textes trop grands pour être alignés : tout l'ancien est retiré, tout le nouveau ajouté.
    return [...before.map((): DiffLineKind => 'del'), ...after.map((): DiffLineKind => 'add')];
  }
  const width = columns + 1;
  // lengths[i * width + j] : longueur de la sous-suite commune à before[i..] et after[j..].
  const lengths = new Uint16Array((rows + 1) * width);
  for (let i = rows - 1; i >= 0; i -= 1) {
    for (let j = columns - 1; j >= 0; j -= 1) {
      lengths[i * width + j] =
        before[i] === after[j]
          ? (lengths[(i + 1) * width + j + 1] ?? 0) + 1
          : Math.max(lengths[(i + 1) * width + j] ?? 0, lengths[i * width + j + 1] ?? 0);
    }
  }
  const script: DiffLineKind[] = [];
  let i = 0;
  let j = 0;
  while (i < rows && j < columns) {
    if (before[i] === after[j]) {
      script.push('context');
      i += 1;
      j += 1;
    } else if ((lengths[(i + 1) * width + j] ?? 0) >= (lengths[i * width + j + 1] ?? 0)) {
      script.push('del');
      i += 1;
    } else {
      script.push('add');
      j += 1;
    }
  }
  for (; i < rows; i += 1) script.push('del');
  for (; j < columns; j += 1) script.push('add');
  return script;
}

/** Ne garde que les lignes modifiées et `context` lignes autour, en blocs séparés. */
function groupHunks(lines: readonly DiffLine[], context: number): DiffHunk[] {
  const hunks: DiffHunk[] = [];
  let start = -1;
  let end = -1;
  lines.forEach((line, index) => {
    if (line.kind === 'context') return;
    if (start !== -1 && index - context <= end + 1) {
      end = index + context;
      return;
    }
    if (start !== -1) hunks.push({ label: null, lines: lines.slice(start, end + 1) });
    start = Math.max(0, index - context);
    end = index + context;
  });
  if (start !== -1) hunks.push({ label: null, lines: lines.slice(start, end + 1) });
  return hunks;
}

/**
 * Diff entre deux textes, avec `context` lignes inchangées autour de chaque modification.
 * Rend une liste vide quand les deux textes sont identiques.
 */
export function diffTexts(before: string, after: string, context = 3): DiffHunk[] {
  const oldLines = splitLines(before);
  const newLines = splitLines(after);

  // Les extrémités communes sont écartées d'abord : c'est le cas courant (une retouche au
  // milieu d'un bloc), et cela réduit d'autant le tableau à calculer.
  let head = 0;
  while (head < oldLines.length && head < newLines.length && oldLines[head] === newLines[head]) head += 1;
  let tail = 0;
  while (
    tail < oldLines.length - head &&
    tail < newLines.length - head &&
    oldLines[oldLines.length - 1 - tail] === newLines[newLines.length - 1 - tail]
  ) {
    tail += 1;
  }
  const middle = editScript(oldLines.slice(head, oldLines.length - tail), newLines.slice(head, newLines.length - tail));
  const script: DiffLineKind[] = [
    ...oldLines.slice(0, head).map((): DiffLineKind => 'context'),
    ...middle,
    ...oldLines.slice(oldLines.length - tail).map((): DiffLineKind => 'context'),
  ];

  const lines: DiffLine[] = [];
  let oldIndex = 0;
  let newIndex = 0;
  for (const kind of script) {
    if (kind === 'add') {
      lines.push({ kind, text: newLines[newIndex] ?? '', oldNumber: null, newNumber: newIndex + 1 });
      newIndex += 1;
    } else if (kind === 'del') {
      lines.push({ kind, text: oldLines[oldIndex] ?? '', oldNumber: oldIndex + 1, newNumber: null });
      oldIndex += 1;
    } else {
      lines.push({ kind, text: newLines[newIndex] ?? '', oldNumber: oldIndex + 1, newNumber: newIndex + 1 });
      oldIndex += 1;
      newIndex += 1;
    }
  }
  return groupHunks(lines, context);
}

/** Diff d'un fichier écrit d'un bloc : toutes ses lignes sont des ajouts. */
export function additionsOnly(content: string): DiffHunk[] {
  if (content === '') return [];
  const lines = splitLines(content).map(
    (text, index): DiffLine => ({ kind: 'add', text, oldNumber: null, newNumber: index + 1 }),
  );
  return [{ label: null, lines }];
}

/* ── Format « *** Begin Patch » ───────────────────────────────────────────────────────── */

const PATCH_FILE = /^\*\*\* (Add|Delete|Update) File: (.+)$/;
const PATCH_MOVE = /^\*\*\* Move to: (.+)$/;

/**
 * Lit un correctif au format de l'outil `patch` d'OpenCode : une suite de sections
 * `*** Add File`, `*** Delete File` et `*** Update File`, sans numéros de ligne.
 */
export function parsePatchText(patchText: string): FileDiff[] {
  const files: FileDiff[] = [];
  let file: FileDiff | null = null;
  let hunk: DiffHunk | null = null;
  let added = 0;

  const openHunk = (label: string | null): DiffHunk => {
    const created: DiffHunk = { label, lines: [] };
    file?.hunks.push(created);
    return created;
  };

  for (const row of splitLines(patchText)) {
    const header = PATCH_FILE.exec(row);
    if (header) {
      const status = header[1] === 'Add' ? 'added' : header[1] === 'Delete' ? 'deleted' : 'modified';
      file = {
        path: (header[2] ?? '').trim(),
        status,
        movedTo: null,
        additions: 0,
        deletions: 0,
        hunks: [],
        numbered: status === 'added',
      };
      files.push(file);
      hunk = null;
      added = 0;
      continue;
    }
    if (!file) continue;
    const move = PATCH_MOVE.exec(row);
    if (move) {
      file.movedTo = (move[1] ?? '').trim();
      continue;
    }
    if (row.startsWith('***')) continue;
    if (row.startsWith('@@')) {
      hunk = openHunk(row.slice(2).trim() || null);
      continue;
    }
    hunk ??= openHunk(null);
    const sign = row.charAt(0);
    const text = row.slice(1);
    if (sign === '+') {
      added += 1;
      hunk.lines.push({ kind: 'add', text, oldNumber: null, newNumber: file.status === 'added' ? added : null });
    } else if (sign === '-') {
      hunk.lines.push({ kind: 'del', text, oldNumber: null, newNumber: null });
    } else {
      hunk.lines.push({ kind: 'context', text, oldNumber: null, newNumber: null });
    }
  }

  for (const entry of files) {
    entry.hunks = entry.hunks.filter((candidate) => candidate.lines.length > 0);
    const { additions, deletions } = countChanges(entry.hunks);
    entry.additions = additions;
    entry.deletions = deletions;
  }
  return files;
}
