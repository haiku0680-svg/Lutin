import { describe, expect, it } from 'vitest';
import { inspectBinary, inspectStrings, sectionEntropy, triageFindings } from '@/features/analysis/binary-inspector';

describe('binary inspection', () => {
  it('reads PE architecture and raw section coordinates', () => {
    const bytes = new Uint8Array(240);
    const view = new DataView(bytes.buffer);
    bytes.set([77, 90]);
    view.setUint32(60, 64, true);
    view.setUint32(64, 0x4550, true);
    view.setUint16(68, 0x8664, true);
    view.setUint16(70, 1, true);
    bytes.set(new TextEncoder().encode('.text'), 88);
    view.setUint32(104, 32, true);
    view.setUint32(108, 128, true);
    expect(inspectBinary(bytes)).toMatchObject({
      format: 'PE / COFF', architecture: 'x64', sections: [{ name: '.text', size: 32, offset: 128 }],
    });
    view.setUint16(70, 65535, true);
    expect(inspectBinary(bytes).sections).toEqual([]);
  });

  it('reads bounded PE metadata and import symbols without loading the binary', () => {
    const bytes = new Uint8Array(0x300);
    const view = new DataView(bytes.buffer);
    bytes.set([77, 90]);
    view.setUint32(60, 64, true);
    view.setUint32(64, 0x4550, true);
    view.setUint16(68, 0x8664, true);
    view.setUint16(70, 1, true);
    view.setUint16(84, 240, true);
    view.setUint16(88, 0x20b, true);
    view.setUint32(104, 0x1000, true);
    view.setBigUint64(112, 0x140000000n, true);
    view.setUint32(208, 0x1100, true);
    view.setUint32(212, 40, true);
    bytes.set(new TextEncoder().encode('.text'), 328);
    view.setUint32(336, 0x200, true);
    view.setUint32(340, 0x1000, true);
    view.setUint32(344, 0x200, true);
    view.setUint32(348, 0x100, true);
    view.setUint32(364, 0xe0000020, true);
    view.setUint32(0x200, 0x1140, true);
    view.setUint32(0x20c, 0x1128, true);
    view.setUint32(0x210, 0x1150, true);
    bytes.set(new TextEncoder().encode('KERNEL32.dll\0'), 0x228);
    view.setBigUint64(0x240, 0x1180n, true);
    bytes.set(new TextEncoder().encode('CreateFileW\0'), 0x282);

    expect(inspectBinary(bytes)).toMatchObject({
      format: 'PE / COFF',
      imageBase: 0x140000000,
      entryPoint: 0x140001000,
      sections: [{ name: '.text', virtualAddress: 0x1000, permissions: 'RWX' }],
      imports: [{ library: 'KERNEL32.dll', symbols: ['CreateFileW'] }],
    });
  });

  it('reads an ELF64 section table and uses its dedicated string table', () => {
    const bytes = new Uint8Array(256);
    const view = new DataView(bytes.buffer);
    bytes.set([0x7f, 69, 76, 70, 2, 1]);
    view.setUint16(18, 183, true);
    view.setBigUint64(40, 64n, true);
    view.setUint16(58, 64, true);
    view.setUint16(60, 2, true);
    view.setUint16(62, 1, true);
    view.setUint32(128, 1, true);
    view.setBigUint64(152, 192n, true);
    view.setBigUint64(160, 12n, true);
    bytes.set(new TextEncoder().encode('\0.shstrtab\0'), 192);
    expect(inspectBinary(bytes)).toMatchObject({
      format: 'ELF 64 bits', architecture: 'ARM64', sections: [{ name: '.shstrtab', size: 12, offset: 192 }],
    });
  });

  it('tolerates short and unknown data', () => {
    expect(inspectBinary(Uint8Array.of(77, 90)).format).toBe('DOS / MZ');
    expect(inspectBinary(Uint8Array.of()).format).toBe('Fichier vide');
    expect(inspectBinary(Uint8Array.of(0x50, 0x4b, 3, 4)).format).toBe('ZIP');
  });

  it('lists ZIP entry names and data offsets without extracting them', () => {
    const name = new TextEncoder().encode('scene.blend');
    const payload = new TextEncoder().encode('xyz');
    const centralAt = 30 + name.length + payload.length;
    const endAt = centralAt + 46 + name.length;
    const bytes = new Uint8Array(endAt + 22);
    const view = new DataView(bytes.buffer);
    view.setUint32(0, 0x04034b50, true);
    view.setUint16(26, name.length, true);
    bytes.set(name, 30);
    bytes.set(payload, 30 + name.length);
    view.setUint32(centralAt, 0x02014b50, true);
    view.setUint32(centralAt + 20, payload.length, true);
    view.setUint32(centralAt + 24, payload.length, true);
    view.setUint16(centralAt + 28, name.length, true);
    view.setUint32(centralAt + 42, 0, true);
    bytes.set(name, centralAt + 46);
    view.setUint32(endAt, 0x06054b50, true);
    view.setUint16(endAt + 10, 1, true);
    view.setUint32(endAt + 12, 46 + name.length, true);
    view.setUint32(endAt + 16, centralAt, true);

    expect(inspectBinary(bytes)).toMatchObject({
      format: 'ZIP',
      sections: [{ name: 'scene.blend', offset: 30 + name.length, size: payload.length }],
      note: 'Noms et offsets lus dans l’index, sans décompression.',
    });
  });

  it('finds ASCII and UTF-16LE strings with byte offsets and a scan limit', () => {
    const bytes = new Uint8Array(300_000);
    bytes.set(new TextEncoder().encode('Hello'), 3);
    bytes.set([87, 0, 111, 0, 114, 0, 108, 0, 100, 0], 16);
    bytes.set(new TextEncoder().encode('Outside'), 280_000);
    expect(inspectStrings(bytes, 0, 5)).toEqual([
      { offset: 3, encoding: 'ASCII', text: 'Hello' },
      { offset: 16, encoding: 'UTF-16LE', text: 'World' },
    ]);
  });

  it('reports sampled section entropy and labels findings as heuristic', () => {
    const bytes = new Uint8Array(512);
    for (let index = 0; index < bytes.length; index += 1) bytes[index] = index % 256;
    const info = {
      format: 'PE / COFF',
      sections: [{ name: '.packed', offset: 0, size: bytes.length, permissions: 'RWX', entropy: 8 }],
    };
    expect(sectionEntropy(bytes, 0, bytes.length)).toBe(8);
    expect(triageFindings(info, 1024)).toEqual(expect.arrayContaining([
      expect.objectContaining({ title: 'Section .packed inscriptible et exécutable' }),
      expect.objectContaining({ title: 'Entropie élevée dans .packed' }),
      expect.objectContaining({ title: 'Données présentes après les sections PE' }),
    ]));
  });
});
