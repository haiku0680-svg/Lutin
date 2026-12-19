/**
 * Ce que Lutin sait de lui-même. La version vient de `package.json`, seule source disponible
 * côté interface : le backend n'expose pas encore celle de l'application installée.
 */
import { version } from '@/../package.json';

export const LUTIN_VERSION: string = version;

export const LUTIN_TAGLINE = 'Un bureau pour OpenCode';

export const OPENCODE_DOCS_URL = 'https://opencode.ai/docs';

/** openhop : outil externe et indépendant, jamais embarqué ni lancé par Lutin. */
export const OPENHOP_URL = 'https://openhop.cfd/';
export const OPENHOP_DOWNLOAD_URL = 'https://openhop.cfd/download/openhop.exe';

/** Forme courte d'une adresse pour un texte de lien : `https://opencode.ai/docs` → `opencode.ai/docs`. */
export function linkLabel(url: string): string {
  return url.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').replace(/\/+$/, '');
}
