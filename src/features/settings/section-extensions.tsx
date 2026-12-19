import { BookOpen, Bot, SquareSlash } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import { api } from '@/api/endpoints';
import {
  filterEntries,
  readAgents,
  readCommands,
  readSkills,
  type AgentEntry,
  type CatalogEntry,
  type SkillEntry,
} from '@/features/settings/catalog-lists';
import { ClampedText } from '@/features/settings/clamped-text';
import { catalogPhase, resourcePhase, type LoadPhase } from '@/features/settings/load-phase';
import { LoadStates } from '@/features/settings/load-states';
import { ProjectScope, SectionPage, SettingsGroup } from '@/features/settings/section-layout';
import { formatInteger, plural } from '@/lib/format';
import { shortenPath } from '@/lib/path';
import { useCachedResource } from '@/features/settings/use-cached-resource';
import { useAppStore } from '@/state/app-store';
import { useServerEvent } from '@/state/event-bus';
import { Badge, Kbd } from '@/ui/badge';
import { SearchInput } from '@/ui/field';
import { EmptyState } from '@/ui/states';

// Le serveur annonce un changement de compétences par un événement que le flux de l'app ne
// connaît pas encore ; elles vivent dans la configuration, dont le changement, lui, est annoncé.
const SKILL_EVENTS = ['config.updated'] as const;

/** Les mots d'une liste dans ses différents états. */
interface EntryWords {
  /** « Chargement des agents… » */
  loading: string;
  /** « Impossible de charger les agents » */
  error: string;
  /** « Aucun agent » */
  emptyTitle: string;
  emptyDescription: string;
  /** Fin de phrase d'un filtre sans résultat : « parmi les agents ». */
  among: string;
}

interface EntryGroupProps<T extends CatalogEntry> {
  title: string;
  hint: ReactNode;
  words: EntryWords;
  icon: ReactNode;
  phase: LoadPhase;
  errorMessage?: string;
  onRetry: () => void;
  all: readonly T[];
  shown: readonly T[];
  query: string;
  children: (entry: T) => ReactNode;
}

/** Un des trois groupes de la section : son titre, son compteur, ses états, puis sa liste. */
function EntryGroup<T extends CatalogEntry>({
  title,
  hint,
  words,
  icon,
  phase,
  errorMessage,
  onRetry,
  all,
  shown,
  query,
  children,
}: EntryGroupProps<T>) {
  const count =
    shown.length === all.length
      ? formatInteger(all.length)
      : `${formatInteger(shown.length)} sur ${formatInteger(all.length)}`;

  return (
    <SettingsGroup title={title} meta={phase === 'ready' && all.length > 0 ? count : undefined} hint={hint}>
      <LoadStates
        phase={phase}
        loadingLabel={words.loading}
        errorTitle={words.error}
        errorMessage={errorMessage}
        onRetry={onRetry}
        isEmpty={all.length === 0}
        empty={<EmptyState compact icon={icon} title={words.emptyTitle} description={words.emptyDescription} />}
      >
        {() =>
          shown.length > 0 ? (
            <ul className="settings-card settings-list">{shown.map((entry) => children(entry))}</ul>
          ) : (
            <p className="settings-card settings-nomatch">
              Rien ne correspond à « {query.trim()} » {words.among}.
            </p>
          )
        }
      </LoadStates>
    </SettingsGroup>
  );
}

const AGENT_WORDS: EntryWords = {
  loading: 'Chargement des agents…',
  error: 'Impossible de charger les agents',
  emptyTitle: 'Aucun agent',
  emptyDescription: 'OpenCode ne propose aucun agent pour ce projet.',
  among: 'parmi les agents',
};

const COMMAND_WORDS: EntryWords = {
  loading: 'Chargement des commandes…',
  error: 'Impossible de charger les commandes',
  emptyTitle: 'Aucune commande',
  emptyDescription: 'Aucune commande n’est déclarée pour ce projet.',
  among: 'parmi les commandes',
};

const SKILL_WORDS: EntryWords = {
  loading: 'Chargement des compétences…',
  error: 'Impossible de charger les compétences',
  emptyTitle: 'Aucune compétence',
  emptyDescription: 'Aucune compétence n’est installée pour ce projet.',
  among: 'parmi les compétences',
};

function AgentItem({ agent }: { agent: AgentEntry }) {
  return (
    <li className="settings-item">
      <div className="settings-item-head">
        {/* La couleur vient de la configuration ; elle a été vérifiée à la lecture. */}
        <span
          className="settings-swatch"
          style={agent.color ? { background: agent.color } : undefined}
          aria-hidden="true"
        />
        <span className="settings-item-name truncate" title={agent.name}>
          {agent.name}
        </span>
        {agent.model ? (
          <code className="settings-item-meta truncate" title={`Modèle imposé : ${agent.model}`}>
            {agent.model}
          </code>
        ) : null}
      </div>
      {agent.description ? <ClampedText text={agent.description} /> : null}
    </li>
  );
}

function CommandItem({ command }: { command: CatalogEntry }) {
  return (
    <li className="settings-item">
      <div className="settings-item-head">
        <code className="settings-item-name truncate" data-code="" title={`/${command.name}`}>
          <span aria-hidden="true">/</span>
          {command.name}
        </code>
      </div>
      {command.description ? <ClampedText text={command.description} /> : null}
    </li>
  );
}

function SkillItem({ skill }: { skill: SkillEntry }) {
  return (
    <li className="settings-item">
      <div className="settings-item-head">
        <span className="settings-item-name truncate" title={skill.name}>
          {skill.name}
        </span>
        {skill.builtin ? <Badge title="Compétence livrée avec OpenCode">Intégrée</Badge> : null}
      </div>
      {skill.description ? <ClampedText text={skill.description} /> : null}
      {skill.folder ? (
        <code className="settings-item-path truncate selectable" title={skill.folder}>
          {shortenPath(skill.folder, 72)}
        </code>
      ) : null}
    </li>
  );
}

/** Section « Agents, commandes, compétences » : ce dont l'agent dispose, en lecture seule. */
export function ExtensionsSection() {
  const directory = useAppStore((state) => state.directory);
  const catalog = useAppStore((state) => state.catalog);
  const loadCatalog = useAppStore((state) => state.loadCatalog);
  const [query, setQuery] = useState('');

  const skills = useCachedResource(`settings.skills|${directory ?? ''}`, async () =>
    readSkills(await api.skills.list(directory)),
  );
  useServerEvent(SKILL_EVENTS, () => skills.reload());

  const agents = useMemo(() => readAgents(catalog.agents), [catalog.agents]);
  const commands = useMemo(() => readCommands(catalog.commands), [catalog.commands]);
  const allSkills = skills.data ?? [];
  const phase = catalogPhase(catalog.status, agents.length > 0 || commands.length > 0);
  const retryCatalog = (): void => void loadCatalog();

  const shownAgents = filterEntries(agents, query);
  const shownCommands = filterEntries(commands, query);
  const shownSkills = filterEntries(allSkills, query);
  // Le filtre change trois listes hors de la vue du champ : le nombre de résultats est annoncé.
  const filterSummary =
    query.trim().length > 0
      ? plural(shownAgents.length + shownCommands.length + shownSkills.length, 'résultat')
      : '';

  return (
    <SectionPage
      title="Agents, commandes, compétences"
      lead="Ce dont l’agent dispose dans ce projet. Cette page est en lecture seule : tout se déclare dans la configuration d’OpenCode."
      scope={<ProjectScope />}
    >
      <SearchInput
        className="settings-filter settings-filter-wide"
        value={query}
        onChange={setQuery}
        label="Filtrer les agents, les commandes et les compétences"
        placeholder="Filtrer par nom ou par description…"
      />
      <p className="sr-only" role="status">
        {filterSummary}
      </p>

      <EntryGroup
        title="Agents"
        hint="Le rôle que tient l’agent dans une conversation : ses consignes, ses outils, parfois son modèle."
        words={AGENT_WORDS}
        icon={<Bot />}
        phase={phase}
        onRetry={retryCatalog}
        all={agents}
        shown={shownAgents}
        query={query}
      >
        {(agent) => <AgentItem key={agent.id} agent={agent} />}
      </EntryGroup>

      <EntryGroup
        title="Commandes"
        hint={
          <>
            Des demandes toutes prêtes. Tapez <Kbd keys="/" /> au début d’un message pour en lancer une.
          </>
        }
        words={COMMAND_WORDS}
        icon={<SquareSlash />}
        phase={phase}
        onRetry={retryCatalog}
        all={commands}
        shown={shownCommands}
        query={query}
      >
        {(command) => <CommandItem key={command.id} command={command} />}
      </EntryGroup>

      <EntryGroup
        title="Compétences"
        hint="Des modes d’emploi que l’agent charge quand la tâche s’y prête."
        words={SKILL_WORDS}
        icon={<BookOpen />}
        phase={resourcePhase(skills.status)}
        errorMessage={skills.error}
        onRetry={skills.reload}
        all={allSkills}
        shown={shownSkills}
        query={query}
      >
        {(skill) => <SkillItem key={skill.id} skill={skill} />}
      </EntryGroup>
    </SectionPage>
  );
}
