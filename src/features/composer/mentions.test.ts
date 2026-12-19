/** Tests de `mentions.ts` : adresses de fichiers, suivi des mentions et pièces jointes envoyées. */
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { applyEdit } from '@/features/composer/text-edit';
import {
  attachmentKey,
  fileUri,
  mentionRemovalEdit,
  mentionText,
  promptAttachments,
  resolveAttachments,
  withAttachment,
  withoutAttachment,
  type Attachment,
} from '@/features/composer/mentions';

const PROJECT = 'C:\\Users\\me\\fournil';

function file(path: string, start = 0): Attachment {
  const text = mentionText(path);
  return { kind: 'file', uri: fileUri(PROJECT, path), path, mention: { start, end: start + text.length, text } };
}

function agent(id: string, start = 0): Attachment {
  const text = mentionText(id);
  return { kind: 'agent', agent: id, mention: { start, end: start + text.length, text } };
}

describe('fileUri', () => {
  it('donne une adresse file:///C:/… pour un projet Windows', () => {
    expect(fileUri(PROJECT, 'src/prix.ts')).toBe('file:///C:/Users/me/fournil/src/prix.ts');
  });

  it('accepte les séparateurs Windows dans le chemin relatif', () => {
    expect(fileUri(PROJECT, 'src\\utils\\format.ts')).toBe('file:///C:/Users/me/fournil/src/utils/format.ts');
  });

  it('donne une adresse file:///… pour un projet POSIX', () => {
    expect(fileUri('/home/me/fournil', 'src/prix.ts')).toBe('file:///home/me/fournil/src/prix.ts');
  });

  it('donne une adresse file://serveur/… pour un partage réseau', () => {
    expect(fileUri('\\\\serveur\\partage\\fournil', 'a.txt')).toBe('file://serveur/partage/fournil/a.txt');
  });

  it('encode les caractères qui couperaient ou fausseraient le chemin', () => {
    expect(fileUri(PROJECT, 'mes docs/à lire #1 100%.md')).toBe(
      'file:///C:/Users/me/fournil/mes%20docs/%C3%A0%20lire%20%231%20100%25.md',
    );
  });

  it('garde tel quel un chemin déjà absolu', () => {
    expect(fileUri(PROJECT, 'D:/ailleurs/notes.md')).toBe('file:///D:/ailleurs/notes.md');
    expect(fileUri('/home/me/fournil', '/etc/hosts')).toBe('file:///etc/hosts');
  });

  it.each<[string, string, string]>([
    [PROJECT, 'src/prix.ts', 'C:\\Users\\me\\fournil\\src\\prix.ts'],
    [PROJECT, 'mes docs/à lire #1 100%.md', 'C:\\Users\\me\\fournil\\mes docs\\à lire #1 100%.md'],
    [PROJECT, 'src/[id]/page & co.tsx', 'C:\\Users\\me\\fournil\\src\\[id]\\page & co.tsx'],
    ['\\\\serveur\\partage\\fournil', 'a b.txt', '\\\\serveur\\partage\\fournil\\a b.txt'],
  ])('l’adresse de %s + %s se relit comme le chemin d’origine', (directory, path, expected) => {
    expect(fileURLToPath(fileUri(directory, path), { windows: true })).toBe(expected);
  });

  it('se relit aussi côté POSIX', () => {
    expect(fileURLToPath(fileUri('/home/me/fournil', 'mes docs/à lire.md'), { windows: false })).toBe(
      '/home/me/fournil/mes docs/à lire.md',
    );
  });
});

describe('attachmentKey', () => {
  it('distingue fichiers et agents, même de nom identique', () => {
    expect(attachmentKey(file('explore'))).not.toBe(attachmentKey(agent('explore')));
  });

  it('ne dépend pas de la position de la mention', () => {
    expect(attachmentKey(file('src/prix.ts', 3))).toBe(attachmentKey(file('src/prix.ts', 40)));
  });
});

describe('resolveAttachments', () => {
  it('retrouve la mention là où elle est vraiment dans le texte', () => {
    // Positions relevées sur un vrai message du serveur : début inclus, fin exclue.
    const [resolved] = resolveAttachments('Que fait @src/prix.ts ?', [file('src/prix.ts', 0)]);
    expect(resolved?.mention).toEqual({ start: 9, end: 21, text: '@src/prix.ts' });
  });

  it('écarte la pièce jointe dont la mention a disparu du texte', () => {
    expect(resolveAttachments('Que fait ce fichier ?', [file('src/prix.ts', 9)])).toEqual([]);
  });

  it('écarte une mention entamée par une retouche', () => {
    expect(resolveAttachments('Que fait @src/prix.t ?', [file('src/prix.ts', 9)])).toEqual([]);
  });

  it.each([
    ['le nom se prolonge', 'vois @src/prix.tsx'],
    ['une extension suit', 'vois @src/prix.ts.bak'],
    ['un sous-chemin suit', 'vois @src/prix.ts/x'],
    ['un tiret suit', 'vois @src/prix.ts-old'],
    ['c’est une adresse', 'écris à moi@src/prix.ts'],
    ['un autre « @ » précède', 'vois @@src/prix.ts'],
  ])('ne confond pas la mention avec un texte plus long (%s)', (_reason, text) => {
    expect(resolveAttachments(text, [file('src/prix.ts')])).toEqual([]);
  });

  it.each(['vois @src/prix.ts.', 'vois @src/prix.ts, puis', '(@src/prix.ts)', 'vois @src/prix.ts\nsuite', '« @src/prix.ts »'])(
    'accepte la ponctuation autour de la mention : %j',
    (text) => {
      expect(resolveAttachments(text, [file('src/prix.ts')])).toHaveLength(1);
    },
  );

  it('entre deux occurrences, garde la plus proche de la dernière position connue', () => {
    const text = '@src/prix.ts au début, et encore @src/prix.ts';
    expect(resolveAttachments(text, [file('src/prix.ts', 30)])[0]?.mention.start).toBe(33);
    expect(resolveAttachments(text, [file('src/prix.ts', 2)])[0]?.mention.start).toBe(0);
  });

  it('deux pièces jointes de même mention ne se partagent pas la même occurrence', () => {
    const resolved = resolveAttachments('@explore et @explore', [file('explore', 0), agent('explore', 0)]);
    expect(resolved.map((attachment) => [attachment.kind, attachment.mention.start])).toEqual([
      ['file', 0],
      ['agent', 12],
    ]);
  });

  it('rend les pièces jointes dans l’ordre du texte', () => {
    const resolved = resolveAttachments('compare @src/tva.ts à @src/prix.ts', [file('src/prix.ts'), file('src/tva.ts')]);
    expect(resolved.map((attachment) => attachment.mention.text)).toEqual(['@src/tva.ts', '@src/prix.ts']);
  });

  it('ne modifie pas les pièces jointes reçues', () => {
    const original = file('src/prix.ts', 0);
    resolveAttachments('ici @src/prix.ts', [original]);
    expect(original.mention.start).toBe(0);
  });

  it('ignore une pièce jointe sans texte de mention', () => {
    const broken: Attachment = { kind: 'agent', agent: 'x', mention: { start: 0, end: 0, text: '' } };
    expect(resolveAttachments('quelque chose', [broken])).toEqual([]);
  });
});

describe('mentionRemovalEdit', () => {
  const remove = (text: string, needle: string): string => {
    const start = text.indexOf(needle);
    return applyEdit(text, mentionRemovalEdit(text, { start, end: start + needle.length })).text;
  };

  it('retire la mention et l’espace qui la suit', () => {
    expect(remove('vois @a.ts puis compare', '@a.ts')).toBe('vois puis compare');
  });

  it('en fin de texte, retire l’espace qui la précède', () => {
    expect(remove('vois @a.ts', '@a.ts')).toBe('vois');
  });

  it('ne touche à rien d’autre quand aucune espace ne l’entoure', () => {
    expect(remove('@a.ts', '@a.ts')).toBe('');
    expect(remove('(@a.ts)', '@a.ts')).toBe('()');
    expect(remove('ligne\n@a.ts\nsuite', '@a.ts')).toBe('ligne\n\nsuite');
  });
});

describe('withAttachment / withoutAttachment', () => {
  it('ajoute une nouvelle pièce jointe à la fin', () => {
    const list = withAttachment([file('a.ts')], file('b.ts'));
    expect(list.map(attachmentKey)).toEqual([attachmentKey(file('a.ts')), attachmentKey(file('b.ts'))]);
  });

  it('remplace celle qui désigne déjà le même fichier, sans doublon', () => {
    const list = withAttachment([file('a.ts', 0), file('b.ts', 10)], file('a.ts', 42));
    expect(list).toHaveLength(2);
    expect(list[0]?.mention.start).toBe(42);
  });

  it('retire une pièce jointe par sa clé', () => {
    const list = withoutAttachment([file('a.ts'), agent('explore')], attachmentKey(file('a.ts')));
    expect(list).toEqual([agent('explore')]);
  });
});

describe('promptAttachments', () => {
  it('rend les fichiers au format attendu par le serveur', () => {
    expect(promptAttachments('Que fait @src/prix.ts ?', [file('src/prix.ts')])).toEqual({
      files: [
        {
          uri: 'file:///C:/Users/me/fournil/src/prix.ts',
          name: 'src/prix.ts',
          mention: { start: 9, end: 21, text: '@src/prix.ts' },
        },
      ],
    });
  });

  it('sépare les agents des fichiers', () => {
    expect(promptAttachments('@explore regarde @src/prix.ts', [file('src/prix.ts'), agent('explore')])).toEqual({
      files: [
        {
          uri: 'file:///C:/Users/me/fournil/src/prix.ts',
          name: 'src/prix.ts',
          mention: { start: 17, end: 29, text: '@src/prix.ts' },
        },
      ],
      agents: [{ name: 'explore', mention: { start: 0, end: 8, text: '@explore' } }],
    });
  });

  it('n’envoie pas les pièces jointes dont la mention a été effacée', () => {
    expect(promptAttachments('regarde @src/tva.ts', [file('src/prix.ts'), file('src/tva.ts')])?.files).toHaveLength(1);
  });

  it('rend undefined quand plus rien n’est mentionné', () => {
    expect(promptAttachments('plus de mention', [file('src/prix.ts'), agent('explore')])).toBeUndefined();
    expect(promptAttachments('rien', [])).toBeUndefined();
  });

  it('calcule les positions sur le texte réellement envoyé (sans les blancs de bord)', () => {
    const typed = '  vois @src/prix.ts  ';
    expect(promptAttachments(typed.trim(), [file('src/prix.ts', 7)])?.files?.[0]?.mention).toEqual({
      start: 5,
      end: 17,
      text: '@src/prix.ts',
    });
  });
});
