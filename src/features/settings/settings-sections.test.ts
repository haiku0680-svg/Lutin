import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SECTION,
  isSectionID,
  layoutForWidth,
  rovingTarget,
  sectionLabel,
  SECTIONS,
  STACKED_BELOW,
} from '@/features/settings/settings-sections';

describe('catalogue des sections', () => {
  it('donne un identifiant unique et un libellé à chaque section', () => {
    const ids = SECTIONS.map((section) => section.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const section of SECTIONS) expect(section.label.trim().length).toBeGreaterThan(0);
  });

  it('ouvre par défaut sur une section qui existe', () => {
    expect(isSectionID(DEFAULT_SECTION)).toBe(true);
  });

  it('reconnaît un identifiant de section et refuse le reste', () => {
    expect(isSectionID('mcp')).toBe(true);
    expect(isSectionID('MCP')).toBe(false);
    expect(isSectionID('')).toBe(false);
    expect(isSectionID(null)).toBe(false);
    expect(isSectionID(3)).toBe(false);
    expect(isSectionID({ id: 'mcp' })).toBe(false);
  });

  it('retrouve le libellé d’une section', () => {
    expect(sectionLabel('server')).toBe('Serveur OpenCode');
  });
});

describe('navigation au clavier dans la liste des sections', () => {
  it('avance avec bas ou droite, recule avec haut ou gauche', () => {
    expect(rovingTarget('ArrowDown', 2, 8)).toBe(3);
    expect(rovingTarget('ArrowRight', 2, 8)).toBe(3);
    expect(rovingTarget('ArrowUp', 2, 8)).toBe(1);
    expect(rovingTarget('ArrowLeft', 2, 8)).toBe(1);
  });

  it('boucle aux deux extrémités', () => {
    expect(rovingTarget('ArrowDown', 7, 8)).toBe(0);
    expect(rovingTarget('ArrowUp', 0, 8)).toBe(7);
  });

  it('saute au début et à la fin', () => {
    expect(rovingTarget('Home', 5, 8)).toBe(0);
    expect(rovingTarget('End', 5, 8)).toBe(7);
  });

  it('ignore les touches qui ne déplacent rien', () => {
    expect(rovingTarget('Enter', 2, 8)).toBeNull();
    expect(rovingTarget('a', 2, 8)).toBeNull();
    expect(rovingTarget('Tab', 2, 8)).toBeNull();
  });

  it('ne renvoie rien pour une liste vide', () => {
    expect(rovingTarget('ArrowDown', 0, 0)).toBeNull();
  });

  it('repart du premier onglet quand le rang courant est inconnu', () => {
    expect(rovingTarget('ArrowDown', -1, 8)).toBe(1);
    expect(rovingTarget('ArrowUp', 12, 8)).toBe(7);
  });

  it('reste sur place dans une liste d’un seul onglet', () => {
    expect(rovingTarget('ArrowDown', 0, 1)).toBe(0);
    expect(rovingTarget('ArrowUp', 0, 1)).toBe(0);
  });
});

describe('disposition selon la largeur', () => {
  it('garde la liste sur le côté tant qu’il y a la place', () => {
    expect(layoutForWidth(STACKED_BELOW)).toBe('side');
    expect(layoutForWidth(1312)).toBe('side');
  });

  it('empile la liste au-dessus du contenu quand la zone est étroite', () => {
    expect(layoutForWidth(STACKED_BELOW - 1)).toBe('stacked');
    expect(layoutForWidth(320)).toBe('stacked');
  });

  it('ne bascule pas sur une largeur pas encore mesurée', () => {
    expect(layoutForWidth(0)).toBe('side');
  });
});
