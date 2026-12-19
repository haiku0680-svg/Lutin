/** Filtre de texte des listes des réglages : insensible à la casse et aux accents. */

/** Forme de comparaison : minuscules, sans accents, espaces réduits. */
export function foldText(text: string): string {
  return (
    text
      .normalize('NFD')
      // Après décomposition, chaque accent est un signe combinant isolé (catégorie Unicode Mn).
      .replace(/\p{Mn}/gu, '')
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .trim()
  );
}

/**
 * Vrai si chaque mot de `query` se retrouve dans au moins un des champs. Une recherche vide
 * accepte tout ; les champs absents sont ignorés.
 */
export function matchesQuery(query: string, ...fields: (string | null | undefined)[]): boolean {
  const words = foldText(query).split(' ').filter((word) => word.length > 0);
  if (words.length === 0) return true;
  const haystack = fields
    .filter((field): field is string => typeof field === 'string')
    .map(foldText)
    .join('\n');
  return words.every((word) => haystack.includes(word));
}
