import { describe, expect, it } from 'vitest';
import {
  filterEntries,
  readAgents,
  readCommands,
  readSkills,
  safeSwatchColor,
  skillOrigin,
} from '@/features/settings/catalog-lists';

describe('couleur d’un agent', () => {
  it('accepte les notations hexadécimales, quelle que soit la casse', () => {
    expect(safeSwatchColor('#ff6b6b')).toBe('#ff6b6b');
    expect(safeSwatchColor('#FFF')).toBe('#fff');
    expect(safeSwatchColor('  #A1B2C3D4 ')).toBe('#a1b2c3d4');
    expect(safeSwatchColor('#abcd')).toBe('#abcd');
  });

  it('refuse toute autre valeur CSS', () => {
    expect(safeSwatchColor('red')).toBeNull();
    expect(safeSwatchColor('url(https://exemple.test/pixel.png)')).toBeNull();
    expect(safeSwatchColor('var(--accent)')).toBeNull();
    expect(safeSwatchColor('#ff6b6b; background: url(x)')).toBeNull();
    expect(safeSwatchColor('#12345')).toBeNull();
    expect(safeSwatchColor('#ggg')).toBeNull();
  });

  it('traduit les noms de couleur du thème d’OpenCode en jetons de Lutin', () => {
    expect(safeSwatchColor('primary')).toBe('var(--accent)');
    expect(safeSwatchColor(' Warning ')).toBe('var(--warn)');
    expect(safeSwatchColor('error')).toBe('var(--err)');
    expect(safeSwatchColor('constructor')).toBeNull();
  });

  it('refuse ce qui n’est pas une chaîne', () => {
    expect(safeSwatchColor(undefined)).toBeNull();
    expect(safeSwatchColor(0xff6b6b)).toBeNull();
    expect(safeSwatchColor({ color: '#fff' })).toBeNull();
  });
});

describe('lecture des agents', () => {
  it('retient le nom, la description, le modèle imposé et la couleur', () => {
    const agents = readAgents([
      {
        id: 'relecteur',
        name: 'Relecteur',
        description: 'Relit les modifications',
        mode: 'primary',
        hidden: false,
        color: '#FF6B6B',
        model: { id: 'sonnet', providerID: 'anthropic', variant: 'max' },
        system: 'consignes privées',
      },
    ]);
    expect(agents).toEqual([
      {
        id: 'relecteur',
        name: 'Relecteur',
        description: 'Relit les modifications',
        model: 'anthropic/sonnet · max',
        color: '#ff6b6b',
      },
    ]);
  });

  it('n’emporte ni les consignes ni les permissions de l’agent', () => {
    const agents = readAgents([{ id: 'a', system: 'consignes privées', permissions: { bash: 'allow' } }]);
    expect(JSON.stringify(agents)).not.toContain('consignes');
    expect(JSON.stringify(agents)).not.toContain('bash');
  });

  it('prend l’identifiant comme nom et tolère les champs absents', () => {
    expect(readAgents([{ id: 'EXEMPLE.MD' }])).toEqual([
      { id: 'EXEMPLE.MD', name: 'EXEMPLE.MD', description: null, model: null, color: null },
    ]);
  });

  it('ignore un modèle incomplet et une description vide', () => {
    const agents = readAgents([{ id: 'a', description: '   ', model: { id: 'sonnet' } }]);
    expect(agents[0]).toMatchObject({ description: null, model: null });
  });

  it('n’affiche pas la variante « default »', () => {
    const agents = readAgents([{ id: 'a', model: { id: 'sonnet', providerID: 'anthropic', variant: 'default' } }]);
    expect(agents[0]?.model).toBe('anthropic/sonnet');
  });

  it('écarte les entrées sans identifiant et les doublons', () => {
    const agents = readAgents([null, 'build', { name: 'Sans identifiant' }, { id: 'a' }, { id: 'a', name: 'Bis' }]);
    expect(agents.map((agent) => agent.name)).toEqual(['a']);
  });

  it('renvoie une liste vide quand la réponse n’est pas une liste', () => {
    expect(readAgents(undefined)).toEqual([]);
    expect(readAgents({ agents: [] })).toEqual([]);
  });
});

describe('lecture des commandes', () => {
  it('prend le nom comme identifiant', () => {
    expect(readCommands([{ name: 'review', description: 'review changes' }, { name: 'rea:trace_crash' }])).toEqual([
      { id: 'review', name: 'review', description: 'review changes' },
      { id: 'rea:trace_crash', name: 'rea:trace_crash', description: null },
    ]);
  });

  it('écarte les commandes sans nom et les doublons', () => {
    const commands = readCommands([{ description: 'orpheline' }, { name: '' }, { name: 'init' }, { name: 'init' }]);
    expect(commands.map((command) => command.name)).toEqual(['init']);
  });
});

describe('origine d’une compétence', () => {
  it('reconnaît une compétence intégrée à OpenCode', () => {
    expect(skillOrigin('skill://report/SKILL.md')).toEqual({ builtin: true, folder: null });
  });

  it('donne le dossier d’une compétence lue sur le disque', () => {
    expect(skillOrigin('C:\\Users\\moi\\.agents\\skills\\pdf\\SKILL.md')).toEqual({
      builtin: false,
      folder: 'C:/Users/moi/.agents/skills/pdf',
    });
    expect(skillOrigin('/home/moi/.agents/skills/pdf/skill.md')).toEqual({
      builtin: false,
      folder: '/home/moi/.agents/skills/pdf',
    });
  });

  it('garde le chemin tel quel quand il ne désigne pas un fichier SKILL.md', () => {
    expect(skillOrigin('C:\\outils\\competences\\pdf')).toEqual({ builtin: false, folder: 'C:/outils/competences/pdf' });
  });

  it('ne dit rien d’un chemin absent', () => {
    expect(skillOrigin(undefined)).toEqual({ builtin: false, folder: null });
    expect(skillOrigin('   ')).toEqual({ builtin: false, folder: null });
    expect(skillOrigin(42)).toEqual({ builtin: false, folder: null });
  });

  it('garde un nom de fichier isolé plutôt que de renvoyer un dossier vide', () => {
    expect(skillOrigin('SKILL.md')).toEqual({ builtin: false, folder: 'SKILL.md' });
  });
});

describe('lecture des compétences', () => {
  it('ne retient pas le contenu de la compétence', () => {
    const skills = readSkills([
      {
        id: 'pdf',
        name: 'pdf',
        description: 'Lit et produit des PDF',
        path: 'C:\\Users\\moi\\.agents\\skills\\pdf\\SKILL.md',
        content: '# Mode d’emploi très long',
      },
    ]);
    expect(skills).toEqual([
      { id: 'pdf', name: 'pdf', description: 'Lit et produit des PDF', builtin: false, folder: 'C:/Users/moi/.agents/skills/pdf' },
    ]);
    expect(JSON.stringify(skills)).not.toContain('Mode d’emploi');
  });

  it('tolère une compétence sans description ni chemin', () => {
    expect(readSkills([{ id: 'nue' }])).toEqual([
      { id: 'nue', name: 'nue', description: null, builtin: false, folder: null },
    ]);
  });
});

describe('filtre des listes', () => {
  const entries = [
    { id: 'review', name: 'review', description: 'Relit les modifications en cours' },
    { id: 'init', name: 'init', description: null },
    { id: 'rea:trace_crash', name: 'Trace', description: 'Remonte la piste d’un plantage' },
  ];

  it('rend toute la liste, dans une copie, sans recherche', () => {
    const result = filterEntries(entries, '  ');
    expect(result).toEqual(entries);
    expect(result).not.toBe(entries);
  });

  it('cherche dans le nom, l’identifiant et la description', () => {
    expect(filterEntries(entries, 'init').map((entry) => entry.id)).toEqual(['init']);
    expect(filterEntries(entries, 'rea:').map((entry) => entry.id)).toEqual(['rea:trace_crash']);
    expect(filterEntries(entries, 'modifications').map((entry) => entry.id)).toEqual(['review']);
  });

  it('ignore la casse et les accents', () => {
    expect(filterEntries(entries, 'RELIT').map((entry) => entry.id)).toEqual(['review']);
    expect(filterEntries(entries, 'remonte piste').map((entry) => entry.id)).toEqual(['rea:trace_crash']);
  });

  it('rend une liste vide quand rien ne correspond', () => {
    expect(filterEntries(entries, 'introuvable')).toEqual([]);
  });
});
