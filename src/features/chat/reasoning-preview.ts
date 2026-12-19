/**
 * Aperçu d'une réflexion repliée : sa première ligne utile, débarrassée de la syntaxe
 * Markdown. Beaucoup de modèles ouvrent leur réflexion par un titre en gras, qui dit en
 * quelques mots à quoi ils pensent : c'est exactement ce qu'on veut lire d'un coup d'œil.
 */

const MAX_LENGTH = 140;

export function reasoningPreview(text: string): string {
  for (const row of text.split('\n')) {
    const line = row
      // Marqueurs de début de ligne : titres, citations, puces, numéros.
      .replace(/^\s*(?:#{1,6}\s+|>\s*|[-*+]\s+|\d+[.)]\s+)*/, '')
      // Emphase et code en ligne : on garde le texte, pas les signes. Un signe isolé ou pris
      // dans un mot (« src/**/*.ts », « 2 * 3 », « nom_de_variable ») n'est pas de l'emphase.
      .replace(/(\*\*|__)(?=\S)(.+?)(?<=\S)\1/g, '$2')
      .replace(/(?<![\w*/\\])([*_])(?=\S)(.+?)(?<=\S)\1(?![\w*/])/g, '$2')
      .replace(/`([^`]+)`/g, '$1')
      .replace(/\s+/g, ' ')
      .trim();
    // Une ligne faite seulement de ponctuation (« --- », « ``` ») ne dit rien.
    if (!/[\p{L}\p{N}]/u.test(line)) continue;
    return line.length > MAX_LENGTH ? `${line.slice(0, MAX_LENGTH - 1).trimEnd()}…` : line;
  }
  return '';
}
