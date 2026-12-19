/** Tests de `tool-model.ts` : ce que dit l'en-tête d'une carte d'outil. */
import { describe, expect, it } from 'vitest';
import type { ToolContent, ToolPart } from '@/api/types';
import { summarizeTool, toolKind } from '@/features/chat/tool-model';

const ROOT = 'C:\\projet';
const TIME = { created: 1000, ran: 1200, completed: 2700 };

function done(name: string, input: Record<string, unknown>, text = '', metadata: Record<string, unknown> = {}): ToolPart {
  const content: ToolContent[] = text === '' ? [] : [{ type: 'text', text }];
  return { type: 'tool', id: 't1', name, state: { status: 'completed', input, content, metadata }, time: TIME };
}

function running(name: string, input: Record<string, unknown>, metadata: Record<string, unknown> = {}): ToolPart {
  return { type: 'tool', id: 't1', name, state: { status: 'running', input, metadata }, time: { created: 1000, ran: 1200 } };
}

function streaming(name: string, input: string): ToolPart {
  return { type: 'tool', id: 't1', name, state: { status: 'streaming', input }, time: { created: 1000 } };
}

describe('toolKind', () => {
  it('reconnaît les outils qui ont un rendu dédié', () => {
    expect(toolKind('read')).toBe('read');
    expect(toolKind('todowrite')).toBe('todo');
    expect(toolKind('subagent')).toBe('subagent');
  });

  it('range tout le reste, y compris les noms piégés, dans « autre »', () => {
    expect(toolKind('mcp_github_create_issue')).toBe('other');
    expect(toolKind('constructor')).toBe('other');
    expect(toolKind('toString')).toBe('other');
    expect(toolKind('')).toBe('other');
  });
});

describe('summarizeTool — état et durée', () => {
  it('distingue préparation, exécution, fin, erreur et appel resté en plan', () => {
    expect(summarizeTool(streaming('read', '{"pa'), true, ROOT).status).toBe('preparing');
    expect(summarizeTool(streaming('read', '{"pa'), false, ROOT).status).toBe('interrupted');
    expect(summarizeTool(running('read', { path: 'a.ts' }), true, ROOT).status).toBe('running');
    expect(summarizeTool(running('read', { path: 'a.ts' }), false, ROOT).status).toBe('interrupted');
    expect(summarizeTool(done('read', { path: 'a.ts' }), false, ROOT).status).toBe('done');
  });

  it('mesure la durée d’exécution, sans compter l’écriture des arguments', () => {
    const summary = summarizeTool(done('read', { path: 'a.ts' }), false, ROOT);
    expect(summary.durationMs).toBe(1500);
    expect(summary.startedAt).toBe(1200);
    expect(summarizeTool(running('read', { path: 'a.ts' }), true, ROOT).durationMs).toBeNull();
    expect(summarizeTool(streaming('read', '{'), true, ROOT).startedAt).toBe(1000);
  });

  it('rend la première ligne du message d’erreur', () => {
    const part: ToolPart = {
      type: 'tool',
      id: 't1',
      name: 'read',
      state: { status: 'error', input: { path: 'absent.ts' }, error: { type: 'tool', message: 'Fichier introuvable : absent.ts\n  at read()' } },
      time: TIME,
    };
    const summary = summarizeTool(part, false, ROOT);
    expect(summary.status).toBe('error');
    expect(summary.error).toBe('Fichier introuvable : absent.ts');
    expect(summary.pathLabel).toBe('absent.ts');
  });
});

describe('summarizeTool — fichiers', () => {
  it('rend le chemin à ouvrir et sa forme relative au dossier de la conversation', () => {
    const summary = summarizeTool(done('read', { path: 'C:\\projet\\src\\prix.ts' }, 'Read file C:\\projet\\src\\prix.ts, lines 1-42\n1: a'), false, ROOT);
    expect(summary).toMatchObject({
      kind: 'read',
      verb: 'lit',
      target: null,
      path: 'C:\\projet\\src\\prix.ts',
      pathLabel: 'src/prix.ts',
      note: 'l.\u00a01-42',
      line: null,
    });
  });

  it('vise la première ligne lue quand la lecture commence plus bas', () => {
    const summary = summarizeTool(done('read', { path: 'a.ts', offset: 120, limit: 40 }, 'Read file a.ts, lines 120-159\n120: x'), false, ROOT);
    expect(summary.note).toBe('l.\u00a0120-159');
    expect(summary.line).toBe(120);
  });

  it('annonce la plage demandée avant d’avoir le résultat', () => {
    expect(summarizeTool(running('read', { path: 'a.ts', offset: 10, limit: 5 }), true, ROOT)).toMatchObject({ note: 'l.\u00a010-14', line: 10 });
    expect(summarizeTool(running('read', { path: 'a.ts', offset: 80 }), true, ROOT).note).toBe('dès l.\u00a080');
    expect(summarizeTool(running('read', { path: 'a.ts' }), true, ROOT).note).toBeNull();
  });

  it('compte les entrées d’un dossier et signale un fichier vide', () => {
    expect(summarizeTool(done('read', { path: 'src' }, 'Read directory src, entries 1-7\na'), false, ROOT).note).toBe('7 entrées');
    expect(summarizeTool(done('read', { path: 'vide.txt' }, 'Read file vide.txt, 0 lines'), false, ROOT).note).toBe('vide');
  });

  it('montre le chemin dès que le modèle l’a écrit', () => {
    const summary = summarizeTool(streaming('write', '{"path":"C:\\\\projet\\\\docs\\\\notes.md","content":"# No'), true, ROOT);
    expect(summary).toMatchObject({ kind: 'write', verb: 'écrit', pathLabel: 'docs/notes.md', status: 'preparing' });
  });

  it('résume une modification par ses lignes ajoutées et retirées', () => {
    const metadata = { files: [{ file: 'C:\\projet\\src\\prix.ts', patch: '', status: 'modified', additions: 3, deletions: 1 }] };
    const summary = summarizeTool(done('edit', { path: 'C:\\projet\\src\\prix.ts', oldString: 'a', newString: 'b' }, 'Edited', metadata), false, ROOT);
    expect(summary).toMatchObject({ verb: 'modifie', additions: 3, deletions: 1, note: null });
  });

  it('compte les lignes d’un fichier écrit', () => {
    const summary = summarizeTool(done('write', { path: 'a.md', content: 'un\ndeux\ntrois\n' }, 'Created file successfully: a.md'), false, ROOT);
    expect(summary.note).toBe('3 lignes');
    expect(summary.additions).toBeNull();
  });

  it('nomme le fichier d’un correctif qui n’en touche qu’un, et compte les autres', () => {
    const one = ['*** Begin Patch', '*** Update File: src/prix.ts', '@@', '-a', '+b', '+c', '*** End Patch'].join('\n');
    expect(summarizeTool(running('patch', { patchText: one }), true, ROOT)).toMatchObject({
      verb: 'applique un correctif',
      path: 'src/prix.ts',
      additions: 2,
      deletions: 1,
      note: null,
    });
    const two = `${one.replace('*** End Patch', '')}*** Add File: b.ts\n+x\n*** End Patch`;
    expect(summarizeTool(running('patch', { patchText: two }), true, ROOT)).toMatchObject({ path: null, note: '2 fichiers', additions: 3, deletions: 1 });
  });
});

describe('summarizeTool — commandes et recherches', () => {
  it('reprend la première ligne de la commande et signale un code de sortie non nul', () => {
    const content = 'error TS2322';
    const failed = summarizeTool(done('shell', { command: 'npx tsc --noEmit\n# vérifie les types' }, content, { exit: 2 }), false, ROOT);
    expect(failed).toMatchObject({ kind: 'shell', verb: 'exécute', target: 'npx tsc --noEmit', note: 'code 2', noteTone: 'err', path: null });
    expect(summarizeTool(done('shell', { command: 'ls' }, 'a', { exit: 0 }), false, ROOT).note).toBeNull();
  });

  it('signale un délai dépassé et une commande en arrière-plan', () => {
    expect(summarizeTool(done('shell', { command: 'sleep 999' }, '', { timeout: true }), false, ROOT)).toMatchObject({ note: 'délai dépassé', noteTone: 'warn' });
    expect(summarizeTool(running('shell', { command: 'npm run dev', background: true }), true, ROOT).note).toBe('arrière-plan');
  });

  it('compte les fichiers listés et les correspondances trouvées', () => {
    expect(summarizeTool(done('glob', { pattern: '**/*.ts' }, 'a.ts\nb.ts', { count: 2 }), false, ROOT)).toMatchObject({ verb: 'liste', target: '**/*.ts', note: '2 fichiers' });
    expect(summarizeTool(done('glob', { pattern: '*.rs' }, 'No files found'), false, ROOT).note).toBe('aucun fichier');
    expect(summarizeTool(done('grep', { pattern: 'TAUX' }, 'Found 1 matches', { matches: 1 }), false, ROOT).note).toBe('1 résultat');
    expect(summarizeTool(done('grep', { pattern: 'TAUX' }, 'No matches found', { matches: 0 }), false, ROOT).note).toBe('aucun résultat');
    expect(summarizeTool(running('grep', { pattern: 'TAUX' }), true, ROOT).note).toBeNull();
  });

  it('compte les résultats d’une recherche sur le web', () => {
    const text = '## [A](https://a.example/)\n\nUn.\n\n## [B](https://b.example/)\n\nDeux.';
    expect(summarizeTool(done('websearch', { query: 'vitest' }, text), false, ROOT)).toMatchObject({ verb: 'cherche sur le web', target: 'vitest', note: '2 résultats' });
  });
});

describe('summarizeTool — tâches, sous-agents, outils inconnus', () => {
  it('donne l’avancement de la liste de tâches', () => {
    const todos = [
      { content: 'a', status: 'completed' },
      { content: 'b', status: 'in_progress' },
      { content: 'c', status: 'pending' },
    ];
    expect(summarizeTool(done('todowrite', { todos }, 'Todos updated', { todos }), false, ROOT)).toMatchObject({
      kind: 'todo',
      verb: 'met à jour les tâches',
      target: null,
      note: '1/3',
    });
  });

  it('présente la délégation par sa description et son agent', () => {
    const summary = summarizeTool(running('subagent', { agent: 'explore', description: 'Cartographier les tests', prompt: '…' }), true, ROOT);
    expect(summary).toMatchObject({ kind: 'subagent', verb: 'délègue', target: 'Cartographier les tests', note: 'explore' });
  });

  it('décrit un outil inconnu par son nom, sans rien supposer de ses arguments', () => {
    const summary = summarizeTool(done('mcp_github_create_issue', { title: 'Bug', path: 'x' }, '{"id":1}'), false, ROOT);
    expect(summary).toMatchObject({ kind: 'other', verb: 'utilise', target: 'mcp_github_create_issue', path: null, note: null });
  });

  it('survit à des arguments, métadonnées et horaires mal formés', () => {
    const broken = {
      type: 'tool',
      id: 't1',
      name: 'shell',
      state: { status: 'completed', input: null, content: 'oups', metadata: [] },
      time: { created: 'hier' },
    } as unknown as ToolPart;
    expect(summarizeTool(broken, false, null)).toMatchObject({ kind: 'shell', verb: 'exécute', target: null, note: null, durationMs: null });
  });
});
