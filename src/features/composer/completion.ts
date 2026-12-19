/**
 * Complétions du compositeur, côté logique : repérer ce que l'utilisateur est en train de
 * taper (`/commande` en tête de message, `@fichier` n'importe où), classer les
 * propositions, et calculer le remplacement à faire quand il en valide une.
 */
import type { AgentInfo, CommandInfo } from '@/api/types';
import { fold, type TextEdit, type TextRange } from '@/features/composer/text-edit';

export interface Trigger {
  kind: 'command' | 'mention';
  /** Ce qui est tapé après le « / » ou le « @ », jusqu'au curseur. */
  query: string;
  /** Le mot entier (déclencheur compris), que la suggestion validée remplacera. */
  range: TextRange;
}

/** Une mention ne commence qu'en début de mot : « moi@exemple.fr » n'en est pas une. */
const BEFORE_MENTION = /[\s([{"'«]/;

/** Au-delà, ce n'est plus un nom qu'on cherche : inutile d'interroger le serveur. */
const MAX_QUERY = 160;

/**
 * Déclencheur de complétion sous le curseur, ou `null`. En mode shell (`!…`) il n'y en a
 * aucun : un « @ » y fait partie de la commande.
 */
export function detectTrigger(text: string, caret: number): Trigger | null {
  if (caret < 0 || caret > text.length || text.startsWith('!')) return null;

  let wordStart = caret;
  while (wordStart > 0 && !/\s/.test(text[wordStart - 1] ?? '')) wordStart -= 1;
  let wordEnd = caret;
  while (wordEnd < text.length && !/\s/.test(text[wordEnd] ?? '')) wordEnd += 1;
  const typed = text.slice(wordStart, caret);
  if (typed.length > MAX_QUERY) return null;

  if (wordStart === 0 && typed.startsWith('/')) {
    return { kind: 'command', query: typed.slice(1), range: { start: 0, end: wordEnd } };
  }

  const at = typed.lastIndexOf('@');
  if (at === -1) return null;
  const start = wordStart + at;
  const previous = text[start - 1];
  if (previous !== undefined && !BEFORE_MENTION.test(previous)) return null;
  return { kind: 'mention', query: typed.slice(at + 1), range: { start, end: wordEnd } };
}

/** Deux déclencheurs désignent-ils la même saisie en cours (même genre, même point de départ) ? */
export function sameTrigger(a: Trigger | null, b: Trigger | null): boolean {
  if (a === null || b === null) return a === b;
  return a.kind === b.kind && a.range.start === b.range.start;
}

/**
 * Pertinence d'un nom pour une saisie : 0 s'il commence par elle, 1 si l'un de ses mots
 * commence par elle (`rea:trace_crash` pour « trace »), 2 s'il la contient, -1 sinon.
 */
function nameScore(name: string, needle: string): number {
  const folded = fold(name);
  if (folded.startsWith(needle)) return 0;
  if (folded.split(/[^\p{L}\p{N}]+/u).some((part) => part.startsWith(needle))) return 1;
  return folded.includes(needle) ? 2 : -1;
}

function rank<T>(items: readonly T[], query: string, names: (item: T) => string[], description: (item: T) => string): T[] {
  const needle = fold(query.trim());
  if (needle.length === 0) return [...items];
  const scored: { item: T; score: number; index: number }[] = [];
  items.forEach((item, index) => {
    const byName = names(item)
      .map((name) => nameScore(name, needle))
      .filter((score) => score >= 0);
    const score = byName.length > 0 ? Math.min(...byName) : fold(description(item)).includes(needle) ? 3 : -1;
    if (score >= 0) scored.push({ item, score, index });
  });
  // À pertinence égale, l'ordre du serveur est conservé (commandes intégrées d'abord).
  return scored.sort((a, b) => a.score - b.score || a.index - b.index).map((entry) => entry.item);
}

/** Commandes correspondant à la saisie, les plus pertinentes d'abord. */
export function filterCommands(commands: readonly CommandInfo[], query: string): CommandInfo[] {
  return rank(commands, query, (command) => [command.name], (command) => command.description ?? '');
}

/**
 * Agents que l'on peut solliciter par une mention : les sous-agents visibles. Les agents
 * principaux se choisissent dans le sélecteur d'agent, pas dans le texte.
 */
export function mentionableAgents(agents: readonly AgentInfo[]): AgentInfo[] {
  return agents.filter((agent) => agent.mode !== 'primary' && !agent.hidden);
}

/**
 * Sous-agents dont le nom correspond à la saisie. Leur description n'est pas fouillée : en
 * tapant un nom de fichier, on ne veut pas voir surgir un agent qui en parle.
 */
export function filterAgents(agents: readonly AgentInfo[], query: string): AgentInfo[] {
  return rank(agents, query, (agent) => [agent.id, agent.name], () => '');
}

/** Où chercher les fichiers à proposer pour une saisie. */
export type FileSource =
  /** Contenu direct d'un dossier (`''` : la racine du projet). */
  | { kind: 'list'; path: string }
  /** Recherche floue dans tout le projet. */
  | { kind: 'find'; query: string };

/**
 * « @ » seul montre la racine du projet et « @src/ » le contenu de ce dossier : on s'y
 * promène de proche en proche. Tout autre texte lance une recherche (le serveur refuse
 * d'ailleurs une recherche vide).
 */
export function fileSource(query: string): FileSource {
  const normalized = query.replace(/\\/g, '/');
  if (normalized.length === 0) return { kind: 'list', path: '' };
  if (normalized.endsWith('/')) {
    const path = normalized.replace(/\/+$/, '');
    // « / » seul ou un chemin absolu ne désignent pas un dossier du projet.
    if (path.length > 0 && !path.startsWith('/')) return { kind: 'list', path };
  }
  return { kind: 'find', query: normalized };
}

/**
 * Vrai si les caractères de `query` apparaissent dans cet ordre dans `candidate` (sans
 * casse ni accents). Sert à écarter, parmi les résultats d'une recherche précédente, ceux
 * que la saisie en cours exclut déjà, en attendant la réponse du serveur.
 */
export function isSubsequence(candidate: string, query: string): boolean {
  const haystack = fold(candidate);
  let from = 0;
  for (const char of fold(query.replace(/\\/g, '/'))) {
    if (/\s/.test(char)) continue;
    const found = haystack.indexOf(char, from);
    if (found === -1) return false;
    from = found + char.length;
  }
  return true;
}

/**
 * Remplacement à faire quand une suggestion est validée : le mot en cours devient
 * `replacement`. Avec `space`, une espace suit pour enchaîner sur la suite du message,
 * sauf si le texte en a déjà une à cet endroit.
 */
export function completionEdit(text: string, trigger: Trigger, replacement: string, space: boolean): TextEdit {
  const after = text[trigger.range.end];
  const needsSpace = space && (after === undefined || !/\s/.test(after));
  return { range: trigger.range, insert: needsSpace ? `${replacement} ` : replacement };
}
