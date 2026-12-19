import { BookOpen, Copy, ExternalLink, PackageCheck, Plug, Puzzle, RefreshCw, Search, ShieldCheck, Sparkles } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { ExtensionsSection } from '@/features/settings/section-extensions';
import { McpSection } from '@/features/settings/section-mcp';
import { ProjectScope } from '@/features/settings/section-layout';
import {
  fetchMcpRegistry,
  fetchMarketplaceRegistry,
  searchMarketplace,
  type MarketplaceFilter,
  type MarketplacePackage,
  type MarketplaceRegistry,
} from '@/features/extensions/marketplace-registry';
import { useAppStore } from '@/state/app-store';
import { openBrowser } from '@/features/browser/browser-store';
import { Button, IconButton } from '@/ui/button';
import { SearchInput } from '@/ui/field';
import { ErrorState, LoadingState } from '@/ui/states';
import { tabIDs, Tabs, type TabItem } from '@/ui/tabs';
import '@/features/extensions/extensions-hub.css';

type HubTab = 'marketplace' | 'installed' | 'mcp';
const PAGE_SIZE = 18;

const TABS: readonly TabItem<HubTab>[] = [
  { id: 'marketplace', label: 'Marketplace', icon: <Puzzle /> },
  { id: 'installed', label: 'Compétences installées', icon: <BookOpen /> },
  { id: 'mcp', label: 'Serveurs MCP', icon: <Plug /> },
];

const FILTERS: readonly { value: MarketplaceFilter; label: string }[] = [
  { value: 'all', label: 'Tout' },
  { value: 'skill', label: 'Skills' },
  { value: 'skill-pack', label: 'Packs' },
  { value: 'agent', label: 'Agents' },
  { value: 'command', label: 'Commandes' },
  { value: 'mcp', label: 'MCP' },
];

const TYPE_LABELS: Record<MarketplacePackage['type'], string> = {
  skill: 'Skill',
  'skill-pack': 'Pack de skills',
  agent: 'Agent',
  command: 'Commande',
  mcp: 'Serveur MCP',
};

function safeInstallCommand(name: string): string | null {
  return /^[a-z0-9][a-z0-9._/@+-]{0,100}$/i.test(name) ? `ocm install ${name}` : null;
}

function PackageCard({ entry, onOpen, onCopy, onManageMcp }: {
  entry: MarketplacePackage;
  onOpen: (url: string) => void;
  onCopy: (text: string) => void;
  onManageMcp: () => void;
}) {
  const command = entry.type === 'mcp' ? null : safeInstallCommand(entry.name);
  return (
    <article className="marketplace-card">
      <div className="marketplace-card-top">
        <span className="marketplace-type">{TYPE_LABELS[entry.type]}</span>
        {entry.version ? <span className="marketplace-version">v{entry.version}</span> : null}
      </div>
      <h3 title={entry.name}>{entry.name}</h3>
      <p className="marketplace-description">{entry.description}</p>
      <div className="marketplace-meta">
        {entry.author ? <span>par {entry.author}</span> : null}
        {entry.license ? <span>{entry.license}</span> : null}
      </div>
      {entry.tags.length ? (
        <ul className="marketplace-tags" aria-label="Mots-clés">
          {entry.tags.slice(0, 5).map((tag) => <li key={tag}>{tag}</li>)}
          {entry.tags.length > 5 ? <li>+{entry.tags.length - 5}</li> : null}
        </ul>
      ) : <div className="marketplace-tags marketplace-tags-empty" aria-hidden="true" />}
      <div className="marketplace-card-actions">
        {entry.type === 'mcp' ? <Button size="sm" icon={<Plug />} onClick={onManageMcp}>Configurer dans Lutin</Button> : null}
        {entry.repo ? <Button size="sm" icon={<ExternalLink />} onClick={() => onOpen(entry.repo!)}>Voir la source</Button> : null}
        {command ? <IconButton label={`Copier la commande d’installation de ${entry.name}`} size="sm" onClick={() => onCopy(command)}><Copy /></IconButton> : null}
      </div>
    </article>
  );
}

export function ExtensionsHub() {
  const [tab, setTab] = useState<HubTab>('marketplace');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<MarketplaceFilter>('all');
  const [registry, setRegistry] = useState<MarketplaceRegistry | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [error, setError] = useState('');
  const [reloadID, setReloadID] = useState(0);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const reportError = useAppStore((state) => state.reportError);
  const toast = useAppStore((state) => state.toast);
  const ids = tabIDs('extensions-hub', tab);

  useEffect(() => {
    const controller = new AbortController();
    setStatus('loading');
    setError('');
    void fetchMarketplaceRegistry(AbortSignal.any([controller.signal, AbortSignal.timeout(12000)])).then((result) => {
      setRegistry(result);
      setStatus('ready');
    }).catch((reason: unknown) => {
      if (controller.signal.aborted) return;
      setError(reason instanceof Error ? reason.message : String(reason));
      setStatus('error');
    });
    return () => controller.abort();
  }, [reloadID]);

  const [mcp, setMcp] = useState<MarketplacePackage[]>([]);
  const [mcpState, setMcpState] = useState('');
  useEffect(() => {
    setMcp([]);
    setMcpState('');
    if (tab !== 'marketplace' || (filter !== 'all' && filter !== 'mcp')) return;
    const controller = new AbortController();
    setMcpState('Recherche MCP…');
    const timer = setTimeout(() => {
      void fetchMcpRegistry(query, AbortSignal.any([controller.signal, AbortSignal.timeout(12000)]))
        .then((items) => {
          if (controller.signal.aborted) return;
          setMcp(items);
          setMcpState('');
        }).catch(() => {
          if (!controller.signal.aborted) setMcpState('Registre MCP indisponible. Actualisez pour réessayer.');
        });
    }, 420);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [tab, filter, query, reloadID]);

  const results = useMemo(
    () => {
      const entries = [...(registry?.packages ?? []), ...mcp];
      const unique = new Map(entries.map((item) => [item.type + '/' + item.name.toLowerCase(), item]));
      return searchMarketplace([...unique.values()], query, filter);
    },
    [registry, mcp, query, filter],
  );
  useEffect(() => setVisibleCount(PAGE_SIZE), [query, filter]);

  const openSource = (url: string): void => {
    try {
      openBrowser(url);
    } catch (reason) {
      reportError('Impossible d’ouvrir le navigateur intégré', reason);
    }
  };

  const copy = (text: string): void => {
    void navigator.clipboard.writeText(text).then(
      () => toast('ok', 'Commande copiée', 'Colle-la dans le terminal quand tu es prêt à installer ce paquet.'),
      (reason: unknown) => reportError('Copie impossible', reason),
    );
  };

  return (
    <div className="extensions-hub scroll-y">
      <header className="extensions-hub-head">
        <div className="extensions-hub-kicker"><Sparkles aria-hidden="true" /> ESPACE DE TRAVAIL</div>
        <h1>Extensions & intégrations</h1>
        <p>Explore les outils de la communauté, vérifie ce qui est installé et gère tes serveurs MCP.</p>
        <ProjectScope />
      </header>

      <div className="extensions-hub-tabs">
        <Tabs items={TABS} value={tab} onChange={setTab} label="Sections des extensions" idPrefix="extensions-hub" />
      </div>

      <div id={ids.panel} className="extensions-hub-content" role="tabpanel" aria-labelledby={ids.tab}>
        {tab === 'marketplace' ? (
          <>
            <section className="marketplace-search-panel" aria-label="Recherche Marketplace">
              <div className="marketplace-search-intro">
                <span className="marketplace-live"><span aria-hidden="true" /> Catalogue communautaire et registre MCP</span>
                <h2>Trouve l’outil qu’il te faut</h2>
                <p>Les filtres Tout et MCP envoient la recherche au registre public MCP. Les autres filtres consultent le catalogue localement.</p>
              </div>
              <SearchInput
                className="marketplace-search-input"
                value={query}
                onChange={setQuery}
                label="Rechercher dans le Marketplace"
                placeholder="Blender, navigateur, MCP GitHub…"
                autoFocus
              />
              <div className="marketplace-filter-row" role="group" aria-label="Filtrer par type">
                {FILTERS.map((item) => (
                  <button
                    key={item.value}
                    type="button"
                    className="marketplace-filter"
                    aria-pressed={filter === item.value}
                    onClick={() => setFilter(item.value)}
                  >{item.label}</button>
                ))}
                <span className="grow" />
                {status === 'ready' ? <span className="marketplace-count" aria-live="polite">{results.length} résultat{results.length === 1 ? '' : 's'}{registry?.updated ? ` · mis à jour ${registry.updated}` : ''}</span> : null}
                <IconButton label="Actualiser le catalogue" size="sm" disabled={status === 'loading'} onClick={() => setReloadID((value) => value + 1)}><RefreshCw /></IconButton>
              </div>
            </section>

            {mcpState && <p role="status">{mcpState}</p>}
            {status === 'loading' ? <LoadingState label="Connexion au registre Marketplace…" /> : null}
            {status === 'error' ? <ErrorState title="Catalogue communautaire indisponible" message={error} onRetry={() => setReloadID((value) => value + 1)} /> : null}

            {status === 'ready' && !mcpState && results.length === 0 ? (
              <section className="marketplace-empty" role="status">
                <span className="marketplace-empty-icon"><Search aria-hidden="true" /></span>
                <h2>Aucun résultat pour « {query.trim()} »</h2>
                <p>La recherche a bien interrogé le registre, mais aucun paquet ne correspond à ce terme. Essaie un autre mot-clé ou élargis le filtre de type.</p>
                <Button size="sm" onClick={() => { setQuery(''); setFilter('all'); }}>Effacer la recherche</Button>
              </section>
            ) : null}

            {results.length > 0 ? (
              <>
                <div className="marketplace-grid">
                  {results.slice(0, visibleCount).map((entry) => (
                    <PackageCard key={entry.type + '/' + entry.name} entry={entry} onOpen={openSource} onCopy={copy} onManageMcp={() => setTab('mcp')} />
                  ))}
                </div>
                {visibleCount < results.length ? (
                  <Button className="marketplace-more" onClick={() => setVisibleCount((value) => value + PAGE_SIZE)}>
                    Afficher {Math.min(PAGE_SIZE, results.length - visibleCount)} autres résultats
                  </Button>
                ) : null}
              </>
            ) : null}

            <div className="marketplace-footer">
              <div className="marketplace-safety"><ShieldCheck aria-hidden="true" /><span>Les paquets communautaires ne sont pas audités par Lutin. Ouvre leur source et examine leurs permissions avant de les utiliser.</span></div>
              <p><PackageCheck aria-hidden="true" /> La commande <code>ocm install</code> est copiée dans le presse-papiers; Lutin ne lance aucune installation à ta place.</p>
            </div>
          </>
        ) : tab === 'installed' ? (
          <ExtensionsSection />
        ) : (
          <McpSection />
        )}
      </div>
    </div>
  );
}
