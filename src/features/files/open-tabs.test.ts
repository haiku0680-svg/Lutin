/** Tests de `open-tabs.ts` : ouverture, fermeture et libellés des onglets de l'aperçu. */
import { describe, expect, it } from 'vitest';
import { MAX_TABS, NO_TABS, tabLabels, tabsReducer, type TabsAction, type TabsState } from '@/features/files/open-tabs';

const run = (actions: readonly TabsAction[], from: TabsState = NO_TABS): TabsState => actions.reduce(tabsReducer, from);
const open = (path: string): TabsAction => ({ type: 'opened', path });

describe('tabsReducer', () => {
  it('ouvre un fichier dans un nouvel onglet et l’affiche', () => {
    expect(run([open('a.ts')])).toEqual({ order: ['a.ts'], recent: ['a.ts'], active: 'a.ts' });
  });

  it('ajoute les onglets à la suite', () => {
    const state = run([open('a.ts'), open('b.ts'), open('c.ts')]);
    expect(state.order).toEqual(['a.ts', 'b.ts', 'c.ts']);
    expect(state.active).toBe('c.ts');
  });

  it('revient à l’onglet d’un fichier déjà ouvert sans le déplacer', () => {
    const state = run([open('a.ts'), open('b.ts'), open('a.ts')]);
    expect(state.order).toEqual(['a.ts', 'b.ts']);
    expect(state.recent).toEqual(['a.ts', 'b.ts']);
    expect(state.active).toBe('a.ts');
  });

  it('ne change rien quand le fichier est déjà affiché', () => {
    const before = run([open('a.ts')]);
    expect(tabsReducer(before, open('a.ts'))).toBe(before);
  });

  it('n’ouvre jamais plus d’onglets que la limite', () => {
    const paths = Array.from({ length: MAX_TABS + 3 }, (_, index) => `f${index}.ts`);
    expect(run(paths.map(open)).order).toHaveLength(MAX_TABS);
  });

  it('cède la place de l’onglet consulté le moins récemment', () => {
    const paths = Array.from({ length: MAX_TABS }, (_, index) => `f${index}.ts`);
    // f0 est reconsulté : c'est f1 qui devient le plus ancien.
    const state = run([...paths.map(open), open('f0.ts'), open('nouveau.ts')]);
    expect(state.order).not.toContain('f1.ts');
    expect(state.order).toContain('f0.ts');
    expect(state.order[state.order.length - 1]).toBe('nouveau.ts');
    expect(state.active).toBe('nouveau.ts');
  });

  it('revient à l’onglet consulté juste avant quand on ferme l’onglet affiché', () => {
    const state = run([open('a.ts'), open('b.ts'), open('c.ts'), open('a.ts'), { type: 'closed', path: 'a.ts' }]);
    expect(state.order).toEqual(['b.ts', 'c.ts']);
    expect(state.active).toBe('c.ts');
  });

  it('garde l’onglet affiché quand on en ferme un autre', () => {
    const state = run([open('a.ts'), open('b.ts'), { type: 'closed', path: 'a.ts' }]);
    expect(state).toEqual({ order: ['b.ts'], recent: ['b.ts'], active: 'b.ts' });
  });

  it('n’affiche plus rien une fois le dernier onglet fermé', () => {
    expect(run([open('a.ts'), { type: 'closed', path: 'a.ts' }])).toEqual({ order: [], recent: [], active: null });
  });

  it('ne change rien quand on ferme un onglet inconnu', () => {
    const before = run([open('a.ts')]);
    expect(tabsReducer(before, { type: 'closed', path: 'z.ts' })).toBe(before);
  });

  it('ferme les autres onglets', () => {
    const state = run([open('a.ts'), open('b.ts'), open('c.ts'), { type: 'closed-others', path: 'b.ts' }]);
    expect(state).toEqual({ order: ['b.ts'], recent: ['b.ts'], active: 'b.ts' });
  });

  it('ferme tout', () => {
    expect(run([open('a.ts'), open('b.ts'), { type: 'closed-all' }])).toBe(NO_TABS);
  });
});

describe('tabLabels', () => {
  it('se contente du nom quand il est unique', () => {
    expect(tabLabels(['src/panier.ts', 'README.md'])).toEqual([
      { path: 'src/panier.ts', name: 'panier.ts' },
      { path: 'README.md', name: 'README.md' },
    ]);
  });

  it('ajoute le dossier quand deux onglets portent le même nom', () => {
    expect(tabLabels(['src/a/index.ts', 'src/b/index.ts'])).toEqual([
      { path: 'src/a/index.ts', name: 'index.ts', hint: 'a' },
      { path: 'src/b/index.ts', name: 'index.ts', hint: 'b' },
    ]);
  });

  it('allonge le dossier tant qu’il ne distingue pas', () => {
    expect(tabLabels(['web/src/index.ts', 'api/src/index.ts']).map((label) => label.hint)).toEqual(['web/src', 'api/src']);
  });

  it('laisse sans précision le fichier de la racine', () => {
    expect(tabLabels(['README.md', 'docs/README.md'])).toEqual([
      { path: 'README.md', name: 'README.md' },
      { path: 'docs/README.md', name: 'README.md', hint: 'docs' },
    ]);
  });

  it('distingue un dossier d’un autre plus profond qui finit pareil', () => {
    expect(tabLabels(['src/index.ts', 'lib/src/index.ts']).map((label) => label.hint)).toEqual(['src', 'lib/src']);
  });
});
