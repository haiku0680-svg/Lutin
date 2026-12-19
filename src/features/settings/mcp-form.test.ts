import { describe, expect, it } from 'vitest';
import {
  buildMcpConfig,
  EMPTY_MCP_DRAFT,
  firstInvalidField,
  hasErrors,
  parseArgs,
  parseEnvironment,
  parseHeaders,
  replacesExisting,
  validateMcpDraft,
  type McpDraft,
} from '@/features/settings/mcp-form';

const local = (patch: Partial<McpDraft> = {}): McpDraft => ({
  ...EMPTY_MCP_DRAFT,
  name: 'fichiers',
  command: 'npx',
  ...patch,
});

const remote = (patch: Partial<McpDraft> = {}): McpDraft => ({
  ...EMPTY_MCP_DRAFT,
  transport: 'remote',
  name: 'docs',
  url: 'https://mcp.example.com/mcp',
  ...patch,
});

describe('arguments d’un serveur local', () => {
  it('prend un argument par ligne et ignore les lignes vides', () => {
    expect(parseArgs('-y\n\n  @scope/serveur  \r\n--port 3000\n')).toEqual(['-y', '@scope/serveur', '--port 3000']);
  });

  it('garde les espaces et les guillemets à l’intérieur d’une ligne', () => {
    expect(parseArgs('C:\\Program Files\\outil\\data\n"cité"')).toEqual(['C:\\Program Files\\outil\\data', '"cité"']);
  });
});

describe('variables d’environnement', () => {
  it('lit NOM=valeur et coupe au premier signe égal', () => {
    expect(parseEnvironment('API_KEY = abc\nURL=https://x.test/?a=b')).toEqual({
      pairs: { API_KEY: 'abc', URL: 'https://x.test/?a=b' },
      error: null,
    });
  });

  it('accepte une valeur vide', () => {
    expect(parseEnvironment('DEBUG=').pairs).toEqual({ DEBUG: '' });
  });

  it('signale une ligne sans signe égal, avec son numéro', () => {
    expect(parseEnvironment('A=1\n\nB').error).toBe('Ligne 3 : il manque « = » entre le nom et la valeur.');
  });

  it('refuse un nom vide ou mal formé', () => {
    expect(parseEnvironment('=x').error).toBe('Ligne 1 : le nom de variable est vide.');
    expect(parseEnvironment('1A=x').error).toBe('Ligne 1 : « 1A » n’est pas un nom de variable valable.');
    expect(parseEnvironment('MA VAR=x').error).toContain('n’est pas un nom de variable valable');
  });

  it('refuse une variable définie deux fois', () => {
    expect(parseEnvironment('A=1\nA=2').error).toBe('Ligne 2 : « A » est déjà défini plus haut.');
  });
});

describe('en-têtes HTTP', () => {
  it('coupe au premier deux-points', () => {
    expect(parseHeaders('Authorization: Bearer a:b').pairs).toEqual({ Authorization: 'Bearer a:b' });
  });

  it('tient deux en-têtes qui ne diffèrent que par la casse pour un doublon', () => {
    expect(parseHeaders('X-Cle: 1\nx-cle: 2').error).toBe('Ligne 2 : « x-cle » est déjà défini plus haut.');
  });

  it('refuse un nom d’en-tête avec une espace', () => {
    expect(parseHeaders('Mon en-tete: 1').error).toBe('Ligne 1 : « Mon en-tete » n’est pas un nom d’en-tête valable.');
  });
});

describe('validation du formulaire', () => {
  it('accepte un serveur local complet', () => {
    expect(validateMcpDraft(local({ args: '-y\n@modelcontextprotocol/server-filesystem', environment: 'A=1' }))).toEqual({});
  });

  it('exige un nom sans espace', () => {
    expect(validateMcpDraft(local({ name: '  ' })).name).toBe('Donnez un nom au serveur.');
    expect(validateMcpDraft(local({ name: 'mon serveur' })).name).toContain('sans espace');
    expect(validateMcpDraft(local({ name: '-tiret' })).name).toContain('sans espace');
    expect(validateMcpDraft(local({ name: 'a'.repeat(65) })).name).toBe('64 caractères au plus.');
    expect(validateMcpDraft(local({ name: 'github.v2_test-1' })).name).toBeUndefined();
  });

  it('exige un programme pour un serveur local', () => {
    expect(validateMcpDraft(local({ command: ' ' })).command).toBe('Indiquez le programme à lancer.');
  });

  it('remonte l’erreur des variables', () => {
    expect(validateMcpDraft(local({ environment: 'oups' })).environment).toContain('Ligne 1');
  });

  it('exige une adresse http(s) pour un serveur distant', () => {
    expect(validateMcpDraft(remote({ url: '' })).url).toBe('Indiquez l’adresse du serveur.');
    expect(validateMcpDraft(remote({ url: 'mcp.example.com' })).url).toContain('pas lisible');
    expect(validateMcpDraft(remote({ url: 'ftp://mcp.example.com' })).url).toContain('https://');
    expect(validateMcpDraft(remote({ url: 'http://localhost:3000/mcp' })).url).toBeUndefined();
  });

  it('ne vérifie que les champs du type choisi', () => {
    // Un brouillon garde les saisies de l'autre onglet : elles ne doivent pas bloquer l'envoi.
    expect(validateMcpDraft(remote({ command: '', environment: 'pas lisible' }))).toEqual({});
    expect(validateMcpDraft(local({ url: 'pas une adresse', headers: 'oups' }))).toEqual({});
  });

  it('désigne le premier champ en erreur dans l’ordre du formulaire', () => {
    const errors = validateMcpDraft(local({ name: '', command: '' }));
    expect(hasErrors(errors)).toBe(true);
    expect(firstInvalidField(errors)).toBe('name');
    expect(firstInvalidField({})).toBeNull();
    expect(hasErrors({})).toBe(false);
  });
});

describe('remplacement d’un serveur existant', () => {
  it('le repère au nom exact, espaces de bord retirés', () => {
    expect(replacesExisting(local({ name: ' fichiers ' }), ['fichiers'])).toBe(true);
    expect(replacesExisting(local({ name: 'Fichiers' }), ['fichiers'])).toBe(false);
    expect(replacesExisting(local({ name: '' }), [''])).toBe(false);
  });
});

describe('corps de la requête', () => {
  it('assemble la commande d’un serveur local', () => {
    expect(buildMcpConfig(local({ command: ' npx ', args: '-y\n@scope/serveur', environment: 'TOKEN=abc' }))).toEqual({
      type: 'local',
      command: ['npx', '-y', '@scope/serveur'],
      environment: { TOKEN: 'abc' },
    });
  });

  it('omet les variables quand il n’y en a pas', () => {
    expect(buildMcpConfig(local())).toEqual({ type: 'local', command: ['npx'] });
  });

  it('assemble un serveur distant et ses en-têtes', () => {
    expect(buildMcpConfig(remote({ url: ' https://mcp.example.com/mcp ', headers: 'Authorization: Bearer x' }))).toEqual({
      type: 'remote',
      url: 'https://mcp.example.com/mcp',
      headers: { Authorization: 'Bearer x' },
    });
    expect(buildMcpConfig(remote())).toEqual({ type: 'remote', url: 'https://mcp.example.com/mcp' });
  });
});
