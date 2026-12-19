/** Tests de `file-paths.ts` : tout ce qui arrive d'ailleurs doit finir en chemin relatif au projet. */
import { describe, expect, it } from 'vitest';
import {
  ancestorsOf,
  changedPath,
  collapseDots,
  isWithin,
  nativePath,
  pathSegments,
  resolveDocumentLink,
  resolveFocusPath,
  ROOT,
} from '@/features/files/file-paths';

const PROJECT = 'C:\\Users\\me\\fournil';

describe('ancestorsOf', () => {
  it('donne les dossiers parents, du plus proche de la racine au plus profond', () => {
    expect(ancestorsOf('src/utils/format.ts')).toEqual(['src', 'src/utils']);
  });

  it('ne donne rien pour un fichier à la racine', () => {
    expect(ancestorsOf('README.md')).toEqual([]);
  });
});

describe('isWithin', () => {
  it('range tout chemin dans la racine', () => {
    expect(isWithin(ROOT, 'src/a.ts')).toBe(true);
  });

  it('accepte le dossier lui-même et ses descendants', () => {
    expect(isWithin('src', 'src')).toBe(true);
    expect(isWithin('src', 'src/utils/format.ts')).toBe(true);
  });

  it('ne confond pas un dossier avec un voisin au nom plus long', () => {
    expect(isWithin('src', 'src-old/a.ts')).toBe(false);
  });
});

describe('collapseDots', () => {
  it.each<[string, string]>([
    ['src/./a.ts', 'src/a.ts'],
    ['src/utils/../a.ts', 'src/a.ts'],
    ['./a.ts', 'a.ts'],
    ['src//a.ts', 'src/a.ts'],
    ['C:/a/b/../c', 'C:/a/c'],
    ['/home/me/./x', '/home/me/x'],
  ])('résout « %s » en « %s »', (path, expected) => {
    expect(collapseDots(path)).toBe(expected);
  });

  it('refuse un chemin qui remonte au-dessus de son point de départ', () => {
    expect(collapseDots('../a.ts')).toBeNull();
    expect(collapseDots('src/../../a.ts')).toBeNull();
    expect(collapseDots('C:/..')).toBeNull();
  });
});

describe('resolveFocusPath', () => {
  it('garde tel quel un chemin relatif au projet', () => {
    expect(resolveFocusPath(PROJECT, 'src/panier.ts')).toEqual({ ok: true, path: 'src/panier.ts', directory: false });
  });

  it('accepte les séparateurs de Windows', () => {
    expect(resolveFocusPath(PROJECT, 'src\\utils\\format.ts')).toMatchObject({ ok: true, path: 'src/utils/format.ts' });
  });

  it('rend relatif un chemin absolu situé dans le projet, sans tenir compte de la casse', () => {
    expect(resolveFocusPath(PROJECT, 'c:\\users\\ME\\fournil\\src\\tva.ts')).toMatchObject({ ok: true, path: 'src/tva.ts' });
    expect(resolveFocusPath('/home/me/fournil', '/home/me/fournil/src/tva.ts')).toMatchObject({ ok: true, path: 'src/tva.ts' });
  });

  it('signale un chemin absolu situé hors du projet', () => {
    expect(resolveFocusPath(PROJECT, 'C:\\Windows\\system.ini')).toEqual({
      ok: false,
      reason: 'outside',
      display: 'C:/Windows/system.ini',
    });
  });

  it('ne prend pas un dossier voisin au nom plus long pour le projet', () => {
    expect(resolveFocusPath(PROJECT, 'C:\\Users\\me\\fournil-old\\a.ts')).toMatchObject({ ok: false, reason: 'outside' });
  });

  it('signale un chemin relatif qui sort du projet', () => {
    expect(resolveFocusPath(PROJECT, '../ailleurs/a.ts')).toMatchObject({ ok: false, reason: 'outside' });
  });

  it('résout les segments « . » et « .. »', () => {
    expect(resolveFocusPath(PROJECT, './src/utils/../prix.ts')).toMatchObject({ ok: true, path: 'src/prix.ts' });
    expect(resolveFocusPath(PROJECT, 'C:/Users/me/fournil/src/../README.md')).toMatchObject({ ok: true, path: 'README.md' });
  });

  it('refuse un chemin vide', () => {
    expect(resolveFocusPath(PROJECT, '   ')).toEqual({ ok: false, reason: 'empty', display: '' });
  });

  it('reconnaît le projet lui-même comme un dossier', () => {
    expect(resolveFocusPath(PROJECT, PROJECT)).toEqual({ ok: true, path: ROOT, directory: true });
    expect(resolveFocusPath(PROJECT, '.')).toEqual({ ok: true, path: ROOT, directory: true });
  });

  it('prend un chemin terminé par un séparateur pour un dossier', () => {
    expect(resolveFocusPath(PROJECT, 'src/utils/')).toEqual({ ok: true, path: 'src/utils', directory: true });
  });

  it('transmet la ligne demandée', () => {
    expect(resolveFocusPath(PROJECT, 'src/tva.ts', 12)).toEqual({ ok: true, path: 'src/tva.ts', line: 12, directory: false });
  });

  it('lit une ligne accolée au chemin', () => {
    expect(resolveFocusPath(PROJECT, 'src/tva.ts:12')).toMatchObject({ path: 'src/tva.ts', line: 12 });
    expect(resolveFocusPath(PROJECT, 'src/tva.ts:12:5')).toMatchObject({ path: 'src/tva.ts', line: 12 });
    expect(resolveFocusPath(PROJECT, 'src/tva.ts#L7')).toMatchObject({ path: 'src/tva.ts', line: 7 });
    expect(resolveFocusPath(PROJECT, 'src/tva.ts#L7-L9')).toMatchObject({ path: 'src/tva.ts', line: 7 });
    expect(resolveFocusPath(PROJECT, 'C:\\Users\\me\\fournil\\src\\tva.ts:3')).toMatchObject({ path: 'src/tva.ts', line: 3 });
  });

  it('préfère la ligne demandée explicitement à celle du chemin', () => {
    expect(resolveFocusPath(PROJECT, 'src/tva.ts:12', 4)).toMatchObject({ path: 'src/tva.ts', line: 4 });
  });

  it('ignore une ligne nulle ou négative', () => {
    expect(resolveFocusPath(PROJECT, 'src/tva.ts', 0)).toEqual({ ok: true, path: 'src/tva.ts', directory: false });
  });

  it('ne prend pas la lettre d’un lecteur pour un nom de fichier', () => {
    expect(resolveFocusPath('C:/', 'C:/12')).toMatchObject({ ok: true, path: '12' });
  });

  it('décode une adresse « file: »', () => {
    expect(resolveFocusPath(PROJECT, 'file:///C:/Users/me/fournil/docs/mon%20plan.md')).toMatchObject({
      ok: true,
      path: 'docs/mon plan.md',
    });
    expect(resolveFocusPath('/home/me/fournil', 'file:///home/me/fournil/a.ts')).toMatchObject({ ok: true, path: 'a.ts' });
  });
});

describe('resolveDocumentLink', () => {
  it('laisse les liens du web au navigateur', () => {
    expect(resolveDocumentLink(PROJECT, 'docs/a.md', 'https://exemple.fr/page')).toEqual({ kind: 'external' });
    expect(resolveDocumentLink(PROJECT, 'docs/a.md', 'mailto:moi@exemple.fr')).toEqual({ kind: 'external' });
  });

  it('ignore une ancre interne au document', () => {
    expect(resolveDocumentLink(PROJECT, 'docs/a.md', '#installation')).toEqual({ kind: 'none' });
  });

  it('résout un lien relatif depuis le dossier du document', () => {
    expect(resolveDocumentLink(PROJECT, 'docs/architecture.md', '../src/panier.ts')).toEqual({ kind: 'path', path: 'src/panier.ts' });
    expect(resolveDocumentLink(PROJECT, 'docs/architecture.md', 'notes.md')).toEqual({ kind: 'path', path: 'docs/notes.md' });
    expect(resolveDocumentLink(PROJECT, 'README.md', './docs/architecture.md')).toEqual({ kind: 'path', path: 'docs/architecture.md' });
  });

  it('fait partir un lien commençant par « / » de la racine du projet', () => {
    expect(resolveDocumentLink(PROJECT, 'docs/a.md', '/src/tva.ts')).toEqual({ kind: 'path', path: 'src/tva.ts' });
  });

  it('lit la ligne visée et écarte le reste de l’ancre et de la requête', () => {
    expect(resolveDocumentLink(PROJECT, 'README.md', 'src/tva.ts#L8')).toEqual({ kind: 'path', path: 'src/tva.ts', line: 8 });
    expect(resolveDocumentLink(PROJECT, 'README.md', 'docs/a.md#titre')).toEqual({ kind: 'path', path: 'docs/a.md' });
    expect(resolveDocumentLink(PROJECT, 'README.md', 'public/logo.svg?raw=1')).toEqual({ kind: 'path', path: 'public/logo.svg' });
  });

  it('décode les caractères encodés une seule fois', () => {
    expect(resolveDocumentLink(PROJECT, 'README.md', 'docs/mon%20plan.md')).toEqual({ kind: 'path', path: 'docs/mon plan.md' });
    expect(resolveDocumentLink(PROJECT, 'README.md', 'docs/100%2525.md')).toEqual({ kind: 'path', path: 'docs/100%25.md' });
  });

  it('garde tel quel un nom contenant un « % » isolé', () => {
    expect(resolveDocumentLink(PROJECT, 'README.md', 'docs/100%.md')).toEqual({ kind: 'path', path: 'docs/100%.md' });
  });

  it('refuse un lien qui sort du projet', () => {
    expect(resolveDocumentLink(PROJECT, 'README.md', '../secret.txt')).toEqual({ kind: 'none' });
    expect(resolveDocumentLink(PROJECT, 'README.md', 'C:/Windows/system.ini')).toEqual({ kind: 'none' });
  });

  it('accepte un chemin absolu situé dans le projet', () => {
    expect(resolveDocumentLink(PROJECT, 'README.md', 'C:/Users/me/fournil/src/tva.ts')).toEqual({ kind: 'path', path: 'src/tva.ts' });
    expect(resolveDocumentLink(PROJECT, 'README.md', 'file:///C:/Users/me/fournil/docs/mon%20plan.md')).toEqual({
      kind: 'path',
      path: 'docs/mon plan.md',
    });
  });

  it('refuse les autres schémas', () => {
    expect(resolveDocumentLink(PROJECT, 'README.md', 'javascript:alert(1)')).toEqual({ kind: 'none' });
    expect(resolveDocumentLink(PROJECT, 'README.md', 'ftp://exemple.fr/a')).toEqual({ kind: 'none' });
  });
});

describe('changedPath', () => {
  it('rend relatif un chemin absolu du projet', () => {
    expect(changedPath(PROJECT, 'C:\\Users\\me\\fournil\\src\\tva.ts')).toBe('src/tva.ts');
  });

  it('résout un chemin relatif depuis le dossier de l’événement', () => {
    expect(changedPath(PROJECT, 'tva.ts', 'C:\\Users\\me\\fournil\\src')).toBe('src/tva.ts');
  });

  it('résout un chemin relatif depuis le projet quand l’événement ne dit rien', () => {
    expect(changedPath(PROJECT, 'src\\tva.ts')).toBe('src/tva.ts');
  });

  it('désigne le projet lui-même par la racine', () => {
    expect(changedPath(PROJECT, 'C:/Users/me/fournil')).toBe(ROOT);
  });

  it('écarte ce qui change hors du projet', () => {
    expect(changedPath(PROJECT, 'C:\\Users\\me\\autre\\a.ts')).toBeNull();
    expect(changedPath(PROJECT, 'a.ts', 'C:\\Users\\me\\autre')).toBeNull();
    expect(changedPath(PROJECT, '')).toBeNull();
  });
});

describe('nativePath', () => {
  it('reprend les antislashs d’un dossier Windows', () => {
    expect(nativePath(PROJECT, 'src/utils/format.ts')).toBe('C:\\Users\\me\\fournil\\src\\utils\\format.ts');
  });

  it('garde les slashs d’un dossier POSIX', () => {
    expect(nativePath('/home/me/fournil/', 'src/a.ts')).toBe('/home/me/fournil/src/a.ts');
  });

  it('renvoie le dossier lui-même pour la racine', () => {
    expect(nativePath(PROJECT, ROOT)).toBe(PROJECT);
  });

  it('ne double pas le séparateur d’une racine de disque', () => {
    expect(nativePath('C:\\', 'a.ts')).toBe('C:\\a.ts');
    expect(nativePath('/', 'a.ts')).toBe('/a.ts');
  });
});

describe('pathSegments', () => {
  it('cumule le chemin segment par segment', () => {
    expect(pathSegments('src/utils/format.ts')).toEqual([
      { name: 'src', path: 'src' },
      { name: 'utils', path: 'src/utils' },
      { name: 'format.ts', path: 'src/utils/format.ts' },
    ]);
  });

  it('ne donne rien pour la racine', () => {
    expect(pathSegments(ROOT)).toEqual([]);
  });
});
