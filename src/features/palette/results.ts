/**
 * Des sources de la palette (actions, conversations, fichiers…) à ce qui s'affiche : quelles
 * entrées correspondent à la saisie, dans quel ordre, regroupées en quelles sections.
 * Logique pure : ni React ni magasins d'état, pour être testée telle quelle.
 */
import { foldText, matchTerm, mergeRanges, type FoldedText, type Range } from '@/features/palette/fuzzy';
import type { PaletteMode } from '@/features/palette/query';

export type EntryKind = 'action' | 'session' | 'project' | 'theme' | 'model' | 'agent' | 'file';

export type SectionID = 'recent' | 'actions' | 'sessions' | 'projects' | 'themes' | 'models' | 'agents' | 'files' | 'changes';

export const SECTION_LABELS: Readonly<Record<SectionID, string>> = {
  recent: 'Récents',
  actions: 'Actions',
  sessions: 'Conversations',
  projects: 'Projets',
  themes: 'Thèmes',
  models: 'Modèles',
  agents: 'Agents',
  files: 'Fichiers',
  changes: 'Fichiers modifiés',
};

/** Ce que la recherche a besoin de savoir d'une entrée ; l'affichage y ajoute icône et action. */
export interface Searchable {
  /** Unique dans toute la palette. */
  id: string;
  kind: EntryKind;
  title: string;
  /** Texte secondaire affiché après le titre. */
  subtitle?: string;
  /**
   * Rôle du texte secondaire dans la recherche. `text` : un champ à part, cherché lui aussi.
   * `path` : le dossier du fichier nommé par `title`, les deux formant un chemin cherché
   * d'un seul tenant. Absent : simple précision, jamais cherchée.
   */
  subtitleRole?: 'text' | 'path';
  /** Mots cherchés mais jamais affichés (un champ par chaîne). */
  keywords?: readonly string[];
}

/** Une entrée et ses textes repliés, calculés une fois pour toutes les frappes. */
export interface Indexed<T> {
  readonly entry: T;
  readonly title: FoldedText;
  readonly subtitle: FoldedText | null;
  readonly path: FoldedText | null;
  /** Longueur du dossier dans `path`, et position où commence le titre. */
  readonly directoryLength: number;
  readonly titleOffset: number;
  readonly keywords: readonly FoldedText[];
}

export interface Hit<T> {
  entry: T;
  score: number;
  /** Lettres trouvées, à mettre en évidence dans le titre et dans le texte secondaire. */
  titleRanges: Range[];
  subtitleRanges: Range[];
}

export interface Section<T> {
  id: SectionID;
  label: string;
  hits: Hit<T>[];
  /** Nombre d'entrées trouvées ; supérieur à `hits.length` quand la section est écourtée. */
  total: number;
}

export interface PaletteSources<T> {
  /** Actions lancées récemment, la plus récente d'abord. */
  recent: readonly Indexed<T>[];
  actions: readonly Indexed<T>[];
  /** Conversations déjà connues de l'app, de la plus récente à la plus ancienne. */
  sessions: readonly Indexed<T>[];
  /** Conversations trouvées par le serveur ; celles déjà dans `sessions` sont ignorées. */
  remoteSessions: readonly Indexed<T>[];
  projects: readonly Indexed<T>[];
  themes: readonly Indexed<T>[];
  models: readonly Indexed<T>[];
  agents: readonly Indexed<T>[];
  /** Fichiers trouvés par le serveur, dans son ordre de pertinence. */
  files: readonly Indexed<T>[];
  /** Vrai quand `files` répond à la saisie en cours, faux s'il date d'une frappe précédente. */
  filesFresh: boolean;
  /** Fichiers modifiés non validés : proposés en mode fichiers tant que rien n'est saisi. */
  changes: readonly Indexed<T>[];
}

/** Un bon résultat dans le titre vaut mieux que le même dans un texte secondaire ou caché. */
const WEIGHT_PATH = 0.9;
const WEIGHT_SUBTITLE = 0.7;
const WEIGHT_KEYWORDS = 0.6;

const RECENT_LIMIT = 4;
const IDLE_SESSIONS = 5;
/** Une source seule à l'écran (mode ciblé) peut s'étaler. */
const FOCUSED_LIMIT = 50;
const FILES_LIMIT = 6;

/** Recherche globale : quelques entrées par source, pour que toutes tiennent à l'écran. */
const MIXED_SECTIONS: readonly { id: SectionID; source: 'actions' | 'projects' | 'themes' | 'models' | 'agents' | 'sessions'; limit: number }[] = [
  { id: 'actions', source: 'actions', limit: 6 },
  { id: 'sessions', source: 'sessions', limit: 5 },
  { id: 'projects', source: 'projects', limit: 4 },
  { id: 'themes', source: 'themes', limit: 6 },
  { id: 'models', source: 'models', limit: 6 },
  { id: 'agents', source: 'agents', limit: 4 },
];

/**
 * Les sections sont classées par leur meilleur résultat, à ce pas près : deux sections dont
 * les meilleurs résultats se valent gardent leur ordre habituel au lieu de s'échanger pour
 * une lettre de plus ou de moins dans un titre.
 */
const SECTION_STEP = 8;

export function indexEntry<T extends Searchable>(entry: T): Indexed<T> {
  const subtitle = entry.subtitle ?? '';
  const isPath = entry.subtitleRole === 'path';
  const directoryLength = isPath ? subtitle.length : 0;
  const titleOffset = directoryLength > 0 ? directoryLength + 1 : 0;
  return {
    entry,
    title: foldText(entry.title),
    subtitle: entry.subtitleRole === 'text' && subtitle.length > 0 ? foldText(subtitle) : null,
    path: isPath ? foldText(directoryLength > 0 ? `${subtitle}/${entry.title}` : entry.title) : null,
    directoryLength,
    titleOffset,
    keywords: (entry.keywords ?? []).filter((keyword) => keyword.length > 0).map(foldText),
  };
}

export function indexEntries<T extends Searchable>(entries: readonly T[]): Indexed<T>[] {
  return entries.map(indexEntry);
}

function plainHit<T>(item: Indexed<T>): Hit<T> {
  return { entry: item.entry, score: 0, titleRanges: [], subtitleRanges: [] };
}

type Field = 'title' | 'subtitle' | 'path' | 'keywords';

/**
 * Note une entrée pour une requête : chaque terme doit se trouver dans l'un de ses champs.
 * `null` si un terme manque. `strict` : voir `matchTerm`.
 */
export function scoreEntry<T>(item: Indexed<T>, terms: readonly string[], strict: boolean): Hit<T> | null {
  let score = 0;
  const titleRanges: Range[] = [];
  const subtitleRanges: Range[] = [];

  for (const term of terms) {
    let best = 0;
    let field: Field | null = null;
    let ranges: readonly Range[] = [];
    const consider = (target: FoldedText | null, candidate: Field, weight: number): void => {
      if (!target) return;
      const match = matchTerm(term, target, strict);
      if (!match) return;
      const weighted = match.score * weight;
      if (field !== null && weighted <= best) return;
      best = weighted;
      field = candidate;
      ranges = match.ranges;
    };

    consider(item.title, 'title', 1);
    consider(item.path, 'path', WEIGHT_PATH);
    consider(item.subtitle, 'subtitle', WEIGHT_SUBTITLE);
    for (const keyword of item.keywords) consider(keyword, 'keywords', WEIGHT_KEYWORDS);
    if (field === null) return null;

    score += best;
    if (field === 'title') titleRanges.push(...ranges);
    else if (field === 'subtitle') subtitleRanges.push(...ranges);
    else if (field === 'path') {
      // Le chemin s'affiche en deux morceaux (dossier, puis nom) : les plages se répartissent.
      for (const range of ranges) {
        if (range.start < item.directoryLength) {
          subtitleRanges.push({ start: range.start, end: Math.min(range.end, item.directoryLength) });
        }
        if (range.end > item.titleOffset) {
          titleRanges.push({ start: Math.max(range.start, item.titleOffset) - item.titleOffset, end: range.end - item.titleOffset });
        }
      }
    }
  }
  return { entry: item.entry, score, titleRanges: mergeRanges(titleRanges), subtitleRanges: mergeRanges(subtitleRanges) };
}

/**
 * Entrées qui correspondent à la requête, les meilleures d'abord. Le tri est stable : à
 * score égal, l'ordre d'origine (celui du registre, ou la récence) est conservé.
 */
export function rankEntries<T>(items: readonly Indexed<T>[], terms: readonly string[], strict = true): Hit<T>[] {
  const hits: Hit<T>[] = [];
  for (const item of items) {
    const hit = scoreEntry(item, terms, strict);
    if (hit) hits.push(hit);
  }
  return hits.sort((a, b) => b.score - a.score);
}

function sessionHits<T extends Searchable>(sources: PaletteSources<T>, terms: readonly string[]): { hits: Hit<T>[]; lead: number | null } {
  const local = rankEntries(sources.sessions, terms);
  const known = new Set(sources.sessions.map((item) => item.entry.id));
  // Les trouvailles du serveur complètent la liste sans la réordonner : ce qui était déjà
  // à l'écran ne bouge pas quand sa réponse arrive.
  const remote = rankEntries(
    sources.remoteSessions.filter((item) => !known.has(item.entry.id)),
    terms,
  );
  return { hits: [...local, ...remote], lead: local[0]?.score ?? null };
}

function fileHits<T extends Searchable>(sources: PaletteSources<T>, terms: readonly string[]): Hit<T>[] {
  const hits: Hit<T>[] = [];
  for (const item of sources.files) {
    // Recherche permissive : c'est le serveur qui a choisi ces fichiers, on ne fait que
    // retrouver les lettres à mettre en évidence.
    const hit = scoreEntry(item, terms, false);
    if (hit) hits.push(hit);
    // Résultat à jour que notre propre recherche n'explique pas : affiché quand même, tel quel.
    // Résultat d'une frappe précédente : écarté, il ne correspond plus à la saisie.
    else if (sources.filesFresh) hits.push(plainHit(item));
  }
  return hits;
}

function section<T>(id: SectionID, hits: Hit<T>[], limit = hits.length): Section<T> {
  return { id, label: SECTION_LABELS[id], hits: hits.slice(0, limit), total: hits.length };
}

function idleSections<T extends Searchable>(mode: PaletteMode, sources: PaletteSources<T>): Section<T>[] {
  switch (mode) {
    case 'all':
    case 'actions': {
      const recent = sources.recent.slice(0, RECENT_LIMIT);
      const shown = new Set(recent.map((item) => item.entry.id));
      const sections = [
        section('recent', recent.map(plainHit)),
        section('actions', sources.actions.filter((item) => !shown.has(item.entry.id)).map(plainHit)),
      ];
      if (mode === 'all') sections.push(section('sessions', sources.sessions.slice(0, IDLE_SESSIONS).map(plainHit)));
      return sections;
    }
    case 'sessions':
      return [section('sessions', sources.sessions.map(plainHit), FOCUSED_LIMIT)];
    case 'files':
      return [section('changes', sources.changes.map(plainHit), FOCUSED_LIMIT)];
    case 'themes':
      return [section('themes', sources.themes.map(plainHit))];
  }
}

function searchSections<T extends Searchable>(mode: PaletteMode, terms: readonly string[], sources: PaletteSources<T>): Section<T>[] {
  switch (mode) {
    case 'actions':
      return [section('actions', rankEntries(sources.actions, terms), FOCUSED_LIMIT)];
    case 'sessions':
      return [section('sessions', sessionHits(sources, terms).hits, FOCUSED_LIMIT)];
    case 'files':
      return [section('files', fileHits(sources, terms), FOCUSED_LIMIT)];
    case 'themes':
      return [section('themes', rankEntries(sources.themes, terms))];
    case 'all': {
      const ranked = MIXED_SECTIONS.map((spec, position) => {
        const { hits, lead } =
          spec.source === 'sessions'
            ? sessionHits(sources, terms)
            : (() => {
                const found = rankEntries(sources[spec.source], terms);
                return { hits: found, lead: found[0]?.score ?? null };
              })();
        // Sans résultat local, la section ne tient qu'aux trouvailles du serveur : elle passe
        // après les autres, pour ne pas s'intercaler au milieu de la liste en arrivant.
        const order = lead === null ? -1 : Math.floor(lead / SECTION_STEP);
        return { section: section(spec.id, hits, spec.limit), order, position };
      });
      ranked.sort((a, b) => b.order - a.order || a.position - b.position);
      // Les fichiers n'arrivent qu'avec la réponse du serveur : toujours en dernier, eux aussi.
      return [...ranked.map((item) => item.section), section('files', fileHits(sources, terms), FILES_LIMIT)];
    }
  }
}

/** Sections à afficher pour une saisie donnée (`terms` vide : rien n'est encore cherché). */
export function buildSections<T extends Searchable>(mode: PaletteMode, terms: readonly string[], sources: PaletteSources<T>): Section<T>[] {
  const sections = terms.length === 0 ? idleSections(mode, sources) : searchSections(mode, terms, sources);
  return sections.filter((item) => item.hits.length > 0);
}
