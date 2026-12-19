/** Tests de `file-attachments.ts` : fichiers glissés, collés ou choisis devenus pièces jointes. */
import { describe, expect, it } from 'vitest';
import {
  attachmentFromData,
  attachmentFromPath,
  canPreviewPath,
  carriesFiles,
  containsPoint,
  formatSize,
  isImage,
  MAX_FILE_BYTES,
  MAX_FILES,
  MAX_INLINE_BYTES,
  mergeFiles,
  pastedName,
  pasteTakesFiles,
  pathNote,
  pathToFileUri,
  problemSummary,
  sizeProblem,
  toPromptFiles,
  withoutFile,
  type AttachedFile,
} from '@/features/composer/file-attachments';

const file = (uri: string): AttachedFile => ({ uri, name: uri, path: null, size: 1, kind: 'file', preview: null });

describe('pathToFileUri', () => {
  it('convertit un chemin Windows en adresse file:/// encodée', () => {
    expect(pathToFileUri('C:\\Users\\Me\\Mes documents\\plan #2.pdf')).toBe(
      'file:///C:/Users/Me/Mes%20documents/plan%20%232.pdf',
    );
  });

  it('garde les chemins POSIX et réseau', () => {
    expect(pathToFileUri('/home/moi/a.txt')).toBe('file:///home/moi/a.txt');
    expect(pathToFileUri('\\\\serveur\\partage\\a.txt')).toBe('file://serveur/partage/a.txt');
  });
});

describe('formatSize', () => {
  it('écrit les tailles à la française', () => {
    expect(formatSize(512)).toBe('512 o');
    expect(formatSize(3.4 * 1024)).toBe('3,4 Ko');
    expect(formatSize(12 * 1024 * 1024)).toBe('12 Mo');
    expect(formatSize(1.5 * 1024 * 1024 * 1024)).toBe('1,5 Go');
  });
});

describe('sizeProblem', () => {
  it('accepte jusqu’à la limite, refuse au-delà avec un message clair', () => {
    expect(sizeProblem('a.bin', MAX_FILE_BYTES, false)).toBeNull();
    expect(sizeProblem('a.bin', MAX_FILE_BYTES + 1, false)).toBe('« a.bin » pèse 20 Mo : la limite est de 20 Mo par fichier.');
  });

  it('un contenu sans chemin a une limite plus basse (il voyage en base64)', () => {
    expect(sizeProblem('c.png', MAX_INLINE_BYTES + 1, true)).toContain('15 Mo');
    expect(sizeProblem('c.png', MAX_INLINE_BYTES + 1, false)).toBeNull();
  });
});

describe('détection des images', () => {
  it('se fie au type MIME, sinon à l’extension', () => {
    expect(isImage('image/png', 'sans-nom')).toBe(true);
    expect(isImage('application/pdf', 'faux.png')).toBe(false);
    expect(isImage('', 'Capture.JPG')).toBe(true);
    expect(isImage('', 'notes.txt')).toBe(false);
  });

  it('ne demande une vignette au backend que pour les formats qu’il lit', () => {
    expect(canPreviewPath('C:/a/b.webp')).toBe(true);
    expect(canPreviewPath('C:/a/b.svg')).toBe(false);
    expect(canPreviewPath('C:/a/.env')).toBe(false);
  });
});

describe('attachmentFromPath', () => {
  it('un fichier devient une pièce jointe file:/// avec son nom et sa taille', () => {
    expect(attachmentFromPath({ path: 'C:\\p\\photo.png', size: 2048, directory: false, missing: false })).toEqual({
      ok: true,
      file: { uri: 'file:///C:/p/photo.png', name: 'photo.png', path: 'C:\\p\\photo.png', size: 2048, kind: 'image', preview: null },
    });
  });

  it('un dossier est accepté sans taille', () => {
    const result = attachmentFromPath({ path: 'C:/p/src', size: null, directory: true, missing: false });
    expect(result.ok && result.file.kind).toBe('directory');
    expect(result.ok && result.file.size).toBeNull();
  });

  it('refuse un chemin introuvable', () => {
    expect(attachmentFromPath({ path: 'C:/p/x', size: null, directory: false, missing: true })).toEqual({
      ok: false,
      problem: '« x » est introuvable ou illisible.',
    });
  });

  it('accepte un fichier trop lourd pour le serveur, transmis par son chemin', () => {
    const heavy = attachmentFromPath({ path: 'C:\\outils\\gros.exe', size: MAX_FILE_BYTES * 2, directory: false, missing: false });
    if (!heavy.ok) throw new Error('le fichier aurait dû être accepté');
    expect(heavy.file.byPath).toBe(true);
    const light = attachmentFromPath({ path: 'C:\\outils\\petit.exe', size: 10, directory: false, missing: false });
    if (!light.ok) throw new Error('le fichier aurait dû être accepté');
    // Le gros fichier ne part pas en pièce jointe mais dans le texte ; le petit, l'inverse.
    expect(toPromptFiles([heavy.file, light.file]).map((file) => file.name)).toEqual(['petit.exe']);
    expect(pathNote([heavy.file, light.file])).toBe(
      '\n\nFichiers joints (trop volumineux pour être inclus dans le message, lis-les avec tes outils) :\n- C:\\outils\\gros.exe',
    );
    expect(pathNote([light.file])).toBe('');
  });
});

describe('contenus collés', () => {
  it('nomme une image collée anonyme d’après son type', () => {
    expect(pastedName('', 'image/png', 0)).toBe('image-collée.png');
    expect(pastedName('image.png', 'image/jpeg', 1)).toBe('image-collée-2.jpg');
    expect(pastedName('', 'image/svg+xml', 0)).toBe('image-collée.svg');
    expect(pastedName('rapport.pdf', 'application/pdf', 0)).toBe('rapport.pdf');
  });

  it('une image collée garde son URL data: comme vignette, un autre fichier non', () => {
    const image = attachmentFromData('a.png', 'image/png', 3, 'data:image/png;base64,AAAA');
    expect(image).toMatchObject({ uri: 'data:image/png;base64,AAAA', kind: 'image', preview: 'data:image/png;base64,AAAA' });
    const pdf = attachmentFromData('a.pdf', 'application/pdf', 3, 'data:application/pdf;base64,AAAA');
    expect(pdf).toMatchObject({ kind: 'file', preview: null });
  });
});

describe('mergeFiles', () => {
  it('ne joint pas deux fois le même fichier', () => {
    const { files, problems } = mergeFiles([file('a')], [file('a'), file('b')]);
    expect(files.map((f) => f.uri)).toEqual(['a', 'b']);
    expect(problems).toEqual([]);
  });

  it('refuse le surplus au-delà du maximum, avec un message', () => {
    const many = Array.from({ length: MAX_FILES + 2 }, (_, index) => file(`f${index}`));
    const { files, problems } = mergeFiles([], many);
    expect(files).toHaveLength(MAX_FILES);
    expect(problems).toEqual([`${MAX_FILES} pièces jointes au plus par message : 2 fichiers non joints.`]);
  });

  it('retire une pièce jointe par son adresse', () => {
    expect(withoutFile([file('a'), file('b')], 'a').map((f) => f.uri)).toEqual(['b']);
  });
});

describe('toPromptFiles', () => {
  it('n’envoie que l’adresse et le nom', () => {
    expect(toPromptFiles([{ ...file('file:///C:/a'), name: 'a' }])).toEqual([{ uri: 'file:///C:/a', name: 'a' }]);
  });
});

describe('problemSummary', () => {
  it('résume plusieurs refus en un avis', () => {
    expect(problemSummary([])).toBeNull();
    expect(problemSummary(['A'])).toBe('A');
    expect(problemSummary(['A', 'B', 'C'])).toBe('A (et 2 autres problèmes)');
  });
});

describe('pasteTakesFiles', () => {
  it('une image seule devient une pièce jointe', () => {
    expect(pasteTakesFiles(['Files'], 1, '')).toBe(true);
  });

  it('du texte reste du texte, même accompagné d’une image', () => {
    expect(pasteTakesFiles(['text/plain'], 0, 'bonjour')).toBe(false);
    expect(pasteTakesFiles(['text/plain', 'text/html', 'Files'], 1, 'A1\tB1')).toBe(false);
  });

  it('un texte vide n’empêche pas de prendre les fichiers', () => {
    expect(pasteTakesFiles(['text/plain', 'Files'], 2, '')).toBe(true);
  });
});

describe('zone de dépôt', () => {
  it('ne réagit qu’aux glisser qui portent des fichiers', () => {
    expect(carriesFiles(['Files'])).toBe(true);
    expect(carriesFiles(['text/plain', 'text/uri-list'])).toBe(false);
  });

  it('teste si un point tombe dans la zone', () => {
    const box = { left: 10, top: 10, right: 100, bottom: 50 };
    expect(containsPoint(box, 10, 50)).toBe(true);
    expect(containsPoint(box, 9, 20)).toBe(false);
  });
});
