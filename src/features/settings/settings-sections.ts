/** Catalogue des sections des réglages, et navigation au clavier dans leur liste. */

export const SECTIONS = [
  { id: 'appearance', label: 'Apparence' },
  { id: 'lutin', label: 'Le lutin' },
  { id: 'voice', label: 'Voix' },
  { id: 'server', label: 'Serveur OpenCode' },
  { id: 'models', label: 'Modèles et fournisseurs' },
  { id: 'extensions', label: 'Agents, commandes, compétences' },
  { id: 'mcp', label: 'Serveurs MCP' },
  { id: 'permissions', label: 'Autorisations' },
  { id: 'config', label: 'Configuration OpenCode' },
  { id: 'shortcuts', label: 'Raccourcis clavier' },
  { id: 'about', label: 'À propos' },
] as const;

export type SectionID = (typeof SECTIONS)[number]['id'];

export const DEFAULT_SECTION: SectionID = 'appearance';

export function isSectionID(value: unknown): value is SectionID {
  return typeof value === 'string' && SECTIONS.some((section) => section.id === value);
}

export function sectionLabel(id: SectionID): string {
  return SECTIONS.find((section) => section.id === id)?.label ?? id;
}

/**
 * Rang à rejoindre dans une liste de `count` onglets pour une touche donnée, ou `null` si
 * la touche ne concerne pas la liste. Les quatre flèches sont acceptées parce que la liste
 * est verticale ou horizontale selon la place disponible ; elle boucle à ses extrémités.
 */
export function rovingTarget(key: string, index: number, count: number): number | null {
  if (count <= 0) return null;
  const current = index < 0 || index >= count ? 0 : index;
  switch (key) {
    case 'ArrowDown':
    case 'ArrowRight':
      return (current + 1) % count;
    case 'ArrowUp':
    case 'ArrowLeft':
      return (current - 1 + count) % count;
    case 'Home':
      return 0;
    case 'End':
      return count - 1;
    default:
      return null;
  }
}

/** En dessous de cette largeur, la liste des sections passe au-dessus du contenu. */
export const STACKED_BELOW = 760;

export type SettingsLayout = 'side' | 'stacked';

export function layoutForWidth(width: number): SettingsLayout {
  // Une largeur nulle est celle d'un élément pas encore mesuré : on ne bascule pas pour si peu.
  return width > 0 && width < STACKED_BELOW ? 'stacked' : 'side';
}
