import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  fetchMcpRegistry,
  fetchMarketplaceRegistry,
  MARKETPLACE_REGISTRY_URL,
  parseMarketplaceRegistry,
  safeRepositoryUrl,
  searchMarketplace,
} from '@/features/extensions/marketplace-registry';

afterEach(() => vi.unstubAllGlobals());

const registry = parseMarketplaceRegistry({
  updated: '2026-12-11',
  packages: [
    { name: 'blender-tools', type: 'skill', description: 'Créer des scènes 3D dans Blender', author: 'A', repo: 'https://github.com/a/blender', tags: ['3D', 'création'], license: 'MIT' },
    { name: 'browser-agent', type: 'agent', description: 'Piloter un navigateur', tags: ['browser', 'web'] },
    { name: 'mcp-blender', type: 'mcp', description: 'MCP serveur Blender', repo: 'javascript:alert(1)' },
    { name: 'bad-entry', type: 'unknown', description: 'Do not show' },
    { name: 'BLENDER-TOOLS', type: 'skill', description: 'Duplicate should be ignored' },
  ],
});

describe('registre Marketplace', () => {
  it('valide la structure, ignore les types inconnus et élimine les doublons', () => {
    expect(registry.packages.map((entry) => entry.name)).toEqual(['blender-tools', 'browser-agent', 'mcp-blender']);
  });

  it('recherche dans les noms, descriptions et tags sans tenir compte des accents', () => {
    expect(searchMarketplace(registry.packages, 'BLENDER').map((entry) => entry.name)).toEqual(['blender-tools', 'mcp-blender']);
    expect(searchMarketplace(registry.packages, 'creation 3D')[0]?.name).toBe('blender-tools');
  });

  it('filtre par type et classe le nom exact avant les correspondances secondaires', () => {
    expect(searchMarketplace(registry.packages, 'browser', 'agent').map((entry) => entry.name)).toEqual(['browser-agent']);
    expect(searchMarketplace(registry.packages, 'blender', 'mcp').map((entry) => entry.name)).toEqual(['mcp-blender']);
    expect(searchMarketplace(registry.packages, 'blender')[0]?.name).toBe('blender-tools');
  });

  it('n’accepte que des URL HTTPS sans identifiants', () => {
    expect(safeRepositoryUrl('https://github.com/a/b')).toBe('https://github.com/a/b');
    expect(safeRepositoryUrl('javascript:alert(1)')).toBeNull();
    expect(safeRepositoryUrl('https://user:pass@example.com/')).toBeNull();
  });

  it('signale un registre mal formé', () => {
    expect(() => parseMarketplaceRegistry({ packages: 'bad' })).toThrow('format inattendu');
  });

  it('charge le vrai registre depuis l’URL autorisée', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ packages: [{ name: 'blender', type: 'skill' }] })));
    vi.stubGlobal('fetch', fetchMock);
    const result = await fetchMarketplaceRegistry();
    expect(fetchMock).toHaveBeenCalledWith(MARKETPLACE_REGISTRY_URL, {
      headers: { Accept: 'application/json' },
      signal: undefined,
    });
    expect(result.packages[0]?.name).toBe('blender');
  });

  it('remonte les erreurs HTTP du registre', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('', { status: 503 })));
    await expect(fetchMarketplaceRegistry()).rejects.toThrow('répond 503');
  });
});

it('recherche Blender dans le registre MCP et ignore les versions retirées', async () => {
  const servers = ['active', 'deleted'].map((status) => ({
    server: { name: 'org/' + status, title: 'Blender', websiteUrl: 'javascript:alert(1)' },
    _meta: { 'io.modelcontextprotocol.registry/official': { status, isLatest: true } },
  }));
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ servers }))));
  const rows = await fetchMcpRegistry('blender', new AbortController().signal);
  expect(searchMarketplace(rows, 'Blender', 'mcp')).toHaveLength(1);
  expect(rows[0]?.repo).toBeNull();
});
