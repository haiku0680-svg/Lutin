/** Tests de `file-kind.ts` : la nature d'un fichier se lit sur son nom, puis sur son contenu. */
import { describe, expect, it } from 'vitest';
import { describeFileType, detectFileKind, iconKindFor, imageMime, isVectorImage, looksBinary } from '@/features/files/file-kind';

describe('extensions homonymes des propriétés d’Object', () => {
  it.each(['a.constructor', 'b.__proto__', 'c.tostring'])('ne les confond pas avec un type connu : %s', (path) => {
    expect(detectFileKind(path)).toBe('text');
    expect(imageMime(path)).toBe('application/octet-stream');
    expect(iconKindFor(path)).toBe('file');
    expect(describeFileType(path)).toMatch(/^Fichier /);
  });
});

describe('detectFileKind', () => {
  it.each(['public/icone.png', 'photo.JPG', 'a.jpeg', 'anim.gif', 'b.webp', 'public/logo.svg'])('reconnaît une image : %s', (path) => {
    expect(detectFileKind(path)).toBe('image');
  });

  it.each(['README.md', 'docs/architecture.MD', 'notes.markdown'])('reconnaît un document Markdown : %s', (path) => {
    expect(detectFileKind(path)).toBe('markdown');
  });

  it.each(['archive.zip', 'police.woff2', 'son.mp3', 'film.mp4', 'rapport.pdf', 'outil.exe', 'base.sqlite', '.DS_Store'])(
    'reconnaît un fichier binaire : %s',
    (path) => {
      expect(detectFileKind(path)).toBe('binary');
    },
  );

  it.each(['src/index.ts', 'package.json', '.gitignore', 'Makefile', 'LICENSE', 'scripts/build.ps1', 'inconnu.xyz', 'page.mdx'])(
    'tient tout le reste pour du texte : %s',
    (path) => {
      expect(detectFileKind(path)).toBe('text');
    },
  );
});

describe('imageMime', () => {
  it('donne le type attendu par le navigateur, quoi que dise le serveur', () => {
    expect(imageMime('public/logo.svg')).toBe('image/svg+xml');
    expect(imageMime('a.JPG')).toBe('image/jpeg');
    expect(imageMime('a.png')).toBe('image/png');
  });

  it('reste neutre pour un fichier qui n’est pas une image', () => {
    expect(imageMime('a.ts')).toBe('application/octet-stream');
  });
});

describe('isVectorImage', () => {
  it('ne reconnaît que le SVG', () => {
    expect(isVectorImage('public/logo.SVG')).toBe(true);
    expect(isVectorImage('public/icone.png')).toBe(false);
  });
});

describe('iconKindFor', () => {
  it.each<[string, string]>([
    ['src/index.ts', 'code'],
    ['styles/site.css', 'code'],
    ['data/recettes.json', 'data'],
    ['tsconfig.json', 'data'],
    ['docs/architecture.md', 'text'],
    ['LICENSE', 'text'],
    ['public/icone.png', 'image'],
    ['public/logo.svg', 'image'],
    ['scripts/build.ps1', 'shell'],
    ['Dockerfile', 'shell'],
    ['.gitignore', 'config'],
    ['.npmrc', 'config'],
    ['vite.config.ts', 'config'],
    ['config.yaml', 'config'],
    ['package-lock.json', 'lock'],
    ['Cargo.lock', 'lock'],
    ['.env', 'secret'],
    ['.env.local', 'secret'],
    ['cle.pem', 'secret'],
    ['export.csv', 'table'],
    ['archive.tar', 'archive'],
    ['son.mp3', 'audio'],
    ['film.mp4', 'video'],
    ['police.woff2', 'font'],
    ['outil.exe', 'binary'],
    ['inconnu.xyz', 'file'],
    ['sansextension', 'file'],
  ])('choisit l’icône de %s : %s', (path, expected) => {
    expect(iconKindFor(path)).toBe(expected);
  });
});

describe('describeFileType', () => {
  it.each<[string, string]>([
    ['src/index.ts', 'TypeScript'],
    ['app.tsx', 'TypeScript JSX'],
    ['README.md', 'Markdown'],
    ['public/logo.svg', 'Image SVG'],
    ['scripts/build.ps1', 'PowerShell'],
    ['Dockerfile', 'Dockerfile'],
    ['archive.7z', 'Archive 7Z'],
    ['son.flac', 'Audio FLAC'],
    ['inconnu.xyz', 'Fichier XYZ'],
    ['.gitignore', 'Fichier'],
  ])('nomme le type de %s : %s', (path, expected) => {
    expect(describeFileType(path)).toBe(expected);
  });
});

describe('looksBinary', () => {
  it('laisse passer du texte ordinaire, accents et tabulations compris', () => {
    expect(looksBinary('export const tva = 0.2;\n\t// Taux réduit : 5,5 %\r\n')).toBe(false);
  });

  it('laisse passer un fichier vide', () => {
    expect(looksBinary('')).toBe(false);
  });

  it('reconnaît un contenu binaire à son premier octet nul', () => {
    expect(looksBinary('PNG\u0000\u0001')).toBe(true);
  });

  it('reconnaît un contenu surtout fait d’octets hors UTF-8', () => {
    expect(looksBinary('����ab')).toBe(true);
  });

  it('tolère quelques caractères illisibles dans un long texte', () => {
    expect(looksBinary(`${'Un texte en vieil encodage, cr�� il y a longtemps. '.repeat(4)}`)).toBe(false);
  });

  it('accepte les séquences de couleur d’un journal de terminal', () => {
    expect(looksBinary('\u001b[32mok\u001b[0m tests réussis\n')).toBe(false);
  });

  it('ne juge que le début d’un très long contenu', () => {
    expect(looksBinary(`${'a'.repeat(9000)}\u0000`)).toBe(false);
  });
});
