import { describe, expect, it } from 'vitest';
import { COMPOSER_SHORTCUTS, countShortcuts, groupShortcuts } from '@/features/settings/shortcut-groups';
import type { ActionGroup } from '@/state/actions';

const action = (id: string, group: ActionGroup, keys?: string) => ({ id, title: `Action ${id}`, group, keys });

describe('regroupement des raccourcis', () => {
  it('ne garde que les actions qui ont un raccourci', () => {
    const groups = groupShortcuts([
      action('session.new', 'Conversation', 'Mod+N'),
      action('session.interrupt', 'Conversation'),
      action('app.restart', 'Application', '   '),
    ]);
    expect(groups).toEqual([
      { id: 'Conversation', title: 'Conversation', rows: [{ id: 'session.new', title: 'Action session.new', keys: 'Mod+N' }] },
    ]);
  });

  it('présente les groupes dans l’ordre de lecture, quel que soit l’ordre du registre', () => {
    const groups = groupShortcuts([
      action('palette.open', 'Application', 'Mod+K'),
      action('project.open', 'Projet', 'Mod+O'),
      action('workbench.toggle', 'Atelier', 'Mod+J'),
      action('view.chat', 'Affichage', 'Mod+1'),
      action('session.new', 'Conversation', 'Mod+N'),
    ]);
    expect(groups.map((group) => group.title)).toEqual(['Conversation', 'Affichage', 'Atelier', 'Projet', 'Application']);
  });

  it('garde les actions d’un groupe dans l’ordre du registre', () => {
    const groups = groupShortcuts([
      action('view.settings', 'Affichage', 'Mod+,'),
      action('session.new', 'Conversation', 'Mod+N'),
      action('view.chat', 'Affichage', 'Mod+1'),
    ]);
    expect(groups.find((group) => group.id === 'Affichage')?.rows.map((row) => row.id)).toEqual(['view.settings', 'view.chat']);
  });

  it('n’affiche pas un groupe sans raccourci', () => {
    const groups = groupShortcuts([action('session.new', 'Conversation', 'Mod+N'), action('project.close', 'Projet')]);
    expect(groups.map((group) => group.id)).toEqual(['Conversation']);
  });

  it('place à la fin un groupe ajouté plus tard au registre', () => {
    const groups = groupShortcuts([
      { id: 'debug.open', title: 'Ouvrir le journal', group: 'Diagnostic' as ActionGroup, keys: 'Mod+Alt+J' },
      action('session.new', 'Conversation', 'Mod+N'),
    ]);
    expect(groups.map((group) => group.id)).toEqual(['Conversation', 'Diagnostic']);
  });

  it('rend une liste vide pour un registre vide', () => {
    expect(groupShortcuts([])).toEqual([]);
  });
});

describe('raccourcis du compositeur', () => {
  it('couvre l’envoi, le retour à la ligne et les trois caractères déclencheurs', () => {
    expect(COMPOSER_SHORTCUTS.rows.map((row) => row.keys)).toEqual(['Enter', 'Shift+Enter', '/', '@', '!']);
  });

  it('précise que « / » et « ! » n’agissent qu’en début de message', () => {
    const noted = COMPOSER_SHORTCUTS.rows.filter((row) => row.note !== undefined).map((row) => row.keys);
    expect(noted).toEqual(['/', '!']);
  });

  it('donne à chaque ligne un identifiant unique', () => {
    const ids = COMPOSER_SHORTCUTS.rows.map((row) => row.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('nombre de raccourcis', () => {
  it('additionne les lignes de tous les groupes', () => {
    const groups = groupShortcuts([action('a', 'Conversation', 'Mod+A'), action('b', 'Atelier', 'Mod+B')]);
    expect(countShortcuts([...groups, COMPOSER_SHORTCUTS])).toBe(7);
    expect(countShortcuts([])).toBe(0);
  });
});
