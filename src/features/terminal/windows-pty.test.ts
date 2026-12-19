/** Tests de ce qu'on annonce à xterm sur le pseudo-terminal de Windows. */
import { describe, expect, it } from 'vitest';
import { isWindowsPath, windowsBuild, windowsPtyFor } from '@/features/terminal/windows-pty';

/** Build à partir duquel xterm recoupe lui-même les lignes au redimensionnement. */
const XTERM_REFLOW_BUILD = 21_376;

describe('isWindowsPath', () => {
  it.each<[string]>([['C:\\Users\\me\\projet'], ['d:/projets/fournil'], ['\\\\serveur\\partage\\projet'], ['//serveur/partage']])(
    'reconnaît un chemin Windows : %s',
    (path) => {
      expect(isWindowsPath(path)).toBe(true);
    },
  );

  it.each<[string]>([['/home/me/projet'], ['/'], ['~/projet'], ['projet'], [''], ['C:'], ['c-est-un-dossier:/x']])(
    'ne prend pas pour Windows : « %s »',
    (path) => {
      expect(isWindowsPath(path)).toBe(false);
    },
  );
});

describe('windowsBuild', () => {
  it('place Windows 10 sous le seuil où xterm recoupe les lignes', () => {
    for (const version of ['1.0.0', '8.0.0', '10.0.0']) {
      expect(windowsBuild('Windows', version)).toBeLessThan(XTERM_REFLOW_BUILD);
    }
  });

  it('place Windows 11 au-dessus du seuil', () => {
    for (const version of ['13.0.0', '15.0.0', '19.0.0']) {
      expect(windowsBuild('Windows', version)).toBeGreaterThanOrEqual(XTERM_REFLOW_BUILD);
    }
  });

  it('ne dit rien pour Windows 7 et 8, sans ConPTY', () => {
    expect(windowsBuild('Windows', '0.1.0')).toBeUndefined();
    expect(windowsBuild('Windows', '0.3.0')).toBeUndefined();
  });

  it('ne dit rien pour un autre système', () => {
    expect(windowsBuild('macOS', '14.5.0')).toBeUndefined();
    expect(windowsBuild('Linux', '6.8.0')).toBeUndefined();
  });

  it('ne dit rien quand le navigateur ne renseigne pas la version', () => {
    for (const version of [undefined, null, '', 'inconnue', 15, {}]) {
      expect(windowsBuild('Windows', version)).toBeUndefined();
    }
    expect(windowsBuild(undefined, '15.0.0')).toBeUndefined();
  });
});

describe('windowsPtyFor', () => {
  it('annonce ConPTY et le build pour un dossier Windows', () => {
    expect(windowsPtyFor('C:\\projets\\fournil', 19_045)).toEqual({ backend: 'conpty', buildNumber: 19_045 });
  });

  it('annonce ConPTY sans build quand la version de Windows est inconnue', () => {
    expect(windowsPtyFor('C:\\projets\\fournil', undefined)).toEqual({ backend: 'conpty' });
  });

  it('ne change rien pour un dossier POSIX', () => {
    expect(windowsPtyFor('/home/me/fournil', 22_000)).toBeUndefined();
    expect(windowsPtyFor('/home/me/fournil', undefined)).toBeUndefined();
  });
});
