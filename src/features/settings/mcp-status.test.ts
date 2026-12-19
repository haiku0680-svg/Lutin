import { describe, expect, it } from 'vitest';
import { mcpAction, mcpFacts, readMcpServers, summarizeMcp, type McpKind, type McpRow } from '@/features/settings/mcp-status';

const row = (name: string, kind: McpKind, error: string | null = null): McpRow => ({
  name,
  title: null,
  kind,
  error,
  integrationID: null,
});

describe('lecture de la liste des serveurs MCP', () => {
  it('lit les cinq états connus', () => {
    const rows = readMcpServers([
      { name: 'a', status: { status: 'connected' } },
      { name: 'b', status: { status: 'pending' } },
      { name: 'c', status: { status: 'disabled' } },
      { name: 'd', status: { status: 'failed', error: 'ECONNREFUSED' } },
      { name: 'e', status: { status: 'needs_auth', error: 'Connexion requise' } },
    ]);
    expect(rows.map((item) => item.kind)).toEqual(['connected', 'pending', 'disabled', 'failed', 'needs_auth']);
    expect(rows[3]?.error).toBe('ECONNREFUSED');
    expect(rows[4]?.error).toBe('Connexion requise');
  });

  it('garde l’ordre du serveur', () => {
    const rows = readMcpServers([
      { name: 'zèbre', status: { status: 'connected' } },
      { name: 'abeille', status: { status: 'failed', error: 'x' } },
    ]);
    expect(rows.map((item) => item.name)).toEqual(['zèbre', 'abeille']);
  });

  it('ne garde un message d’erreur que pour un échec ou une authentification manquante', () => {
    const rows = readMcpServers([
      { name: 'a', status: { status: 'connected', error: 'reliquat' } },
      { name: 'b', status: { status: 'failed', error: '   ' } },
      { name: 'c', status: { status: 'failed' } },
    ]);
    expect(rows.map((item) => item.error)).toEqual([null, null, null]);
  });

  it('retient l’intitulé seulement s’il apporte quelque chose', () => {
    const rows = readMcpServers([
      { name: 'gh', title: 'GitHub', status: { status: 'connected' } },
      { name: 'voice', title: 'voice', status: { status: 'connected' } },
      { name: 'rea', title: '  ', status: { status: 'connected' } },
    ]);
    expect(rows.map((item) => item.title)).toEqual(['GitHub', null, null]);
  });

  it('classe en « inconnu » un état absent ou inattendu', () => {
    const rows = readMcpServers([
      { name: 'a' },
      { name: 'b', status: 'connected' },
      { name: 'c', status: { status: 'en vacances' } },
      { name: 'd', status: null },
    ]);
    expect(rows.map((item) => item.kind)).toEqual(['unknown', 'unknown', 'unknown', 'unknown']);
  });

  it('écarte les entrées sans nom et les doublons', () => {
    const rows = readMcpServers([null, 'voice', { status: { status: 'connected' } }, { name: '' }, { name: 'a' }, { name: 'a' }]);
    expect(rows.map((item) => item.name)).toEqual(['a']);
  });

  it('renvoie une liste vide quand la réponse n’est pas une liste', () => {
    expect(readMcpServers(undefined)).toEqual([]);
    expect(readMcpServers({ a: { status: 'connected' } })).toEqual([]);
  });
});

describe('étiquette d’un état', () => {
  it('associe une couleur qui porte le sens de l’état', () => {
    expect(mcpFacts('connected')).toMatchObject({ label: 'Connecté', tone: 'ok' });
    expect(mcpFacts('pending')).toMatchObject({ label: 'En attente', tone: 'info' });
    expect(mcpFacts('disabled')).toMatchObject({ label: 'Désactivé', tone: 'neutral' });
    expect(mcpFacts('failed')).toMatchObject({ label: 'En échec', tone: 'err' });
    expect(mcpFacts('needs_auth')).toMatchObject({ label: 'À authentifier', tone: 'warn' });
    expect(mcpFacts('unknown')).toMatchObject({ label: 'État inconnu', tone: 'neutral' });
  });

  it('explique chaque état en une phrase', () => {
    for (const kind of ['connected', 'pending', 'disabled', 'failed', 'needs_auth', 'unknown'] as const) {
      expect(mcpFacts(kind).hint.endsWith('.')).toBe(true);
    }
  });
});

describe('résumé des serveurs MCP', () => {
  it('compte les serveurs connectés et ceux à vérifier', () => {
    const summary = summarizeMcp([
      row('a', 'connected'),
      row('b', 'connected'),
      row('c', 'connected'),
      row('d', 'failed', 'ECONNREFUSED'),
    ]);
    expect(summary).toMatchObject({ total: 4, connected: 3, attention: 1 });
    expect(summary.sentence).toBe('3 serveurs connectés sur 4 · 1 à vérifier');
  });

  it('accorde au singulier', () => {
    expect(summarizeMcp([row('a', 'connected')]).sentence).toBe('1 serveur connecté');
    expect(summarizeMcp([row('a', 'connected'), row('b', 'disabled')]).sentence).toBe('1 serveur connecté sur 2');
  });

  it('dit simplement que tout est connecté', () => {
    expect(summarizeMcp([row('a', 'connected'), row('b', 'connected')]).sentence).toBe('2 serveurs connectés');
  });

  it('le dit quand rien n’est connecté', () => {
    expect(summarizeMcp([row('a', 'disabled'), row('b', 'pending')]).sentence).toBe('Aucun des 2 serveurs n’est connecté');
    expect(summarizeMcp([row('a', 'needs_auth', 'x')]).sentence).toBe('Le serveur n’est pas connecté · 1 à vérifier');
  });

  it('ne compte comme « à vérifier » que les échecs et les authentifications manquantes', () => {
    const summary = summarizeMcp([row('a', 'pending'), row('b', 'disabled'), row('c', 'unknown'), row('d', 'needs_auth', 'x')]);
    expect(summary.attention).toBe(1);
  });

  it('gère une liste vide', () => {
    expect(summarizeMcp([])).toEqual({ total: 0, connected: 0, attention: 0, sentence: 'Aucun serveur' });
  });
});

describe('intégration d’un serveur MCP', () => {
  it('retient l’intégration qui porte l’authentification', () => {
    const rows = readMcpServers([
      { name: 'a', status: { status: 'needs_auth', error: 'Connexion requise' }, integrationID: 'mcp-a' },
      { name: 'b', status: { status: 'connected' }, integrationID: '  ' },
      { name: 'c', status: { status: 'connected' } },
    ]);
    expect(rows.map((item) => item.integrationID)).toEqual(['mcp-a', null, null]);
  });
});

describe('action proposée pour un serveur MCP', () => {
  it('déconnecte un serveur connecté ou en cours de connexion', () => {
    expect(mcpAction({ kind: 'connected', integrationID: null })).toBe('disconnect');
    expect(mcpAction({ kind: 'pending', integrationID: null })).toBe('disconnect');
  });

  it('connecte un serveur désactivé, en échec ou d’état inconnu', () => {
    expect(mcpAction({ kind: 'disabled', integrationID: null })).toBe('connect');
    expect(mcpAction({ kind: 'failed', integrationID: 'x' })).toBe('connect');
    expect(mcpAction({ kind: 'unknown', integrationID: null })).toBe('connect');
  });

  it('propose de s’authentifier seulement quand l’intégration est connue', () => {
    expect(mcpAction({ kind: 'needs_auth', integrationID: 'mcp-a' })).toBe('authenticate');
    expect(mcpAction({ kind: 'needs_auth', integrationID: null })).toBe('connect');
  });
});
