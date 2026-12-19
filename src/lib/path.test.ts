/** Tests de `path.ts` : chemins Windows et POSIX, sans jamais toucher au système de fichiers. */
import { describe, expect, it } from 'vitest';
import {
  basename,
  dirname,
  extname,
  joinPath,
  normalizePath,
  relativeTo,
  samePath,
  shortenPath,
} from '@/lib/path';

describe('normalizePath', () => {
  it.each<[string, string]>([
    ['C:\\a\\b\\', 'C:/a/b'],
    ['C:\\Users\\me\\projet', 'C:/Users/me/projet'],
    ['src\\app\\main.ts', 'src/app/main.ts'],
    ['C:\\Users/me\\projet/src', 'C:/Users/me/projet/src'],
  ])('remplace les antislashs par des slashs : %s → %s', (path, expected) => {
    expect(normalizePath(path)).toBe(expected);
  });

  it.each<[string, string]>([
    ['/home/me/projet/', '/home/me/projet'],
    ['src/app/', 'src/app'],
    ['src/app///', 'src/app'],
    ['C:\\Users\\me\\\\', 'C:/Users/me'],
    // Deux caractères : la garde qui épargne la racine « / » ne doit pas s'étendre à eux.
    ['a/', 'a'],
  ])('retire le ou les séparateurs finaux : %s → %s', (path, expected) => {
    expect(normalizePath(path)).toBe(expected);
  });

  it.each<[string, string]>([
    ['/', '/'],
    ['\\', '/'],
    ['C:/', 'C:/'],
    ['C:\\', 'C:/'],
    ['d:\\', 'd:/'],
  ])("conserve le slash d'une racine : %s → %s", (path, expected) => {
    expect(normalizePath(path)).toBe(expected);
  });

  it('renvoie tel quel un chemin déjà normalisé', () => {
    for (const path of ['C:/Users/me/projet', '/home/me/projet', 'src/app/main.ts', 'main.ts', '.', '']) {
      expect(normalizePath(path)).toBe(path);
    }
  });

  it('est idempotente', () => {
    for (const path of ['C:\\a\\b\\', 'C:\\', '/', '/home/me/', 'src\\app/', '\\\\serveur\\partage\\', '']) {
      const once = normalizePath(path);
      expect(normalizePath(once)).toBe(once);
    }
  });

  it('conserve la casse, les espaces et les accents', () => {
    expect(normalizePath('C:\\Users\\Zoé\\Mes documents\\Été 2026\\')).toBe('C:/Users/Zoé/Mes documents/Été 2026');
  });

  it("conserve le préfixe d'un chemin réseau (UNC)", () => {
    expect(normalizePath('\\\\serveur\\partage\\projet\\')).toBe('//serveur/partage/projet');
  });
});

describe('basename', () => {
  it.each<[string, string]>([
    ['C:\\Users\\me\\projet', 'projet'],
    ['src/app/main.ts', 'main.ts'],
    ['/usr/local/bin', 'bin'],
    ['/usr', 'usr'],
    ['main.ts', 'main.ts'],
    ['dossier/.gitignore', '.gitignore'],
  ])('renvoie le dernier segment : %s → %s', (path, expected) => {
    expect(basename(path)).toBe(expected);
  });

  it('ignore un séparateur final', () => {
    expect(basename('src/app/')).toBe('app');
    expect(basename('C:\\Users\\me\\projet\\')).toBe('projet');
  });

  it("renvoie la racine elle-même pour une racine, plutôt qu'une chaîne vide", () => {
    expect(basename('/')).toBe('/');
    expect(basename('C:/')).toBe('C:/');
    expect(basename('C:\\')).toBe('C:/');
  });

  it('renvoie une chaîne vide pour un chemin vide', () => {
    expect(basename('')).toBe('');
  });
});

describe('dirname', () => {
  it.each<[string, string]>([
    ['src/app/main.ts', 'src/app'],
    ['src/main.ts', 'src'],
    ['C:\\Users\\me\\projet\\main.ts', 'C:/Users/me/projet'],
    ['/home/me/projet', '/home/me'],
    // Un dossier d'une seule lettre reste un dossier parent.
    ['a/b.ts', 'a'],
  ])('renvoie le dossier parent : %s → %s', (path, expected) => {
    expect(dirname(path)).toBe(expected);
  });

  it('ignore un séparateur final', () => {
    expect(dirname('src/app/')).toBe('src');
    expect(dirname('C:\\Users\\me\\projet\\')).toBe('C:/Users/me');
  });

  it("renvoie une chaîne vide quand il n'y a pas de dossier parent", () => {
    expect(dirname('main.ts')).toBe('');
    expect(dirname('/')).toBe('');
    expect(dirname('')).toBe('');
  });

  it("remonte un chemin relatif dossier par dossier jusqu'à la chaîne vide", () => {
    const visited: string[] = [];
    // Borne de sécurité : si dirname n'atteignait plus la chaîne vide, le test doit échouer, pas boucler sans fin.
    for (
      let current = 'src/components/session/timeline.tsx';
      current !== '' && visited.length < 8;
      current = dirname(current)
    ) {
      visited.push(current);
    }
    expect(visited).toEqual([
      'src/components/session/timeline.tsx',
      'src/components/session',
      'src/components',
      'src',
    ]);
  });

  it('se recompose avec basename et joinPath', () => {
    for (const path of ['src/app/main.ts', 'C:/Users/me/projet', '/home/me/projet/README.md']) {
      expect(joinPath(dirname(path), basename(path))).toBe(path);
    }
  });
});

describe('extname', () => {
  it.each<[string, string]>([
    ['App.TSX', 'tsx'],
    ['src/app/main.ts', 'ts'],
    ['C:\\Users\\me\\Photo.JPeG', 'jpeg'],
    ['archive.tar.gz', 'gz'],
    ['.env.local', 'local'],
    // Un nom d'une seule lettre n'est pas un fichier caché.
    ['x.py', 'py'],
  ])("renvoie l'extension en minuscules, sans le point : %s → %s", (path, expected) => {
    expect(extname(path)).toBe(expected);
  });

  it.each(['.gitignore', 'src/.gitignore', 'C:\\projet\\.env'])(
    "ne prend pas le nom d'un fichier caché pour une extension : %s",
    (path) => {
      expect(extname(path)).toBe('');
    },
  );

  it.each(['README', 'src/Makefile', 'C:\\Users\\me\\projet'])(
    "renvoie une chaîne vide en l'absence d'extension : « %s »",
    (path) => {
      expect(extname(path)).toBe('');
    },
  );

  it('ne regarde que le dernier segment : les points des dossiers ne comptent pas', () => {
    expect(extname('C:\\projet.v2\\LICENSE')).toBe('');
    expect(extname('node_modules/highlight.js/README')).toBe('');
    expect(extname('node_modules/highlight.js/package.json')).toBe('json');
  });

  it('renvoie une chaîne vide quand le nom se termine par un point', () => {
    expect(extname('rapport.')).toBe('');
  });
});

describe('joinPath', () => {
  it('assemble les segments avec des slashs', () => {
    expect(joinPath('src', 'app', 'main.ts')).toBe('src/app/main.ts');
    expect(joinPath('/home/me', 'projet')).toBe('/home/me/projet');
  });

  it('normalise les séparateurs Windows de chaque segment', () => {
    expect(joinPath('C:\\Users\\me', 'projet', 'src\\main.ts')).toBe('C:/Users/me/projet/src/main.ts');
  });

  it('ignore les segments vides', () => {
    expect(joinPath('', 'src', '', 'main.ts', '')).toBe('src/main.ts');
    expect(joinPath('', '')).toBe('');
    expect(joinPath()).toBe('');
  });

  it('ne laisse pas de double slash aux jointures', () => {
    expect(joinPath('src/', '/app/', '/main.ts')).toBe('src/app/main.ts');
    expect(joinPath('C:\\Users\\me\\', '\\projet')).toBe('C:/Users/me/projet');
    expect(joinPath('src//app', 'main.ts')).toBe('src/app/main.ts');
  });

  it("s'appuie sur une racine sans doubler son slash", () => {
    expect(joinPath('/', 'usr', 'bin')).toBe('/usr/bin');
    expect(joinPath('C:\\', 'Users', 'me')).toBe('C:/Users/me');
  });

  it('renvoie un segment unique simplement normalisé', () => {
    expect(joinPath('src\\app\\')).toBe('src/app');
    expect(joinPath('/')).toBe('/');
    expect(joinPath('C:\\')).toBe('C:/');
  });

  it("conserve le préfixe « // » d'un chemin réseau (UNC)", () => {
    // `\\serveur\partage` et `\\wsl.localhost\Ubuntu` sont des racines Windows valides : réduire
    // « // » à « / » désignerait un tout autre dossier, à la racine du lecteur courant.
    expect(joinPath('\\\\serveur\\partage', 'projet')).toBe('//serveur/partage/projet');
    expect(joinPath('//wsl.localhost/Ubuntu/home/me', 'projet/src')).toBe('//wsl.localhost/Ubuntu/home/me/projet/src');
  });

  it('ne prend pas trois slashs ou plus pour un préfixe réseau', () => {
    // Ni Windows ni POSIX n'y voient un chemin réseau : c'est un chemin absolu ordinaire.
    expect(joinPath('///serveur/partage', 'projet')).toBe('/serveur/partage/projet');
  });
});

describe('samePath', () => {
  it('reconnaît deux écritures du même chemin', () => {
    expect(samePath('C:\\Users\\me\\projet', 'C:/Users/me/projet')).toBe(true);
    expect(samePath('C:/Users/me/projet/', 'C:/Users/me/projet')).toBe(true);
    expect(samePath('/home/me/projet', '/home/me/projet')).toBe(true);
  });

  it('ignore la casse, comme le système de fichiers de Windows', () => {
    expect(samePath('C:\\Users\\Me\\Projet', 'c:/users/me/projet')).toBe(true);
    expect(samePath('C:/Users/Zoé/Été', 'c:/users/ZOÉ/été')).toBe(true);
  });

  it('distingue deux chemins différents', () => {
    expect(samePath('C:/proj', 'C:/project')).toBe(false);
    expect(samePath('C:/proj', 'D:/proj')).toBe(false);
    expect(samePath('C:/proj/src', 'C:/proj')).toBe(false);
    expect(samePath('/home/me/projet', '/home/me/projets')).toBe(false);
  });

  it('compare aussi les racines', () => {
    expect(samePath('C:\\', 'c:/')).toBe(true);
    expect(samePath('/', '/')).toBe(true);
    expect(samePath('C:/', 'D:/')).toBe(false);
  });

  it.each<[string | null | undefined, string | null | undefined]>([
    [null, null],
    [undefined, undefined],
    [null, 'C:/proj'],
    ['C:/proj', null],
    [undefined, 'C:/proj'],
    ['C:/proj', undefined],
    ['', ''],
    ['', 'C:/proj'],
  ])("renvoie false dès qu'un des deux chemins manque : %s et %s", (a, b) => {
    expect(samePath(a, b)).toBe(false);
  });

  it('est symétrique', () => {
    const pairs: [string, string][] = [
      ['C:\\Users\\Me\\Projet\\', 'c:/users/me/projet'],
      ['C:/proj', 'C:/project'],
      ['/home/me', '/home/me/'],
    ];
    for (const [a, b] of pairs) {
      expect(samePath(a, b)).toBe(samePath(b, a));
    }
  });
});

describe('relativeTo', () => {
  it('rend relatif un chemin situé sous la racine', () => {
    expect(relativeTo('C:\\Users\\me\\projet', 'C:\\Users\\me\\projet\\src\\main.ts')).toBe('src/main.ts');
    expect(relativeTo('/home/me/projet', '/home/me/projet/README.md')).toBe('README.md');
    expect(relativeTo('src', 'src/app/main.ts')).toBe('app/main.ts');
  });

  it('accepte une racine terminée par un séparateur ou écrite avec des slashs', () => {
    expect(relativeTo('C:\\Users\\me\\projet\\', 'C:\\Users\\me\\projet\\src\\main.ts')).toBe('src/main.ts');
    expect(relativeTo('C:/Users/me/projet/', 'C:\\Users\\me\\projet\\src\\main.ts')).toBe('src/main.ts');
  });

  it('ignore la casse pour reconnaître la racine, mais conserve celle du chemin rendu', () => {
    expect(relativeTo('c:/users/ME/projet', 'C:/Users/me/Projet/Src/Main.ts')).toBe('Src/Main.ts');
  });

  it('renvoie « . » quand le chemin est la racine elle-même', () => {
    expect(relativeTo('C:/Users/me/projet', 'C:\\Users\\me\\projet')).toBe('.');
    expect(relativeTo('C:/Users/me/projet', 'c:/users/me/PROJET/')).toBe('.');
    expect(relativeTo('/', '/')).toBe('.');
    expect(relativeTo('C:\\', 'C:/')).toBe('.');
  });

  it('renvoie le chemin normalisé quand il est hors de la racine', () => {
    expect(relativeTo('C:/Users/me/projet', 'D:\\autre\\fichier.ts')).toBe('D:/autre/fichier.ts');
    expect(relativeTo('/home/me/projet', '/etc/hosts')).toBe('/etc/hosts');
    // Le dossier parent de la racine est dehors : pas de « .. ».
    expect(relativeTo('C:/Users/me/projet/src', 'C:\\Users\\me\\projet\\')).toBe('C:/Users/me/projet');
    // La racine ne compte qu'en tête : la retrouver plus loin dans le chemin ne suffit pas.
    expect(relativeTo('src', 'packages/app/src/main.ts')).toBe('packages/app/src/main.ts');
  });

  it('ne se laisse pas tromper par un dossier voisin dont le nom commence pareil', () => {
    expect(relativeTo('C:/proj', 'C:/project/main.ts')).toBe('C:/project/main.ts');
    expect(relativeTo('C:/proj', 'C:\\proj-old\\main.ts')).toBe('C:/proj-old/main.ts');
    expect(relativeTo('/home/me/app', '/home/me/application/main.ts')).toBe('/home/me/application/main.ts');
  });

  it.each([null, undefined, ''])('renvoie le chemin normalisé sans racine (%s)', (root) => {
    expect(relativeTo(root, 'C:\\Users\\me\\projet\\')).toBe('C:/Users/me/projet');
    expect(relativeTo(root, 'src\\main.ts')).toBe('src/main.ts');
    // Une racine absente n'est pas la racine « / » : un chemin absolu POSIX reste absolu.
    expect(relativeTo(root, '/etc/hosts')).toBe('/etc/hosts');
  });

  it('laisse un chemin déjà relatif tel quel, séparateurs normalisés', () => {
    expect(relativeTo('C:/Users/me/projet', 'src\\main.ts')).toBe('src/main.ts');
  });

  it("rend relatif un chemin situé sous la racine d'un disque", () => {
    // Une racine garde son slash final (« / », « C:/ ») : il ne doit pas compter deux fois.
    expect(relativeTo('/', '/usr/local/bin')).toBe('usr/local/bin');
    expect(relativeTo('C:\\', 'C:\\Users\\me\\main.ts')).toBe('Users/me/main.ts');
  });
});

describe('shortenPath', () => {
  it('renvoie tel quel un chemin assez court, séparateurs normalisés', () => {
    expect(shortenPath('src/app/main.ts')).toBe('src/app/main.ts');
    expect(shortenPath('C:\\Users\\me\\projet\\')).toBe('C:/Users/me/projet');
  });

  it('ne raccourcit pas un chemin qui atteint exactement la limite', () => {
    const path = `C:/Users/me/${'x'.repeat(36)}`;
    expect(path).toHaveLength(48);
    expect(shortenPath(path)).toBe(path);
    expect(shortenPath('src/app/main.ts', 15)).toBe('src/app/main.ts');
  });

  it('garde le début et la fin, et remplace le milieu par une ellipse', () => {
    expect(shortenPath('C:\\Users\\Administrator\\projets\\lutin\\src\\app', 20)).toBe('C:/Users/…/src/app');
    expect(shortenPath('src/components/session/timeline/message.tsx', 30)).toBe('src/components/…/message.tsx');
    expect(shortenPath('/home/zoe/projets/lutin/src/state/session-reducer.ts', 40)).toBe(
      '/home/…/src/state/session-reducer.ts',
    );
    // Quatre segments suffisent : c'est la forme la plus courante sous Windows (C:\Users\<nom>\<projet>).
    expect(shortenPath('C:\\Users\\Administrator\\projet-lutin', 24)).toBe('C:/Users/…/projet-lutin');
  });

  it('garde autant de segments de fin que la limite par défaut (48) le permet', () => {
    const path = 'C:\\Users\\Administrator\\AppData\\Local\\Programs\\lutin\\resources\\src\\app';
    // Avec « Local/ » en plus, le résultat ferait 49 caractères.
    expect(shortenPath(path)).toBe('C:/Users/…/Programs/lutin/resources/src/app');
  });

  it('garde le segment qui amène le résultat exactement à la limite', () => {
    const path = 'C:\\Users\\Administrator\\projets\\lutin\\src\\app';
    // « C:/Users/…/src/app » fait 18 caractères : à 18 il tient encore, à 17 il ne tient plus.
    expect(shortenPath(path, 18)).toBe('C:/Users/…/src/app');
    expect(shortenPath(path, 17)).toBe('C:/Users/…/app');
  });

  it("tronque par le début un chemin de trois segments ou moins, jusqu'à la limite exacte", () => {
    const fileName = `${'rapport-'.repeat(8)}final.md`;
    const short = shortenPath(fileName, 20);
    expect(short).toHaveLength(20);
    expect(short.startsWith('…')).toBe(true);
    expect(fileName.endsWith(short.slice(1))).toBe(true);

    expect(shortenPath(`C:\\${'x'.repeat(60)}`)).toBe(`…${'x'.repeat(47)}`);
    expect(shortenPath('/home/un-dossier-au-nom-vraiment-interminable', 16)).toBe('…nt-interminable');
    // La coupe se fait sur la forme normalisée : ni antislash ni séparateur final dans le résultat.
    expect(shortenPath('D:\\sauvegardes-2026\\lutin\\', 16)).toBe('…rdes-2026/lutin');
  });

  it('garde le dernier segment entier même quand il dépasse à lui seul la limite', () => {
    const fileName = `${'x'.repeat(50)}.ts`;
    expect(shortenPath(`C:\\Users\\me\\projet\\${fileName}`)).toBe(`C:/Users/…/${fileName}`);
  });

  it('respecte la limite dès que le début, « /…/ » et le dernier segment y tiennent', () => {
    const paths = [
      'C:/Users/Administrator/AppData/Local/Programs/lutin/resources/app.asar',
      '/home/zoe/projets/lutin/src/components/session/timeline/assistant-message.tsx',
      'src/components/session/timeline/message/assistant-message.tsx',
      'docs/api/openapi-2.4.2.json',
      `C:/${'x'.repeat(80)}`,
      `${'un-nom-de-fichier-interminable-'.repeat(4)}.md`,
    ];
    for (const path of paths) {
      for (const maxLength of [16, 24, 32, 40, 48, 64, 96]) {
        const short = shortenPath(path, maxLength);
        const context = `${path} (limite ${maxLength})`;
        if (path.length <= maxLength) {
          expect(short, context).toBe(path);
          continue;
        }
        expect(short, context).toContain('…');
        // Ce qui suit l'ellipse est toujours une fin authentique du chemin.
        expect(path.endsWith(short.slice(short.indexOf('…') + 1)), context).toBe(true);

        const segments = path.split('/');
        const last = segments.at(-1) ?? '';
        if (segments.length <= 3) {
          expect(short.length, context).toBeLessThanOrEqual(maxLength);
          continue;
        }
        const head = segments.slice(0, 2).join('/');
        expect(short.startsWith(`${head}/…/`), context).toBe(true);
        expect(short.endsWith(`/${last}`), context).toBe(true);
        if (head.length + '/…/'.length + last.length <= maxLength) {
          expect(short.length, context).toBeLessThanOrEqual(maxLength);
        }
      }
    }
  });
});
