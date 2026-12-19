import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/api/client';
import { api } from '@/api/endpoints';
import { loadPreview } from '@/features/files/load-preview';

// Seule la frontière réseau est simulée : la décision de l'aperçu reste celle du code réel.
vi.mock('@/api/endpoints', () => ({
  api: { fs: { readText: vi.fn(), raw: vi.fn() } },
}));

const readText = vi.mocked(api.fs.readText);
const signal = new AbortController().signal;

describe('loadPreview', () => {
  beforeEach(() => {
    readText.mockReset();
  });

  it('montre un fichier vide quand le serveur refuse la plage demandée (416)', async () => {
    readText.mockRejectedValue(new ApiError('Range Not Satisfiable', 416));
    await expect(loadPreview('C:/projet', 'src/__init__.py', signal)).resolves.toEqual({
      kind: 'text',
      text: '',
      truncated: false,
      size: 0,
    });
  });

  it('signale un fichier disparu (404)', async () => {
    readText.mockRejectedValue(new ApiError('Not Found', 404));
    await expect(loadPreview('C:/projet', 'src/prix.ts', signal)).resolves.toEqual({ kind: 'missing' });
  });

  it('laisse remonter les autres erreurs', async () => {
    readText.mockRejectedValue(new ApiError('Erreur interne', 500));
    await expect(loadPreview('C:/projet', 'src/prix.ts', signal)).rejects.toThrow('Erreur interne');
  });

  it('renvoie le texte lu avec sa taille', async () => {
    readText.mockResolvedValue({ text: 'export {};\n', truncated: false, size: 11, mime: null });
    await expect(loadPreview('C:/projet', 'src/prix.ts', signal)).resolves.toEqual({
      kind: 'text',
      text: 'export {};\n',
      truncated: false,
      size: 11,
    });
  });
});
