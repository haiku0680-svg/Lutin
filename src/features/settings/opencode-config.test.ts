import { describe, expect, it } from 'vitest';
import {
  effectFacts,
  effectiveValue,
  matchShell,
  permissionRules,
  readConfigSources,
  readDefaultAgent,
  readDefaultModel,
  readShell,
  shellChoices,
} from '@/features/settings/opencode-config';

const sources = readConfigSources([
  {
    type: 'document',
    path: 'C:/Users/moi/.config/opencode/opencode.json',
    info: {
      shell: 'bash',
      model: 'anthropic/claude-sonnet',
      default_agent: 'build',
      permissions: [
        { action: 'shell', resource: '*', effect: 'ask' },
        { action: 'edit', resource: '*', effect: 'allow' },
      ],
    },
  },
  { type: 'directory', path: 'C:/Users/moi/.config/opencode' },
  {
    type: 'document',
    path: 'C:/projet/opencode.json',
    info: {
      shell: '  ',
      model: { providerID: 'openai', model: 'gpt-5', variant: 'high' },
      permissions: [{ action: 'webfetch', resource: '*', effect: 'deny' }, { action: 'x', effect: 'allow' }, 'oups'],
    },
  },
  { type: 'directory', path: 'C:/Users/moi/.config/opencode' },
  { type: 'inconnu' },
  null,
]);

describe('sources de configuration', () => {
  it('sépare documents et dossiers, dans l’ordre du serveur et sans doublon', () => {
    expect(sources.documents.map((document) => document.path)).toEqual([
      'C:/Users/moi/.config/opencode/opencode.json',
      'C:/projet/opencode.json',
    ]);
    expect(sources.directories).toEqual(['C:/Users/moi/.config/opencode']);
  });

  it('rend des sources vides pour une réponse illisible', () => {
    expect(readConfigSources({})).toEqual({ documents: [], directories: [] });
  });
});

describe('valeurs effectives', () => {
  it('prend la valeur du document le plus prioritaire qui la définit', () => {
    expect(effectiveValue(sources.documents, readDefaultModel)).toEqual({
      value: 'openai/gpt-5 · high',
      path: 'C:/projet/opencode.json',
    });
  });

  it('ignore une valeur vide et remonte au document précédent', () => {
    expect(effectiveValue(sources.documents, readShell)).toEqual({
      value: 'bash',
      path: 'C:/Users/moi/.config/opencode/opencode.json',
    });
    expect(effectiveValue(sources.documents, readDefaultAgent)?.value).toBe('build');
  });

  it('rend null quand aucun document ne définit la valeur', () => {
    expect(effectiveValue([], readShell)).toBeNull();
    expect(readDefaultModel({ model: { providerID: 'a' } })).toBeNull();
  });
});

describe('règles d’autorisation', () => {
  it('les met dans l’ordre d’application et écarte les règles incomplètes', () => {
    expect(permissionRules(sources.documents).map((rule) => `${rule.action}:${rule.effect}`)).toEqual([
      'shell:ask',
      'edit:allow',
      'webfetch:deny',
    ]);
  });

  it('donne un libellé et une couleur à chaque effet', () => {
    expect(effectFacts('allow')).toEqual({ label: 'Autorisé', tone: 'ok' });
    expect(effectFacts('ask').tone).toBe('warn');
    expect(effectFacts('deny').label).toBe('Refusé');
  });
});

describe('choix du shell', () => {
  const choices = shellChoices([
    { name: 'pwsh', path: 'C:/pwsh/pwsh.exe', acceptable: true },
    { name: 'bash', path: 'C:/Git/bin/bash.exe', acceptable: true },
    { name: 'bash', path: 'C:/msys/bash.exe', acceptable: true },
    { name: 'sh', path: 'C:/sh.exe', acceptable: false },
    { name: 'pwsh', path: 'c:/PWSH/pwsh.exe', acceptable: true },
    'oups',
  ]);

  it('ne propose que les shells utilisables, une fois chacun', () => {
    expect(choices.map((choice) => choice.path)).toEqual(['C:/pwsh/pwsh.exe', 'C:/Git/bin/bash.exe', 'C:/msys/bash.exe']);
  });

  it('écrit le nom, ou le chemin quand le nom est ambigu', () => {
    expect(choices.map((choice) => choice.value)).toEqual(['pwsh', 'C:/Git/bin/bash.exe', 'C:/msys/bash.exe']);
  });

  it('retrouve le choix configuré par sa valeur, son chemin ou son nom', () => {
    expect(matchShell(choices, 'PWSH')?.path).toBe('C:/pwsh/pwsh.exe');
    expect(matchShell(choices, 'c:/msys/bash.exe')?.path).toBe('C:/msys/bash.exe');
    expect(matchShell(choices, 'bash')?.path).toBe('C:/Git/bin/bash.exe');
    expect(matchShell(choices, 'fish')).toBeNull();
    expect(matchShell(choices, null)).toBeNull();
  });
});
