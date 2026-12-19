/** Tests de `completion.ts` : déclencheurs « / » et « @ », classement et remplacement. */
import { describe, expect, it } from 'vitest';
import type { AgentInfo, CommandInfo } from '@/api/types';
import {
  completionEdit,
  detectTrigger,
  fileSource,
  filterAgents,
  filterCommands,
  isSubsequence,
  mentionableAgents,
  sameTrigger,
} from '@/features/composer/completion';
import { applyEdit } from '@/features/composer/text-edit';

describe('detectTrigger — commandes', () => {
  it('« / » en tout début de message ouvre les commandes', () => {
    expect(detectTrigger('/', 1)).toEqual({ kind: 'command', query: '', range: { start: 0, end: 1 } });
    expect(detectTrigger('/rev', 4)).toEqual({ kind: 'command', query: 'rev', range: { start: 0, end: 4 } });
  });

  it('la recherche s’arrête au curseur, le remplacement couvre tout le nom', () => {
    expect(detectTrigger('/review src', 3)).toEqual({ kind: 'command', query: 're', range: { start: 0, end: 7 } });
  });

  it.each<[string, string, number]>([
    ['le curseur est passé aux arguments', '/review src', 11],
    ['le « / » n’ouvre pas le message', 'voir /usr', 9],
    ['une espace précède le « / »', ' /rev', 5],
    ['le « / » ouvre une ligne suivante', 'bonjour\n/rev', 12],
    ['le curseur est avant le « / »', '/rev', 0],
  ])('pas de commandes quand %s', (_reason, text, caret) => {
    expect(detectTrigger(text, caret)).toBeNull();
  });
});

describe('detectTrigger — mentions', () => {
  it('« @ » en début de mot ouvre les fichiers', () => {
    expect(detectTrigger('@', 1)).toEqual({ kind: 'mention', query: '', range: { start: 0, end: 1 } });
    expect(detectTrigger('lis @', 5)).toEqual({ kind: 'mention', query: '', range: { start: 4, end: 5 } });
    expect(detectTrigger('lis @src/pr puis', 11)).toEqual({ kind: 'mention', query: 'src/pr', range: { start: 4, end: 11 } });
  });

  it('au milieu d’une mention, la recherche s’arrête au curseur et le remplacement va au bout du mot', () => {
    expect(detectTrigger('lis @src/prix.ts', 8)).toEqual({ kind: 'mention', query: 'src', range: { start: 4, end: 16 } });
  });

  it.each(['(', '[', '{', '"', "'", '«', '\n', '\t'])('accepte le « @ » après %j', (before) => {
    expect(detectTrigger(`${before}@a`, before.length + 2)?.kind).toBe('mention');
  });

  it('fonctionne dans les arguments d’une commande', () => {
    expect(detectTrigger('/review @sr', 11)).toEqual({ kind: 'mention', query: 'sr', range: { start: 8, end: 11 } });
  });

  it.each<[string, string, number]>([
    ['une adresse e-mail', 'moi@exemple.fr', 14],
    ['un « @ » collé à un mot', 'a @b@c', 6],
    ['un mot sans « @ »', 'lis src', 7],
    ['un « @ » déjà dépassé', 'lis @src puis', 13],
  ])('ignore %s', (_what, text, caret) => {
    expect(detectTrigger(text, caret)).toBeNull();
  });

  it('ne se déclenche jamais en mode shell', () => {
    expect(detectTrigger('!git log @', 10)).toBeNull();
    expect(detectTrigger('!/usr', 5)).toBeNull();
  });

  it('renonce devant un mot démesuré plutôt que d’interroger le serveur', () => {
    const text = `@${'a'.repeat(200)}`;
    expect(detectTrigger(text, text.length)).toBeNull();
  });

  it('refuse un curseur hors du texte', () => {
    expect(detectTrigger('@a', 9)).toBeNull();
    expect(detectTrigger('@a', -1)).toBeNull();
  });
});

describe('sameTrigger', () => {
  it('reconnaît la même saisie qui s’allonge', () => {
    expect(sameTrigger(detectTrigger('lis @s', 6), detectTrigger('lis @src', 8))).toBe(true);
  });

  it('distingue deux mentions différentes et deux genres différents', () => {
    expect(sameTrigger(detectTrigger('@a', 2), detectTrigger('@a @b', 5))).toBe(false);
    expect(sameTrigger(detectTrigger('/', 1), detectTrigger('@', 1))).toBe(false);
  });

  it('deux absences sont égales, une absence ne vaut pas une présence', () => {
    expect(sameTrigger(null, null)).toBe(true);
    expect(sameTrigger(null, detectTrigger('@', 1))).toBe(false);
  });
});

const COMMANDS: CommandInfo[] = [
  { name: 'init', description: 'Créer le fichier AGENTS.md' },
  { name: 'review', description: 'Relire les modifications' },
  { name: 'rea:trace_crash' },
  { name: 'ponytail-audit', description: 'Audit complet' },
  { name: 'rea:audit_residual_unknowns' },
];

const names = (commands: CommandInfo[]): string[] => commands.map((command) => command.name);

describe('filterCommands', () => {
  it('sans recherche, rend toutes les commandes dans l’ordre du serveur', () => {
    expect(names(filterCommands(COMMANDS, ''))).toEqual(names(COMMANDS));
    expect(names(filterCommands(COMMANDS, '  '))).toEqual(names(COMMANDS));
  });

  it('place d’abord les noms qui commencent par la saisie, puis les descriptions', () => {
    expect(names(filterCommands(COMMANDS, 're'))).toEqual(['review', 'rea:trace_crash', 'rea:audit_residual_unknowns', 'init']);
  });

  it('trouve un mot à l’intérieur d’un nom composé', () => {
    expect(names(filterCommands(COMMANDS, 'audit'))).toEqual(['ponytail-audit', 'rea:audit_residual_unknowns']);
    expect(names(filterCommands(COMMANDS, 'trace'))).toEqual(['rea:trace_crash']);
  });

  it('un début de mot l’emporte sur une simple présence', () => {
    const commands: CommandInfo[] = [{ name: 'preview' }, { name: 'git:review' }, { name: 'review' }];
    expect(names(filterCommands(commands, 'review'))).toEqual(['review', 'git:review', 'preview']);
  });

  it('cherche aussi dans les descriptions, sans casse ni accents', () => {
    expect(names(filterCommands(COMMANDS, 'MODIF'))).toEqual(['review']);
    expect(names(filterCommands(COMMANDS, 'creer'))).toEqual(['init']);
  });

  it('ne rend rien quand rien ne correspond', () => {
    expect(filterCommands(COMMANDS, 'zzz')).toEqual([]);
  });
});

const AGENTS: AgentInfo[] = [
  { id: 'build', name: 'build', mode: 'primary', hidden: false },
  { id: 'general', name: 'general', description: 'Recherches en plusieurs étapes', mode: 'subagent', hidden: false },
  { id: 'explore', name: 'Explorateur', description: 'Parcourt le code', mode: 'subagent', hidden: false },
  { id: 'title', name: 'title', mode: 'subagent', hidden: true },
  { id: 'docs', name: 'docs', mode: 'all', hidden: false },
];

describe('mentionableAgents', () => {
  it('ne garde que les sous-agents visibles', () => {
    expect(mentionableAgents(AGENTS).map((agent) => agent.id)).toEqual(['general', 'explore', 'docs']);
  });
});

describe('filterAgents', () => {
  const agents = mentionableAgents(AGENTS);

  it('cherche dans l’identifiant et le nom', () => {
    expect(filterAgents(agents, 'expl').map((agent) => agent.id)).toEqual(['explore']);
    expect(filterAgents(agents, 'explorat').map((agent) => agent.id)).toEqual(['explore']);
  });

  it('ne fouille pas les descriptions : un nom de fichier ne doit pas faire surgir un agent', () => {
    expect(filterAgents(agents, 'étapes')).toEqual([]);
    expect(filterAgents(agents, 'code')).toEqual([]);
  });

  it('sans recherche, les rend tous', () => {
    expect(filterAgents(agents, '')).toHaveLength(3);
  });
});

describe('fileSource', () => {
  it('« @ » seul : la racine du projet', () => {
    expect(fileSource('')).toEqual({ kind: 'list', path: '' });
  });

  it('un chemin terminé par « / » : le contenu de ce dossier', () => {
    expect(fileSource('src/')).toEqual({ kind: 'list', path: 'src' });
    expect(fileSource('src/utils/')).toEqual({ kind: 'list', path: 'src/utils' });
    expect(fileSource('src\\utils\\')).toEqual({ kind: 'list', path: 'src/utils' });
  });

  it('tout autre texte : une recherche dans le projet', () => {
    expect(fileSource('prix')).toEqual({ kind: 'find', query: 'prix' });
    expect(fileSource('src/pr')).toEqual({ kind: 'find', query: 'src/pr' });
  });

  it('« / » seul ou un chemin absolu ne se listent pas', () => {
    expect(fileSource('/')).toEqual({ kind: 'find', query: '/' });
    expect(fileSource('/etc/')).toEqual({ kind: 'find', query: '/etc/' });
  });
});

describe('isSubsequence', () => {
  it('accepte les caractères de la saisie dans l’ordre, même espacés', () => {
    expect(isSubsequence('src/utils/format.ts', 'sufo')).toBe(true);
    expect(isSubsequence('src/prix.ts', 'prix')).toBe(true);
    expect(isSubsequence('src/prix.ts', '')).toBe(true);
  });

  it('refuse un caractère absent ou hors d’ordre', () => {
    expect(isSubsequence('src/prix.ts', 'tva')).toBe(false);
    expect(isSubsequence('src/prix.ts', 'xirp')).toBe(false);
  });

  it('compare sans casse, sans accents et sans égard aux séparateurs Windows', () => {
    expect(isSubsequence('docs/Résumé.md', 'RESUME')).toBe(true);
    expect(isSubsequence('src/utils/format.ts', 'src\\utils')).toBe(true);
  });
});

describe('completionEdit', () => {
  it('remplace le mot en cours et ajoute une espace pour continuer la phrase', () => {
    const text = 'lis @sr';
    const trigger = detectTrigger(text, text.length);
    expect(trigger).not.toBeNull();
    if (!trigger) return;
    expect(applyEdit(text, completionEdit(text, trigger, '@src/prix.ts', true))).toEqual({
      text: 'lis @src/prix.ts ',
      caret: 17,
    });
  });

  it('n’ajoute pas d’espace s’il y en a déjà une après le mot', () => {
    const text = 'lis @sr puis compare';
    const trigger = detectTrigger(text, 7);
    if (!trigger) throw new Error('déclencheur attendu');
    expect(applyEdit(text, completionEdit(text, trigger, '@src/prix.ts', true)).text).toBe('lis @src/prix.ts puis compare');
  });

  it('sans espace demandée, laisse le curseur collé (navigation dans un dossier)', () => {
    const text = '@sr';
    const trigger = detectTrigger(text, 3);
    if (!trigger) throw new Error('déclencheur attendu');
    expect(applyEdit(text, completionEdit(text, trigger, '@src/', false))).toEqual({ text: '@src/', caret: 5 });
  });

  it('remplace tout le nom d’une commande, même validée depuis son milieu', () => {
    const text = '/revi src';
    const trigger = detectTrigger(text, 2);
    if (!trigger) throw new Error('déclencheur attendu');
    expect(applyEdit(text, completionEdit(text, trigger, '/review', true)).text).toBe('/review src');
  });
});
