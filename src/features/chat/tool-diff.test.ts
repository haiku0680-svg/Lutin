/** Tests de `tool-diff.ts` : d'où vient le diff d'un appel d'écriture. */
import { describe, expect, it } from 'vitest';
import { metadataDiffs, toolDiffs } from '@/features/chat/tool-diff';

const PATCH = ['Index: C:/projet/src/prix.ts', '--- C:/projet/src/prix.ts', '+++ C:/projet/src/prix.ts', '@@ -4,2 +4,2 @@', '-const taux = 0.2;', '+const taux = 0.055;', ' return ht;'].join('\n');

describe('metadataDiffs', () => {
  it('lit les diffs publiés par l’outil, avec ses propres comptes', () => {
    const metadata = { files: [{ file: 'C:/projet/src/prix.ts', patch: PATCH, status: 'modified', additions: 1, deletions: 1 }] };
    const diffs = metadataDiffs(metadata);
    expect(diffs).toHaveLength(1);
    expect(diffs[0]).toMatchObject({ path: 'C:/projet/src/prix.ts', status: 'modified', additions: 1, deletions: 1, numbered: true });
    expect(diffs[0]?.hunks[0]?.lines).toHaveLength(3);
  });

  it('compte lui-même les lignes quand l’outil ne les donne pas, et ignore les entrées sans chemin', () => {
    const diffs = metadataDiffs({ files: [{ file: 'a.ts', patch: PATCH, status: 'added' }, { patch: PATCH }, 'oups'] });
    expect(diffs).toHaveLength(1);
    expect(diffs[0]).toMatchObject({ status: 'added', additions: 1, deletions: 1 });
  });

  it('rend une liste vide sans métadonnées exploitables', () => {
    expect(metadataDiffs(undefined)).toEqual([]);
    expect(metadataDiffs({ files: 'non' })).toEqual([]);
    expect(metadataDiffs({ truncated: false })).toEqual([]);
  });
});

describe('toolDiffs', () => {
  it('ne concerne que les outils d’écriture', () => {
    expect(toolDiffs('read', { path: 'a.ts' }, { files: [{ file: 'a.ts', patch: PATCH }] }, '')).toEqual([]);
  });

  it('préfère le diff publié par l’outil à la reconstitution', () => {
    const input = { path: 'C:/projet/src/prix.ts', oldString: 'x', newString: 'y' };
    const metadata = { files: [{ file: 'C:/projet/src/prix.ts', patch: PATCH, status: 'modified', additions: 1, deletions: 1 }] };
    const diffs = toolDiffs('edit', input, metadata, 'Edited C:/projet/src/prix.ts (1 replacement)');
    expect(diffs[0]?.numbered).toBe(true);
    expect(diffs[0]?.hunks[0]?.lines[0]).toMatchObject({ kind: 'del', text: 'const taux = 0.2;', oldNumber: 4 });
  });

  it('reconstitue une modification à partir de l’avant et de l’après, sans numéros', () => {
    const input = { path: 'src/prix.ts', oldString: 'const taux = 0.2;\nreturn ht;', newString: 'const taux = 0.055;\nreturn ht;' };
    const diffs = toolDiffs('edit', input, {}, '');
    expect(diffs).toHaveLength(1);
    expect(diffs[0]).toMatchObject({ path: 'src/prix.ts', status: 'modified', additions: 1, deletions: 1, numbered: false });
  });

  it('attend que les deux extraits soient là pour reconstituer une modification', () => {
    expect(toolDiffs('edit', { path: 'src/prix.ts', oldString: 'a' }, {}, '')).toEqual([]);
    expect(toolDiffs('edit', { oldString: 'a', newString: 'b' }, {}, '')).toEqual([]);
    expect(toolDiffs('edit', 'pas un objet', {}, '')).toEqual([]);
  });

  it('présente un fichier écrit comme une suite d’ajouts', () => {
    const created = toolDiffs('write', { path: 'docs/notes.md', content: '# Notes\nÀ faire\n' }, { truncated: false }, 'Created file successfully: docs/notes.md');
    expect(created[0]).toMatchObject({ path: 'docs/notes.md', status: 'added', additions: 2, deletions: 0, numbered: true });
    const rewritten = toolDiffs('write', { path: 'docs/notes.md', content: 'x' }, {}, 'Wrote file successfully: docs/notes.md');
    expect(rewritten[0]?.status).toBe('modified');
  });

  it('lit le correctif des arguments quand les métadonnées n’ont pas de diff', () => {
    const patchText = ['*** Begin Patch', '*** Update File: src/prix.ts', '@@', '-a', '+b', '*** End Patch'].join('\n');
    const diffs = toolDiffs('patch', { patchText }, {}, '');
    expect(diffs.map((diff) => [diff.path, diff.additions, diff.deletions])).toEqual([['src/prix.ts', 1, 1]]);
  });

  it('garde les fichiers annoncés même sans contenu de diff', () => {
    const diffs = toolDiffs('patch', {}, { files: [{ file: 'src/prix.ts', status: 'deleted', additions: 0, deletions: 12 }] }, '');
    expect(diffs).toEqual([{ path: 'src/prix.ts', status: 'deleted', movedTo: null, additions: 0, deletions: 12, hunks: [], numbered: true }]);
  });
});
