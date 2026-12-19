import { describe, expect, it } from 'vitest';
import { filterSaved, readSavedPermissions, savedPatch, validateSavedDraft } from '@/features/settings/saved-permissions';

const item = (id: string, action: string, resource: string, updated = 10) => ({
  id,
  projectID: 'prj',
  action,
  resource,
  time: { created: 1, updated },
});

describe('lecture des autorisations enregistrées', () => {
  it('donne un intitulé français et classe par action puis par motif', () => {
    const rows = readSavedPermissions([
      item('c', 'shell', 'npm *'),
      item('a', 'edit', 'src/*'),
      item('b', 'shell', 'git status *'),
    ]);
    expect(rows.map((row) => [row.title, row.resource])).toEqual([
      ['Exécuter une commande', 'git status *'],
      ['Exécuter une commande', 'npm *'],
      ['Modifier un fichier', 'src/*'],
    ]);
  });

  it('garde le nom d’une action inconnue', () => {
    expect(readSavedPermissions([item('a', 'github_search', '*')])[0]?.title).toBe('Utiliser l’outil github_search');
  });

  it('lit la date de modification, ou celle de création à défaut', () => {
    const rows = readSavedPermissions([
      item('a', 'edit', 'a', 42),
      { id: 'b', action: 'edit', resource: 'b', time: { created: 7 } },
      { id: 'c', action: 'edit', resource: 'c' },
    ]);
    expect(rows.map((row) => row.updated)).toEqual([42, 7, null]);
  });

  it('écarte les entrées illisibles et les doublons', () => {
    const rows = readSavedPermissions([
      null,
      'texte',
      { id: '', action: 'edit', resource: '*' },
      { id: 'x', action: 3, resource: '*' },
      item('a', 'edit', '*'),
      item('a', 'shell', '*'),
    ]);
    expect(rows.map((row) => row.id)).toEqual(['a']);
    expect(readSavedPermissions({ data: [] })).toEqual([]);
  });
});

describe('filtre des autorisations', () => {
  const rows = readSavedPermissions([item('a', 'shell', 'npm *'), item('b', 'edit', 'src/*')]);

  it('cherche dans l’action, son intitulé et le motif, sans tenir compte de la casse', () => {
    expect(filterSaved(rows, 'NPM').map((row) => row.id)).toEqual(['a']);
    expect(filterSaved(rows, 'modifier').map((row) => row.id)).toEqual(['b']);
    expect(filterSaved(rows, 'edit').map((row) => row.id)).toEqual(['b']);
  });

  it('rend tout quand le filtre est vide', () => {
    expect(filterSaved(rows, '  ')).toHaveLength(2);
  });
});

describe('modification d’une autorisation', () => {
  it('refuse une action vide ou à plusieurs mots, et un motif vide', () => {
    expect(validateSavedDraft({ action: ' ', resource: '*' }).action).toBe('Indiquez l’action autorisée.');
    expect(validateSavedDraft({ action: 'deux mots', resource: '*' }).action).toContain('sans espace');
    expect(validateSavedDraft({ action: 'shell', resource: '  ' }).resource).toContain('« * »');
    expect(validateSavedDraft({ action: 'shell', resource: 'npm *' })).toEqual({});
  });

  it('n’envoie que ce qui a changé', () => {
    const original = { action: 'shell', resource: 'npm *' };
    expect(savedPatch(original, { action: 'shell', resource: ' npm run * ' })).toEqual({ resource: 'npm run *' });
    expect(savedPatch(original, { action: 'edit', resource: 'npm *' })).toEqual({ action: 'edit' });
    expect(savedPatch(original, { action: ' shell ', resource: 'npm *' })).toBeNull();
  });
});
