/**
 * Ce qu'xterm doit savoir quand le shell tourne sous Windows.
 *
 * Le pseudo-terminal de Windows (ConPTY) réécrit lui-même l'écran après un changement de
 * taille. Avant le build 21376 il recoupe aussi les lignes : si xterm les recoupait de son
 * côté, l'affichage se dédoublerait. xterm adapte son comportement au numéro de build
 * qu'on lui annonce (option `windowsPty`). Le serveur OpenCode tourne sur la machine de
 * l'utilisateur : le système que voit le navigateur est donc aussi celui du shell.
 */

// Seul compte le côté du seuil 21376 : on annonce le dernier build de Windows 10 ou le
// premier de Windows 11, le navigateur ne donnant pas le numéro exact.
const WINDOWS_10_BUILD = 19_045;
const WINDOWS_11_BUILD = 22_000;

/** Première valeur de `platformVersion` qui désigne Windows 11 (documentation de Microsoft). */
const WINDOWS_11_PLATFORM_MAJOR = 13;

export interface WindowsPty {
  backend: 'conpty';
  buildNumber?: number;
}

/** Le chemin est-il un chemin Windows (lettre de lecteur ou partage réseau) ? */
export function isWindowsPath(path: string): boolean {
  return /^[A-Za-z]:[\\/]/.test(path) || /^(\\\\|\/\/)[^\\/]/.test(path);
}

/**
 * Numéro de build à annoncer d'après les indications du navigateur (`platform` et
 * `platformVersion` des User-Agent Client Hints). `undefined` quand on ne sait pas.
 */
export function windowsBuild(platform: unknown, platformVersion: unknown): number | undefined {
  if (platform !== 'Windows' || typeof platformVersion !== 'string') return undefined;
  const major = Number.parseInt(platformVersion, 10);
  // 0 désigne Windows 7 et 8, où ConPTY n'existe pas.
  if (!Number.isFinite(major) || major <= 0) return undefined;
  return major >= WINDOWS_11_PLATFORM_MAJOR ? WINDOWS_11_BUILD : WINDOWS_10_BUILD;
}

/** Option `windowsPty` d'xterm pour un terminal ouvert dans `directory`. */
export function windowsPtyFor(directory: string, build: number | undefined): WindowsPty | undefined {
  if (!isWindowsPath(directory)) return undefined;
  return build === undefined ? { backend: 'conpty' } : { backend: 'conpty', buildNumber: build };
}
