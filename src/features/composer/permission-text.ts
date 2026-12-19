/**
 * Formulation des demandes de permission : ce que l'agent veut faire, dit en français.
 * Les actions sont les noms d'outils d'OpenCode v2 (les mêmes que dans `describeTool`).
 */

const ACTION_TITLES: ReadonlyMap<string, string> = new Map([
  ['shell', 'Exécuter une commande'],
  ['read', 'Lire un fichier'],
  ['edit', 'Modifier un fichier'],
  ['write', 'Écrire un fichier'],
  ['patch', 'Appliquer un correctif'],
  ['grep', 'Chercher dans les fichiers'],
  ['glob', 'Lister des fichiers'],
  ['webfetch', 'Consulter une page web'],
  ['websearch', 'Chercher sur le web'],
  ['external_directory', 'Accéder à un dossier hors du projet'],
  ['subagent', 'Déléguer à un sous-agent'],
  ['skill', 'Charger une compétence'],
  ['browser', 'Piloter le navigateur'],
  ['execute', 'Exécuter du code'],
  ['question', 'Poser une question'],
]);

/** Ce que l'agent demande à faire, à l'infinitif : « Exécuter une commande ». */
export function permissionTitle(action: string): string {
  const name = action.trim();
  // Outil inconnu (serveur MCP, extension) : son nom technique vaut mieux qu'une devinette.
  return ACTION_TITLES.get(name) ?? (name.length > 0 ? `Utiliser l’outil ${name}` : 'Utiliser un outil');
}

/** Raccourcis de la carte de permission, quand elle a le focus. */
export const PERMISSION_KEYS = { once: 'A', always: 'T', reject: 'R' } as const;

/** Réponse associée à une touche, ou `null`. Insensible à la casse, sans modificateur. */
export function replyForKey(key: string): 'once' | 'always' | 'reject' | null {
  const upper = key.toUpperCase();
  if (upper === PERMISSION_KEYS.once) return 'once';
  if (upper === PERMISSION_KEYS.always) return 'always';
  return upper === PERMISSION_KEYS.reject ? 'reject' : null;
}
