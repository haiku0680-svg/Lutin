import { expect, it, vi } from 'vitest';
import { compareFiles, decodeBytes } from '@/features/analysis/binary-compare';

it('regroupe les écarts à cheval sur deux blocs et les octets ajoutés', async () => {
  const size = 1024 * 1024;
  const left = new Uint8Array(size + 1);
  const right = new Uint8Array(size + 2);
  right.fill(1, size - 1);
  const result = await compareFiles(new Blob([left]), new Blob([right]), new AbortController().signal, vi.fn());
  expect(result).toEqual({ changed: 3, groups: 1, ranges: [{ start: size - 1, end: size + 1 }] });
});

it('respecte le sens des octets et la fin du fichier', () => {
  const bytes = Uint8Array.of(0, 1, 2);
  expect(decodeBytes(bytes, 1, true)[1][1]).toBe(513);
  expect(decodeBytes(bytes, 1, false)[1][1]).toBe(258);
  expect(decodeBytes(bytes, 2, false)[1][1]).toBeNull();
});
