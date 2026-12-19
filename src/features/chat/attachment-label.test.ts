import { describe, expect, it } from 'vitest';
import { attachmentLabel, fileURIToPath } from '@/features/chat/attachment-label';

describe('fileURIToPath', () => {
  it('rend le chemin Windows sans la barre qui précède le lecteur', () => {
    expect(fileURIToPath('file:///C:/projet/src/prix.ts')).toBe('C:/projet/src/prix.ts');
  });

  it('rend le chemin POSIX tel quel', () => {
    expect(fileURIToPath('file:///home/moi/projet/prix.ts')).toBe('/home/moi/projet/prix.ts');
  });

  it('décode les caractères échappés', () => {
    expect(fileURIToPath('file:///C:/mes%20projets/t%C3%A2ches.md')).toBe('C:/mes projets/tâches.md');
  });

  it('refuse toute autre adresse', () => {
    expect(fileURIToPath('data:text/plain;base64,QUJD')).toBeNull();
    expect(fileURIToPath('https://exemple.fr/prix.ts')).toBeNull();
    expect(fileURIToPath('file:///')).toBeNull();
  });

  it('refuse une adresse mal échappée', () => {
    expect(fileURIToPath('file:///C:/100%/prix.ts')).toBeNull();
  });
});

describe('attachmentLabel', () => {
  it('garde le nom et le type annoncés', () => {
    expect(attachmentLabel({ name: 'src/prix.ts', mime: 'text/plain', data: 'QUJD' })).toEqual({
      name: 'src/prix.ts',
      kind: 'text/plain',
      path: null,
    });
  });

  it('déduit le nom et le chemin d’un fichier local', () => {
    expect(attachmentLabel({ source: { type: 'uri', uri: 'file:///C:/projet/src/prix.ts' } })).toEqual({
      name: 'prix.ts',
      kind: null,
      path: 'C:/projet/src/prix.ts',
    });
  });

  it('ne montre jamais le contenu d’une adresse data:', () => {
    const label = attachmentLabel({ mime: 'image/png', source: { type: 'uri', uri: 'data:image/png;base64,iVBORw0KGgo=' } });
    expect(label).toEqual({ name: 'pièce jointe', kind: 'image/png', path: null });
  });

  it('tolère une pièce jointe sans rien', () => {
    expect(attachmentLabel({})).toEqual({ name: 'pièce jointe', kind: null, path: null });
  });
});
