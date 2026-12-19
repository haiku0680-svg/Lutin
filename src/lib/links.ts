/** Schémas qu'on accepte de confier au système : les mêmes que la portée accordée côté Tauri. */
const EXTERNAL_PROTOCOLS = new Set(['http:', 'https:', 'mailto:']);

/**
 * Forme canonique d'un lien qu'on peut ouvrir hors de l'app, ou `null` s'il doit être refusé.
 *
 * Le backend n'autorise que `http://…`, `https://…` et `mailto:…`, en minuscules. On passe donc
 * par l'analyseur d'URL, qui normalise le schéma (« HTTPS://… », « http:exemple.fr »), plutôt
 * que de laisser passer une forme que le backend refuserait ensuite sans explication.
 */
export function safeExternalUrl(raw: string): string | null {
  const text = raw.trim();
  // Un chemin Windows (« C:\projet\a.ts ») est une URL valide de schéma « c: » : on écarte
  // d'emblée ce qui ne commence pas par un schéma reconnu, sans même l'analyser.
  if (!/^(https?|mailto):/i.test(text)) return null;
  if (!URL.canParse(text)) return null;
  const url = new URL(text);
  return EXTERNAL_PROTOCOLS.has(url.protocol) ? url.href : null;
}

/**
 * Décode un lien relatif (« docs/mon%20fichier.md ») en chemin de fichier. Un lien mal encodé
 * est rendu tel quel : mieux vaut un chemin introuvable qu'une exception dans un gestionnaire de clic.
 */
export function linkToPath(href: string): string {
  const withoutFragment = href.split('#')[0] ?? href;
  try {
    return decodeURIComponent(withoutFragment);
  } catch (error) {
    if (error instanceof URIError) return withoutFragment;
    throw error;
  }
}
