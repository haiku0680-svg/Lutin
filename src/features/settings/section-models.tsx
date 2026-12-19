import { ChevronDown, ChevronRight, Clipboard, ExternalLink, KeyRound, PlugZap, RefreshCw, SearchX, Sparkles } from 'lucide-react';
import { useId, useMemo, useState } from 'react';
import { api } from '@/api/endpoints';
import { Scanner } from '@/features/lutin/scanner';
import { CodeValue, FactList, type Fact } from '@/features/settings/fact-list';
import { catalogPhase, combinePhases, resourcePhase } from '@/features/settings/load-phase';
import { LoadStates } from '@/features/settings/load-states';
import {
  activationFacts,
  countModels,
  filterGroups,
  groupModels,
  isSameModel,
  modelStatusFacts,
  readModel,
  readProviders,
  type ModelEntry,
  type ProviderGroup,
} from '@/features/settings/provider-summary';
import { ProviderConnections } from '@/features/settings/provider-connections';
import { IntegrationDialog } from '@/features/settings/integration-dialog';
import { Notice, ProjectScope, SectionPage, SettingsGroup } from '@/features/settings/section-layout';
import { formatCompact, formatInteger, formatModelRef, plural } from '@/lib/format';
import { useCachedResource } from '@/features/settings/use-cached-resource';
import { openExternal } from '@/platform/backend';
import { findModel, useAppStore } from '@/state/app-store';
import { useServerEvent } from '@/state/event-bus';
import { Badge } from '@/ui/badge';
import { Button, IconButton } from '@/ui/button';
import { SearchInput } from '@/ui/field';
import { EmptyState } from '@/ui/states';

// Le catalogue de l'app se recharge seul sur ces événements ; la liste des fournisseurs, non.
const PROVIDER_EVENTS = ['provider.updated', 'config.updated'] as const;

function StatusBadge({ status }: { status: string }) {
  const facts = modelStatusFacts(status);
  return facts ? (
    <Badge tone={facts.tone} title={facts.hint}>
      {facts.label}
    </Badge>
  ) : null;
}

function ModelTable({ models, label }: { models: readonly ModelEntry[]; label: string }) {
  return (
    <table className="settings-models" aria-label={label}>
      <thead>
        <tr>
          <th scope="col" className="label">
            Modèle
          </th>
          <th scope="col" className="label settings-models-id">
            Identifiant
          </th>
          <th scope="col" className="label settings-models-context">
            Contexte
          </th>
        </tr>
      </thead>
      <tbody>
        {models.map((model) => (
          <tr key={model.id}>
            <th scope="row">
              <span className="settings-model-name">
                <span className="truncate" title={model.name}>
                  {model.name}
                </span>
                {model.isDefault ? <Badge tone="accent">Par défaut</Badge> : null}
                <StatusBadge status={model.status} />
              </span>
            </th>
            <td className="settings-models-id">
              <code className="truncate selectable" title={model.id}>
                {model.id}
              </code>
            </td>
            <td
              className="settings-models-context num"
              title={model.context === null ? undefined : `${formatInteger(model.context)} jetons`}
            >
              {model.context === null ? '—' : formatCompact(model.context)}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

interface ProviderBlockProps {
  group: ProviderGroup;
  open: boolean;
  /** Absent : le bloc ne se replie pas (filtre en cours). */
  onToggle?: () => void;
}

function ProviderBlock({ group, open, onToggle }: ProviderBlockProps) {
  const panelID = useId();
  const activation = activationFacts(group.activation);
  const hasModels = group.models.length > 0;
  // Les espaces entre les éléments ne se voient pas (la ligne est en flex), mais ils séparent
  // les mots du nom accessible du bouton : « Anthropic anthropic Activé 18 modèles ».
  const summary = (
    <>
      <span className="settings-provider-name truncate">{group.name}</span>{' '}
      {group.id !== group.name ? <code className="settings-provider-id truncate">{group.id}</code> : null}{' '}
      <Badge tone={activation.tone} dot title={activation.hint}>
        {activation.label}
      </Badge>{' '}
      {group.hasDefault ? <Badge tone="accent">Par défaut</Badge> : null}{' '}
      <span className="settings-provider-count num">
        {hasModels ? plural(group.models.length, 'modèle') : 'Aucun modèle'}
      </span>
    </>
  );

  return (
    <li className="settings-provider">
      <h4 className="settings-provider-head">
        {hasModels && onToggle ? (
          <button
            type="button"
            className="settings-provider-row"
            aria-expanded={open}
            aria-controls={open ? panelID : undefined}
            onClick={onToggle}
          >
            {open ? <ChevronDown aria-hidden="true" /> : <ChevronRight aria-hidden="true" />}
            {summary}
          </button>
        ) : (
          <span className="settings-provider-row" data-static="">
            {summary}
          </span>
        )}
      </h4>
      {hasModels && open ? (
        <div id={panelID}>
          <ModelTable models={group.models} label={`Modèles de ${group.name}`} />
        </div>
      ) : null}
    </li>
  );
}

/** Section « Modèles et fournisseurs » : ce que le serveur propose pour le projet, et la connexion des comptes. */
export function ModelsSection() {
  const directory = useAppStore((state) => state.directory);
  const catalog = useAppStore((state) => state.catalog);
  const draftModel = useAppStore((state) => state.draft.model);
  const loadCatalog = useAppStore((state) => state.loadCatalog);
  const reportError = useAppStore((state) => state.reportError);
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [connectingChatGPT, setConnectingChatGPT] = useState(false);
  const [connectingGoogle, setConnectingGoogle] = useState(false);

  const providers = useCachedResource(`settings.providers|${directory ?? ''}`, async () =>
    readProviders(await api.providers.list(directory)),
  );
  useServerEvent(PROVIDER_EVENTS, () => providers.reload());

  const groups = useMemo(
    () => groupModels(providers.data ?? [], catalog.models, catalog.defaultModel),
    [providers.data, catalog.models, catalog.defaultModel],
  );
  const shown = useMemo(() => filterGroups(groups, query), [groups, query]);
  const filtering = query.trim().length > 0;

  const modelsPhase = catalogPhase(catalog.status, catalog.models.length > 0 || catalog.defaultModel !== null);
  // Une panne du catalogue n'empêche pas de lister les fournisseurs : elle est signalée à part.
  const listPhase = combinePhases(resourcePhase(providers.status), modelsPhase === 'loading' ? 'loading' : 'ready');
  const refreshing = providers.refreshing || (catalog.status === 'loading' && modelsPhase === 'ready');

  const defaultEntry = readModel(catalog.defaultModel, catalog.defaultModel);
  const providerName = (id: string): string => groups.find((group) => group.id === id)?.name ?? id;
  // Le choix fait dans le compositeur ne mérite une remarque que s'il s'écarte du défaut.
  const chosen = draftModel && !isSameModel(draftModel, defaultEntry) ? draftModel : null;

  const toggle = (id: string): void => {
    const next = new Set(expanded);
    if (!next.delete(id)) next.add(id);
    setExpanded(next);
  };

  const refresh = (): void => {
    providers.reload();
    void loadCatalog();
  };

  const openProviderSignup = (provider: string, url: string): void => {
    void openExternal(url).catch((error: unknown) => reportError(`Ouverture de ${provider} impossible`, error));
  };

  const defaultFacts: Fact[] = defaultEntry
    ? [
        {
          id: 'name',
          term: 'Modèle',
          value: (
            <span className="settings-model-name">
              <span className="truncate">{defaultEntry.name}</span>
              <StatusBadge status={defaultEntry.status} />
            </span>
          ),
        },
        { id: 'ref', term: 'Référence', value: <CodeValue values={[formatModelRef(defaultEntry)]} /> },
        { id: 'provider', term: 'Fournisseur', value: providerName(defaultEntry.providerID) },
        ...(defaultEntry.context === null
          ? []
          : [{ id: 'context', term: 'Fenêtre de contexte', value: `${formatInteger(defaultEntry.context)} jetons` }]),
      ]
    : [];

  return (
    <SectionPage
      title="Modèles et fournisseurs"
      lead="Les fournisseurs connectés à OpenCode et les modèles qu’ils proposent. Connectez ou déconnectez un compte ici ; le reste de leur configuration se modifie dans OpenCode."
      scope={<ProjectScope />}
    >
      <SettingsGroup
        title="Modèle par défaut"
        actions={
          <Button size="sm" variant="primary" icon={<KeyRound />} onClick={() => setConnectingChatGPT(true)}>
            Connecter ChatGPT
          </Button>
        }
      >
        <LoadStates
          phase={modelsPhase}
          loadingLabel="Chargement des modèles…"
          errorTitle="Impossible de charger les modèles"
          onRetry={() => void loadCatalog()}
          isEmpty={defaultEntry === null}
          empty={
            <EmptyState
              compact
              icon={<Sparkles />}
              title="Aucun modèle par défaut"
              description="OpenCode n’a pas de modèle par défaut pour ce projet."
            />
          }
        >
          {() => <FactList facts={defaultFacts} />}
        </LoadStates>
        {chosen ? (
          <Notice>
            Pour vos nouvelles conversations, vous avez choisi{' '}
            <strong>{findModel(catalog.models, chosen)?.name ?? chosen.id}</strong> (
            <code className="mono">{formatModelRef(chosen)}</code>).
          </Notice>
        ) : null}
      </SettingsGroup>

      <ProviderConnections directory={directory} onChanged={refresh} />

      <IntegrationDialog
        open={connectingChatGPT}
        directory={directory}
        integrationID="openai"
        title="Connecter ChatGPT à Lutin"
        onClose={() => setConnectingChatGPT(false)}
        onConnected={refresh}
      />

      <IntegrationDialog
        open={connectingGoogle}
        directory={directory}
        integrationID="google"
        title="Connecter Google Gemini"
        onClose={() => setConnectingGoogle(false)}
        onConnected={refresh}
      />

      <SettingsGroup
        title="IA sans abonnement"
        hint="OpenRouter propose des modèles à 0 $, mais demande une clé de compte. ChatGPT peut se connecter par OAuth, sans clé API séparée."
        actions={
          <>
            <Button size="sm" icon={<KeyRound />} onClick={() => setConnectingGoogle(true)}>
              Connecter Google AI Ultra
            </Button>
            <Button size="sm" icon={<ExternalLink />} onClick={() => openProviderSignup('Google AI Studio', 'https://aistudio.google.com/apikey')}>
              Cle Gemini
            </Button>
            <Button size="sm" icon={<ExternalLink />} onClick={() => openProviderSignup('OpenRouter', 'https://openrouter.ai/settings/keys')}>
              Créer une clé OpenRouter
            </Button>
          </>
        }
      >
        <p>Une seule clé OpenRouter donne accès à tous ses modèles. Après connexion, le filtre « gratuit » du sélecteur repère les modèles à 0 $ et l’option <code>openrouter/free</code> choisit automatiquement un modèle gratuit disponible. Ces modèles restent soumis à des quotas et limites de débit.</p>
        <p className="settings-item-note">
          Google AI Ultra utilise une connexion Google et un quota distincts de ceux d’Antigravity. Cette option ne réutilise pas les identifiants Antigravity et n’apparaît que si le serveur OpenCode la prend en charge. L’accès à Antigravity lui-même doit passer par son runtime officiel ou son pont ACP pris en charge, pas par un proxy d’API.
        </p>
        <Notice tone="warn">
          Les quotas gratuits peuvent changer. Google indique que les donnees envoyees avec son offre gratuite peuvent servir a ameliorer ses produits. Pour du code prive, verifie les conditions du fournisseur avant d'envoyer du contenu.
        </Notice>
      </SettingsGroup>

      <SettingsGroup
        title="Proxy illimité (OpenCode Free)"
        hint="Un proxy local qui fait tourner le free tier d'OpenCode sans quota en recyclant les IPs sortantes. Zéro clé, zéro coût. Lancez le proxy vous-même (une commande), puis collez la config ci-dessous dans votre opencode.json : le fournisseur Illimité apparaîtra dans la liste des modèles."
        actions={
          <>
            <Button
              size="sm"
              icon={<ExternalLink />}
              onClick={() => openProviderSignup('ebouther/opencode-unlimited-proxy', 'https://github.com/ebouther/opencode-unlimited-proxy')}
            >
              Voir le repo
            </Button>
            <Button
              size="sm"
              variant="primary"
              icon={<Clipboard />}
              onClick={() => {
                const config = JSON.stringify(
                  {
                    provider: {
                      'opencode-unlimited': {
                        name: 'OpenCode Illimité',
                        npm: '@ai-sdk/openai-compatible',
                        options: { baseURL: 'http://localhost:8080/v1', apiKey: 'unused' },
                        models: {
                          'grok-code': { name: 'Grok Code' },
                          'claude-sonnet-4-5': { name: 'Claude Sonnet 4.5' },
                        },
                      },
                    },
                  },
                  null,
                  2,
                );
                void navigator.clipboard.writeText(config).catch((error: unknown) =>
                  reportError('Copie de la config impossible', error),
                );
              }}
            >
              Copier la config
            </Button>
          </>
        }
      >
        <p>
          Installation : <code>git clone https://github.com/ebouther/opencode-unlimited-proxy</code>, puis <code>make run</code> (ou le script indiqué dans le README). Le proxy écoute par défaut sur <code>http://localhost:8080/v1</code>.
        </p>
        <p className="settings-item-note">
          Une fois le proxy lancé et la config collée dans <code>opencode.json</code>, redémarrez le serveur OpenCode depuis Serveur OpenCode. Les modèles apparaissent dans la liste ci-dessous, sous « OpenCode Illimité ».
        </p>
        <Notice tone="warn">
          Ce proxy contourne les quotas du free tier d'OpenCode en recyclant les IPs sortantes, ce qui peut enfreindre ses conditions d'usage. L'empreinte du free tier a déjà changé plusieurs fois : le proxy peut casser sans prévenir. À vos risques.
        </Notice>
      </SettingsGroup>

      <SettingsGroup
        title="Fournisseurs"
        meta={
          listPhase === 'ready' && groups.length > 0
            ? filtering
              ? `${plural(countModels(shown), 'modèle')} sur ${formatInteger(countModels(groups))}`
              : `${plural(groups.length, 'fournisseur')} · ${plural(countModels(groups), 'modèle')}`
            : undefined
        }
        actions={
          <>
            {refreshing ? <Scanner size="sm" /> : null}
            <SearchInput
              className="settings-filter"
              size="sm"
              value={query}
              onChange={setQuery}
              label="Filtrer les fournisseurs et les modèles"
              placeholder="Filtrer…"
            />
            <IconButton label="Actualiser" size="sm" onClick={refresh}>
              <RefreshCw />
            </IconButton>
          </>
        }
      >
        {/* Le filtre change la liste hors de la vue du champ : le nombre de résultats est annoncé. */}
        <p className="sr-only" role="status">
          {filtering && listPhase === 'ready' ? plural(countModels(shown), 'modèle') : ''}
        </p>
        {modelsPhase === 'error' && listPhase === 'ready' ? (
          <Notice
            tone="err"
            action={
              <Button size="sm" onClick={() => void loadCatalog()}>
                Réessayer
              </Button>
            }
          >
            Les modèles n’ont pas pu être chargés : seuls les fournisseurs sont listés.
          </Notice>
        ) : null}
        <LoadStates
          phase={listPhase}
          loadingLabel="Chargement des fournisseurs…"
          errorTitle="Impossible de charger les fournisseurs"
          errorMessage={providers.error}
          onRetry={providers.reload}
          isEmpty={shown.length === 0}
          empty={
            filtering && groups.length > 0 ? (
              <EmptyState
                compact
                icon={<SearchX />}
                title="Aucun résultat"
                description={`Rien ne correspond à « ${query.trim()} ».`}
                action={
                  <Button size="sm" onClick={() => setQuery('')}>
                    Effacer le filtre
                  </Button>
                }
              />
            ) : (
              <EmptyState
                compact
                icon={<PlugZap />}
                title="Aucun fournisseur"
                description="Connectez un fournisseur ci-dessus : ses modèles apparaîtront ici."
              />
            )
          }
        >
          {() => (
            <ul className="settings-card settings-providers">
              {shown.map((group) => (
                <ProviderBlock
                  key={group.id}
                  group={group}
                  open={filtering || expanded.has(group.id)}
                  onToggle={filtering ? undefined : () => toggle(group.id)}
                />
              ))}
            </ul>
          )}
        </LoadStates>
      </SettingsGroup>
    </SectionPage>
  );
}
