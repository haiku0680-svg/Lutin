export const MARKETPLACE_REGISTRY_URL =
  'https://raw.githubusercontent.com/kabirprokk/opencode-registry/main/registry.json';

export const MARKETPLACE_TYPES = ['all', 'skill', 'skill-pack', 'agent', 'command', 'mcp'] as const;
export type MarketplaceType = (typeof MARKETPLACE_TYPES)[number];
export type MarketplaceFilter = 'all' | Exclude<MarketplaceType, 'all'>;

export interface MarketplacePackage {
  name: string;
  type: Exclude<MarketplaceType, 'all'>;
  description: string;
  author: string | null;
  repo: string | null;
  path: string | null;
  install: string | null;
  tags: string[];
  license: string | null;
  version: string | null;
}

export interface MarketplaceRegistry {
  packages: MarketplacePackage[];
  updated: string | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function optionalText(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function readPackage(value: unknown): MarketplacePackage | null {
  if (!isRecord(value) || typeof value.name !== 'string' || typeof value.type !== 'string') return null;
  const type = value.type;
  if (!MARKETPLACE_TYPES.includes(type as MarketplaceType) || type === 'all') return null;
  const tags = Array.isArray(value.tags)
    ? value.tags.filter((tag): tag is string => typeof tag === 'string').slice(0, 20)
    : [];
  return {
    name: value.name.trim(),
    type: type as Exclude<MarketplaceType, 'all'>,
    description: optionalText(value.description) ?? 'Aucune description fournie.',
    author: optionalText(value.author),
    repo: safeRepositoryUrl(value.repo),
    path: optionalText(value.path),
    install: optionalText(value.install),
    tags,
    license: optionalText(value.license),
    version: optionalText(value.version),
  };
}

export function safeRepositoryUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || !url.hostname || url.username || url.password) return null;
    return url.href;
  } catch {
    return null;
  }
}

export function parseMarketplaceRegistry(value: unknown): MarketplaceRegistry {
  if (!isRecord(value) || !Array.isArray(value.packages)) {
    throw new Error('Le registre Marketplace a un format inattendu.');
  }
  const packages = value.packages.map(readPackage).filter((entry): entry is MarketplacePackage => entry !== null && !!entry.name);
  const unique = new Map<string, MarketplacePackage>();
  for (const entry of packages) if (!unique.has(entry.name.toLowerCase())) unique.set(entry.name.toLowerCase(), entry);
  return { packages: [...unique.values()], updated: optionalText(value.updated) };
}

export async function fetchMarketplaceRegistry(signal?: AbortSignal): Promise<MarketplaceRegistry> {
  const response = await fetch(MARKETPLACE_REGISTRY_URL, {
    headers: { Accept: 'application/json' },
    signal,
  });
  if (!response.ok) throw new Error(`Le registre Marketplace répond ${response.status}.`);
  return parseMarketplaceRegistry(await response.json());
}

function normalized(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase();
}

export function searchMarketplace(
  packages: readonly MarketplacePackage[],
  query: string,
  filter: MarketplaceFilter = 'all',
): MarketplacePackage[] {
  const terms = normalized(query).trim().split(/\s+/).filter(Boolean);
  return packages
    .filter((entry) => filter === 'all' || entry.type === filter)
    .map((entry) => {
      const name = normalized(entry.name);
      const haystack = normalized([entry.name, entry.description, entry.author ?? '', entry.type, ...entry.tags].join(' '));
      const matches = terms.length === 0 || terms.every((term) => haystack.includes(term));
      const rank = terms.length === 0 ? 0 : terms.reduce((score, term) =>
        score + (name === term ? 10 : name.startsWith(term) ? 5 : name.includes(term) ? 3 : 0), 0);
      return { entry, matches, rank };
    })
    .filter((result) => result.matches)
    .sort((a, b) => b.rank - a.rank || a.entry.name.localeCompare(b.entry.name))
    .map((result) => result.entry);
}

export async function fetchMcpRegistry(query: string, signal: AbortSignal): Promise<MarketplacePackage[]> {
  const url = new URL('https://registry.modelcontextprotocol.io/v0.1/servers');
  url.searchParams.set('limit', '50');
  url.searchParams.set('version', 'latest');
  if (query.trim()) url.searchParams.set('search', query.trim());
  const response = await fetch(url, { signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
  if (!response.ok) throw new Error('Registre MCP indisponible (HTTP ' + response.status + ')');
  const data: unknown = await response.json();
  if (!isRecord(data) || !Array.isArray(data.servers)) throw new Error('Catalogue MCP invalide.');
  const packages = data.servers.flatMap((row: unknown) => {
    if (!isRecord(row) || !isRecord(row.server)) return [];
    const meta = isRecord(row._meta) && row._meta['io.modelcontextprotocol.registry/official'];
    if (!isRecord(meta) || meta.status !== 'active' || meta.isLatest === false) return [];
    const server = row.server;
    const repo = isRecord(server.repository) ? safeRepositoryUrl(server.repository.url) : null;
    return [{ name: server.name, type: 'mcp', version: server.version, description: server.description,
      repo: repo ?? safeRepositoryUrl(server.websiteUrl), tags: ['MCP', server.title] }];
  });
  return parseMarketplaceRegistry({ packages }).packages;
}
