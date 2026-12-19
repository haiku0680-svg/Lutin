import { useCallback, useEffect, useMemo, useState } from 'react';
import { ApiError } from '@/api/client';
import { api } from '@/api/endpoints';
import type { AgentInfo, CommandInfo, FsEntry } from '@/api/types';
import {
  detectTrigger,
  fileSource,
  filterAgents,
  filterCommands,
  isSubsequence,
  mentionableAgents,
  type Trigger,
} from '@/features/composer/completion';
import type { TextRange } from '@/features/composer/text-edit';
import { plural } from '@/lib/format';
import { useResource } from '@/lib/use-resource';

/** Une proposition du menu de complétion. `key` l'identifie dans la liste affichée. */
export type Suggestion =
  | { kind: 'command'; key: string; command: CommandInfo }
  | { kind: 'agent'; key: string; agent: AgentInfo }
  | { kind: 'file'; key: string; path: string }
  /** Un dossier ne se joint pas : le valider y entre, pour continuer à chercher dedans. */
  | { kind: 'directory'; key: string; path: string }
  /** La recherche de fichiers a échoué : la relancer. */
  | { kind: 'retry'; key: string };

export type FileSearchStatus = 'idle' | 'loading' | 'ready' | 'empty' | 'error';

export interface Completion {
  open: boolean;
  trigger: Trigger | null;
  suggestions: Suggestion[];
  activeIndex: number;
  /** État de la recherche de fichiers (`idle` hors d'une mention). */
  files: FileSearchStatus;
  /** Une recherche plus récente est en route alors que des résultats sont déjà affichés. */
  refreshing: boolean;
  error: string | undefined;
  /**
   * À appeler à chaque frappe (`typed`) et à chaque déplacement du curseur. Le menu ne
   * s'ouvre que sur une frappe : promener le curseur dans une mention existante ne doit
   * pas confisquer les flèches ni la touche Entrée.
   */
  track: (text: string, selection: TextRange, typed: boolean) => void;
  dismiss: () => void;
  move: (delta: 1 | -1) => void;
  activate: (index: number) => void;
  retry: () => void;
}

/** Ce que la zone `aria-live` du compositeur annonce du menu ; chaîne vide : rien à dire. */
export function completionAnnouncement(completion: Pick<Completion, 'open' | 'files' | 'suggestions'>): string {
  if (!completion.open) return '';
  if (completion.files === 'error') return 'Recherche de fichiers impossible';
  if (completion.suggestions.length === 0) return completion.files === 'empty' ? 'Aucun fichier ne correspond' : '';
  return plural(completion.suggestions.length, 'suggestion');
}

interface CompletionInput {
  text: string;
  selection: TextRange;
  /** Le champ a le focus et accepte la saisie. */
  enabled: boolean;
  commands: readonly CommandInfo[];
  /** Dossier où chercher fichiers et sous-agents ; `null` : pas de mentions. */
  directory: string | null;
}

/** La saisie que le menu accompagne : le « / » ou le « @ » qui l'a ouvert. */
interface Tracked {
  kind: Trigger['kind'];
  start: number;
  /** Fermé par Échap : il ne se rouvre pas tant qu'on reste sur ce même mot. */
  dismissed: boolean;
}

const DEBOUNCE_MS = 120;
const FIND_LIMIT = 20;
const LIST_LIMIT = 60;
const AGENT_LIMIT = 4;
const COMMAND_LIMIT = 60;
const NO_AGENTS: AgentInfo[] = [];

function useDebounced<T>(value: T, delay: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}

/** Le dépôt Git n'est pas un endroit où l'on va chercher un fichier à joindre. */
const isVisible = (entry: FsEntry): boolean => entry.path !== '.git' && !entry.path.startsWith('.git/');

async function loadEntries(directory: string, query: string, signal: AbortSignal): Promise<FsEntry[]> {
  const source = fileSource(query);
  if (source.kind === 'list') {
    try {
      return (await api.fs.list(directory, source.path, signal)).filter(isVisible).slice(0, LIST_LIMIT);
    } catch (error) {
      // « @nom/ » ne désigne pas forcément un dossier existant : la saisie redevient alors
      // une recherche ordinaire. Toute autre erreur (réseau, racine illisible) remonte.
      if (source.path === '' || !(error instanceof ApiError && error.isNotFound)) throw error;
    }
  }
  const found = await api.fs.find(directory, query.replace(/\\/g, '/'), { limit: FIND_LIMIT }, signal);
  return found.filter(isVisible);
}

function entrySuggestion(entry: FsEntry): Suggestion {
  return entry.type === 'directory'
    ? { kind: 'directory', key: `dir:${entry.path}`, path: entry.path }
    : { kind: 'file', key: `file:${entry.path}`, path: entry.path };
}

/**
 * Complétions du champ de saisie : « / » en début de message propose les commandes, « @ »
 * les sous-agents et les fichiers du projet (recherche différée, réponses périmées ignorées).
 */
export function useCompletion({ text, selection, enabled, commands, directory }: CompletionInput): Completion {
  const [tracked, setTracked] = useState<Tracked | null>(null);
  const [cursor, setCursor] = useState<{ scope: string; key: string } | null>(null);

  const detected = selection.start === selection.end ? detectTrigger(text, selection.start) : null;
  const trigger =
    enabled && tracked && !tracked.dismissed && detected?.kind === tracked.kind && detected.range.start === tracked.start
      ? detected
      : null;
  const mention = trigger?.kind === 'mention' && directory !== null ? trigger : null;

  /* ── Fichiers ───────────────────────────────────────────────────────────────────────── */

  const typedQuery = mention ? mention.query : null;
  // La fermeture n'attend pas : une mention rouverte aussitôt ne doit pas hériter de la
  // recherche de la précédente.
  const settledQuery = useDebounced(typedQuery, typedQuery === null ? 0 : DEBOUNCE_MS);
  // À l'ouverture il n'y a rien à attendre non plus : la première recherche part tout de suite.
  const fileQuery = typedQuery === null ? null : (settledQuery ?? typedQuery);
  const files = useResource(
    fileQuery !== null && directory !== null ? `composer-files|${directory}|${fileQuery}` : null,
    (signal) => loadEntries(directory ?? '', fileQuery ?? '', signal),
  );

  // Derniers résultats reçus, gardés à l'écran pendant que la recherche suivante est en
  // route : le menu ne clignote pas à chaque frappe.
  const [lastEntries, setLastEntries] = useState<FsEntry[] | null>(null);
  if (typedQuery === null) {
    if (lastEntries !== null) setLastEntries(null);
  } else if (files.status === 'ready' && files.data !== undefined && files.data !== lastEntries) {
    setLastEntries(files.data);
  }

  const fresh = files.status === 'ready' && fileQuery === typedQuery;
  const entries = useMemo(() => {
    if (typedQuery === null || lastEntries === null) return null;
    // Des résultats d'une saisie plus courte : on en retire ce que la saisie exclut déjà.
    return fresh ? lastEntries : lastEntries.filter((entry) => isSubsequence(entry.path, typedQuery));
  }, [typedQuery, lastEntries, fresh]);

  /* ── Sous-agents ────────────────────────────────────────────────────────────────────── */

  // Chargés à la première mention seulement, puis gardés pour le dossier.
  const [agentsWanted, setAgentsWanted] = useState(false);
  if (mention && !agentsWanted) setAgentsWanted(true);
  const agentList = useResource(agentsWanted && directory !== null ? `composer-agents|${directory}` : null, () =>
    api.agents.list(directory),
  );
  // Si la liste est indisponible, les mentions proposent seulement des fichiers.
  const subagents = useMemo(() => (agentList.data ? mentionableAgents(agentList.data) : NO_AGENTS), [agentList.data]);

  /* ── Propositions ───────────────────────────────────────────────────────────────────── */

  const failed = mention !== null && files.status === 'error' && (entries === null || entries.length === 0);
  const suggestions = useMemo<Suggestion[]>(() => {
    if (!trigger) return [];
    if (trigger.kind === 'command') {
      return filterCommands(commands, trigger.query)
        .slice(0, COMMAND_LIMIT)
        .map((command) => ({ kind: 'command', key: `command:${command.name}`, command }));
    }
    const agents: Suggestion[] = filterAgents(subagents, trigger.query)
      .slice(0, AGENT_LIMIT)
      .map((agent) => ({ kind: 'agent', key: `agent:${agent.id}`, agent }));
    const found = (entries ?? []).map(entrySuggestion);
    return failed ? [...agents, { kind: 'retry', key: 'retry' }] : [...agents, ...found];
  }, [trigger, commands, subagents, entries, failed]);

  let fileStatus: FileSearchStatus = 'idle';
  if (mention) {
    if (failed) fileStatus = 'error';
    else if (entries === null) fileStatus = 'loading';
    else if (entries.length > 0) fileStatus = 'ready';
    // Liste vide mais réponse pas encore à jour : la recherche court toujours.
    else fileStatus = fresh ? 'empty' : 'loading';
  }

  // Les commandes n'ont rien à dire quand aucune ne correspond (« /usr/bin » est un texte
  // comme un autre) ; les mentions montrent aussi leur recherche en cours ou vide.
  const open = trigger !== null && (trigger.kind === 'command' ? suggestions.length > 0 : mention !== null);

  // Le curseur du menu revient sur la première proposition à chaque nouvelle saisie, mais
  // suit sa proposition quand la liste se rafraîchit pour la même saisie.
  const scope = trigger ? `${trigger.kind}:${trigger.range.start}:${trigger.query}` : '';
  const found = cursor && cursor.scope === scope ? suggestions.findIndex((item) => item.key === cursor.key) : -1;
  const activeIndex = Math.max(0, found);

  const track = useCallback((nextText: string, nextSelection: TextRange, typed: boolean): void => {
    const next = nextSelection.start === nextSelection.end ? detectTrigger(nextText, nextSelection.start) : null;
    setTracked((previous) => {
      if (!next) return null;
      if (previous && previous.kind === next.kind && previous.start === next.range.start) return previous;
      return typed ? { kind: next.kind, start: next.range.start, dismissed: false } : null;
    });
  }, []);

  const dismiss = useCallback((): void => {
    setTracked((previous) => (previous && !previous.dismissed ? { ...previous, dismissed: true } : previous));
  }, []);

  const activate = (index: number): void => {
    const target = suggestions[index];
    if (target) setCursor({ scope, key: target.key });
  };

  const move = (delta: 1 | -1): void => {
    if (suggestions.length === 0) return;
    activate((activeIndex + delta + suggestions.length) % suggestions.length);
  };

  return {
    open,
    trigger,
    suggestions,
    activeIndex,
    files: fileStatus,
    refreshing: mention !== null && fileStatus === 'ready' && !fresh,
    error: failed ? files.error : undefined,
    track,
    dismiss,
    move,
    activate,
    retry: files.reload,
  };
}
