import { describe, expect, it } from 'vitest';
import { queryTerms } from '@/features/palette/fuzzy';
import { buildSections, indexEntries, rankEntries, scoreEntry, indexEntry, type PaletteSources, type Searchable } from '@/features/palette/results';

const action = (id: string, title: string, keywords?: string): Searchable => ({
  id: `action:${id}`,
  kind: 'action',
  title,
  keywords: keywords ? [keywords] : undefined,
});

const session = (id: string, title: string): Searchable => ({ id: `session:${id}`, kind: 'session', title, subtitle: 'fournil', subtitleRole: 'text' });

const file = (path: string): Searchable => {
  const slash = path.lastIndexOf('/');
  return {
    id: `file:${path}`,
    kind: 'file',
    title: path.slice(slash + 1),
    subtitle: slash === -1 ? '' : path.slice(0, slash),
    subtitleRole: 'path',
  };
};

const ACTIONS = indexEntries([
  action('session.new', 'Nouvelle conversation', 'créer session chat'),
  action('theme.next', 'Thème suivant', 'couleurs apparence'),
  action('view.settings', 'Aller aux réglages', 'préférences options thèmes'),
  action('workbench.terminal', 'Atelier : terminal', 'shell console'),
]);

function sources(overrides: Partial<PaletteSources<Searchable>> = {}): PaletteSources<Searchable> {
  return {
    recent: [],
    actions: ACTIONS,
    sessions: indexEntries([session('a', 'Remises sur les croissants'), session('b', 'TVA des viennoiseries')]),
    remoteSessions: [],
    projects: [],
    themes: indexEntries([
      { id: 'theme:phosphore', kind: 'theme', title: 'Phosphore', subtitle: 'Encre noire', subtitleRole: 'text' },
      { id: 'theme:papier', kind: 'theme', title: 'Papier', subtitle: 'Crème et vermillon', subtitleRole: 'text' },
    ]),
    models: [],
    agents: [],
    files: [],
    filesFresh: false,
    changes: [],
    ...overrides,
  };
}

const ids = (sections: ReturnType<typeof buildSections<Searchable>>): string[][] =>
  sections.map((section) => section.hits.map((hit) => hit.entry.id));

describe('scoreEntry', () => {
  it('cherche aussi dans les mots-clés, sans y mettre de surbrillance', () => {
    const hit = scoreEntry(ACTIONS[3]!, queryTerms('shell'), true);
    expect(hit).not.toBeNull();
    expect(hit?.titleRanges).toEqual([]);
  });

  it('préfère le titre aux mots-clés pour un même mot', () => {
    const inTitle = scoreEntry(indexEntry(action('x', 'Terminal')), ['terminal'], true);
    const inKeywords = scoreEntry(indexEntry(action('y', 'Console', 'terminal')), ['terminal'], true);
    expect(inTitle!.score).toBeGreaterThan(inKeywords!.score);
  });

  it('répartit la surbrillance d’un chemin entre le dossier et le nom', () => {
    const hit = scoreEntry(indexEntry(file('src/prix.ts')), queryTerms('src/prix'), false);
    expect(hit?.subtitleRanges).toEqual([{ start: 0, end: 3 }]);
    expect(hit?.titleRanges).toEqual([{ start: 0, end: 4 }]);
  });
});

describe('rankEntries', () => {
  it('classe du meilleur au moins bon, et garde l’ordre d’origine à égalité', () => {
    const items = indexEntries([action('1', 'Thème'), action('2', 'Un thème suivant'), action('3', 'Thème')]);
    expect(rankEntries(items, ['theme']).map((hit) => hit.entry.id)).toEqual(['action:1', 'action:3', 'action:2']);
  });
});

describe('buildSections', () => {
  it('sans saisie : récents, puis les autres actions, puis quelques conversations', () => {
    const recent = [ACTIONS[1]!];
    const sections = buildSections('all', [], sources({ recent }));
    expect(sections.map((section) => section.id)).toEqual(['recent', 'actions', 'sessions']);
    expect(ids(sections)[1]).not.toContain('action:theme.next');
  });

  it('en mode thèmes sans saisie, liste tous les thèmes', () => {
    expect(ids(buildSections('themes', [], sources()))).toEqual([['theme:phosphore', 'theme:papier']]);
  });

  it('masque les sections vides', () => {
    const sections = buildSections('all', queryTerms('viennoiseries'), sources());
    expect(sections.map((section) => section.id)).toEqual(['sessions']);
  });

  it('place en tête la section du meilleur résultat', () => {
    const sections = buildSections('all', queryTerms('papier'), sources());
    expect(sections[0]?.id).toBe('themes');
  });

  it('complète les conversations avec celles du serveur, sans doublon ni réordonnancement', () => {
    const remoteSessions = indexEntries([session('b', 'TVA des viennoiseries'), session('c', 'Remises anciennes')]);
    const sections = buildSections('sessions', queryTerms('remises'), sources({ remoteSessions }));
    expect(ids(sections)).toEqual([['session:a', 'session:c']]);
  });

  it('écarte les fichiers d’une frappe précédente qui ne correspondent plus', () => {
    const files = indexEntries([file('src/prix.ts'), file('src/panier.ts')]);
    const stale = buildSections('files', queryTerms('prix'), sources({ files, filesFresh: false }));
    expect(ids(stale)).toEqual([['file:src/prix.ts']]);
    // À jour, le choix du serveur est respecté même quand notre recherche ne l'explique pas.
    const fresh = buildSections('files', queryTerms('prix'), sources({ files, filesFresh: true }));
    expect(ids(fresh)).toEqual([['file:src/prix.ts', 'file:src/panier.ts']]);
  });

  it('borne chaque section de la recherche globale et compte le reste', () => {
    const many = indexEntries(Array.from({ length: 12 }, (_, index) => action(`a${index}`, `Action ${index}`)));
    const [first] = buildSections('all', queryTerms('action'), sources({ actions: many }));
    expect(first?.hits).toHaveLength(6);
    expect(first?.total).toBe(12);
  });
});
