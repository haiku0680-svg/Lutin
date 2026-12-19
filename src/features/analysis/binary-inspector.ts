/** Upper bound for the in-memory local static inspector. */
export const MAX_INSPECTION_SIZE = 512 * 1024 * 1024;

export interface BinarySection {
  name: string;
  offset: number;
  size: number;
  virtualAddress?: number;
  virtualSize?: number;
  permissions?: string;
  entropy?: number;
}

export interface BinaryImport {
  library: string;
  symbols: string[];
}

export interface BinaryFinding {
  severity: 'info' | 'attention';
  title: string;
  detail: string;
}

export interface BinaryInfo {
  format: string;
  architecture?: string;
  sections: BinarySection[];
  imageBase?: number;
  entryPoint?: number;
  imports?: BinaryImport[];
  note?: string;
}

export interface BinaryString {
  offset: number;
  encoding: 'ASCII' | 'UTF-16LE';
  text: string;
}

const safeRange = (offset: number, size: number, length: number): boolean =>
  Number.isSafeInteger(offset) && Number.isSafeInteger(size) && offset >= 0 && size >= 0 && offset <= length - size;

function cString(bytes: Uint8Array, offset: number, max = 256): string | null {
  if (!safeRange(offset, 1, bytes.length)) return null;
  let value = '';
  for (let index = 0; index < max && offset + index < bytes.length; index += 1) {
    const byte = bytes[offset + index] ?? 0;
    if (byte === 0) return value || null;
    if (byte < 32 || byte > 126) return null;
    value += String.fromCharCode(byte);
  }
  return null;
}

function rvaOffset(rva: number, sections: readonly BinarySection[], fileLength: number): number | null {
  for (const section of sections) {
    const start = section.virtualAddress;
    const rawSize = section.size;
    if (start === undefined || rva < start || rva - start >= rawSize) continue;
    const offset = section.offset + (rva - start);
    return safeRange(offset, 1, fileLength) ? offset : null;
  }
  return safeRange(rva, 1, fileLength) ? rva : null;
}

function peImports(
  bytes: Uint8Array,
  view: DataView,
  directory: number,
  directoryEnd: number,
  is64: boolean,
  sections: readonly BinarySection[],
): BinaryImport[] {
  if (!safeRange(directory + 8, 8, directoryEnd)) return [];
  const importRva = view.getUint32(directory + 8, true);
  const importSize = view.getUint32(directory + 12, true);
  if (importRva === 0 || importSize < 20) return [];
  const table = rvaOffset(importRva, sections, bytes.length);
  if (table === null) return [];
  const imports: BinaryImport[] = [];
  const descriptors = Math.min(Math.floor(importSize / 20), 128);
  for (let index = 0; index < descriptors; index += 1) {
    const at = table + index * 20;
    if (!safeRange(at, 20, bytes.length)) break;
    const originalThunk = view.getUint32(at, true);
    const nameRva = view.getUint32(at + 12, true);
    const firstThunk = view.getUint32(at + 16, true);
    if (originalThunk === 0 && nameRva === 0 && firstThunk === 0) break;
    const nameOffset = rvaOffset(nameRva, sections, bytes.length);
    const library = nameOffset === null ? null : cString(bytes, nameOffset, 260);
    if (!library) continue;
    const thunkRva = originalThunk || firstThunk;
    const thunkOffset = rvaOffset(thunkRva, sections, bytes.length);
    if (thunkOffset === null) {
      imports.push({ library, symbols: [] });
      continue;
    }
    const symbols: string[] = [];
    const pointerSize = is64 ? 8 : 4;
    const ordinalFlag = is64 ? 0x8000000000000000n : 0x80000000n;
    for (let thunk = 0; thunk < 512; thunk += 1) {
      const current = thunkOffset + thunk * pointerSize;
      if (!safeRange(current, pointerSize, bytes.length)) break;
      const value = is64 ? view.getBigUint64(current, true) : BigInt(view.getUint32(current, true));
      if (value === 0n) break;
      if ((value & ordinalFlag) !== 0n) {
        symbols.push(`#${Number(value & 0xffffn)}`);
        continue;
      }
      const hintName = rvaOffset(Number(value), sections, bytes.length);
      const symbol = hintName === null ? null : cString(bytes, hintName + 2, 512);
      if (symbol) symbols.push(symbol);
    }
    imports.push({ library, symbols });
  }
  return imports;
}

export function sectionEntropy(bytes: Uint8Array, offset: number, size: number): number | undefined {
  if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(size) || offset < 0 || size <= 0 || offset >= bytes.length) return undefined;
  const count = Math.min(size, bytes.length - offset);
  const samples = Math.min(count, 32_768);
  const histogram = new Uint32Array(256);
  for (let index = 0; index < samples; index += 1) {
    const position = offset + Math.floor((index * count) / samples);
    const value = bytes[position] ?? 0;
    histogram[value] = (histogram[value] ?? 0) + 1;
  }
  let entropy = 0;
  for (const frequency of histogram) {
    if (frequency === 0) continue;
    const probability = frequency / samples;
    entropy -= probability * Math.log2(probability);
  }
  return Math.round(entropy * 100) / 100;
}

function withEntropy(bytes: Uint8Array, info: BinaryInfo): BinaryInfo {
  return {
    ...info,
    sections: info.sections.map((section) => ({
      ...section,
      entropy: sectionEntropy(bytes, section.offset, section.size),
    })),
  };
}

function nameAt(bytes: Uint8Array, start: number, end: number): string {
  let name = '';
  for (let at = start; at < end; at += 1) {
    const byte = bytes[at] ?? 0;
    if (byte === 0) break;
    name += byte >= 32 && byte < 127 ? String.fromCharCode(byte) : '?';
  }
  return name;
}

function readPe(bytes: Uint8Array, view: DataView): BinaryInfo {
  const format = 'PE / COFF';
  if (bytes.length < 64) return { format: 'DOS / MZ', sections: [], note: 'En-tête trop court.' };
  const at = view.getUint32(60, true);
  if (!safeRange(at, 24, bytes.length) || view.getUint32(at, true) !== 0x4550) {
    return { format: 'DOS / MZ', sections: [], note: 'En-tête PE absent ou incomplet.' };
  }
  const machine = view.getUint16(at + 4, true);
  const architecture = ({ 0x14c: 'x86', 0x8664: 'x64', 0xaa64: 'ARM64', 0x1c4: 'ARM' })[machine] ?? '0x' + machine.toString(16);
  const count = view.getUint16(at + 6, true);
  const optionalSize = view.getUint16(at + 20, true);
  const optional = at + 24;
  const table = optional + optionalSize;
  if (!safeRange(table, count * 40, bytes.length)) {
    return { format, architecture, sections: [], note: 'Table des sections incomplète.' };
  }
  const sections: BinarySection[] = [];
  for (let index = 0; index < Math.min(count, 256); index += 1) {
    const entry = table + index * 40;
    const rawSize = view.getUint32(entry + 16, true);
    const characteristics = view.getUint32(entry + 36, true);
    const permissions = [
      (characteristics & 0x40000000) !== 0 ? 'R' : '',
      (characteristics & 0x80000000) !== 0 ? 'W' : '',
      (characteristics & 0x20000000) !== 0 ? 'X' : '',
    ].join('');
    sections.push({
      name: nameAt(bytes, entry, entry + 8) || '#' + index,
      offset: view.getUint32(entry + 20, true),
      size: rawSize,
      virtualSize: view.getUint32(entry + 8, true),
      virtualAddress: view.getUint32(entry + 12, true),
      permissions: permissions || undefined,
    });
  }
  const magic = safeRange(optional, 2, bytes.length) ? view.getUint16(optional, true) : 0;
  const is64 = magic === 0x20b;
  const is32 = magic === 0x10b;
  const imageBaseAt = optional + (is64 ? 24 : 28);
  const rawImageBase = (is64 || is32) && safeRange(imageBaseAt, is64 ? 8 : 4, optional + optionalSize)
    ? (is64 ? Number(view.getBigUint64(imageBaseAt, true)) : view.getUint32(imageBaseAt, true))
    : undefined;
  const imageBase = rawImageBase !== undefined && Number.isSafeInteger(rawImageBase) ? rawImageBase : undefined;
  const entryRvaAt = optional + 16;
  const entryRva = safeRange(entryRvaAt, 4, optional + optionalSize) ? view.getUint32(entryRvaAt, true) : undefined;
  const entryPoint = imageBase !== undefined && entryRva !== undefined && Number.isSafeInteger(imageBase + entryRva)
    ? imageBase + entryRva
    : undefined;
  const directory = optional + (is64 ? 112 : 96);
  const imports = is64 || is32 ? peImports(bytes, view, directory, optional + optionalSize, is64, sections) : [];
  return {
    format,
    architecture,
    sections,
    imageBase,
    entryPoint,
    imports,
    note: count > 256 ? 'Liste limitée à 256 sections.' : undefined,
  };
}

function readElf(bytes: Uint8Array, view: DataView): BinaryInfo {
  const kind = bytes[4];
  const byteOrder = bytes[5];
  if ((kind !== 1 && kind !== 2) || (byteOrder !== 1 && byteOrder !== 2)) {
    return { format: 'ELF', sections: [], note: 'Classe ou ordre des octets invalide.' };
  }
  const format = kind === 2 ? 'ELF 64 bits' : 'ELF 32 bits';
  if (bytes.length < (kind === 2 ? 64 : 52)) return { format, sections: [], note: 'En-tête incomplet.' };
  const littleEndian = byteOrder === 1;
  const u16 = (offset: number) => view.getUint16(offset, littleEndian);
  const u32 = (offset: number) => view.getUint32(offset, littleEndian);
  const word = (offset: number) => kind === 2 ? Number(view.getBigUint64(offset, littleEndian)) : u32(offset);
  const machine = u16(18);
  const architecture = ({ 3: 'x86', 8: 'MIPS', 40: 'ARM', 62: 'x64', 183: 'ARM64', 243: 'RISC-V' })[machine] ?? String(machine);
  const table = word(kind === 2 ? 40 : 32);
  const entrySize = u16(kind === 2 ? 58 : 46);
  const count = u16(kind === 2 ? 60 : 48);
  const nameIndex = u16(kind === 2 ? 62 : 50);
  if (count === 0) return { format, architecture, sections: [] };
  if (entrySize < (kind === 2 ? 64 : 40) || !safeRange(table, count * entrySize, bytes.length)) {
    return { format, architecture, sections: [], note: 'Table des sections incomplète.' };
  }
  const sectionOffset = (entry: number) => word(entry + (kind === 2 ? 24 : 16));
  const sectionSize = (entry: number) => word(entry + (kind === 2 ? 32 : 20));
  const sectionVirtualAddress = (entry: number) => word(entry + (kind === 2 ? 16 : 12));
  const sectionFlags = (entry: number) => word(entry + 8);
  const namesEntry = table + nameIndex * entrySize;
  const namesStart = nameIndex < count ? sectionOffset(namesEntry) : 0;
  const namesSize = nameIndex < count ? sectionSize(namesEntry) : 0;
  const namesEnd = safeRange(namesStart, namesSize, bytes.length) ? namesStart + namesSize : 0;
  const sections: BinarySection[] = [];
  for (let index = 1; index < Math.min(count, 257); index += 1) {
    const entry = table + index * entrySize;
    const start = namesStart + u32(entry);
    sections.push({
      name: nameAt(bytes, start, Math.min(namesEnd, start + 96)) || '#' + index,
      offset: sectionOffset(entry),
      size: u32(entry + 4) === 8 ? 0 : sectionSize(entry),
      virtualSize: u32(entry + 4) === 8 ? 0 : sectionSize(entry),
      virtualAddress: sectionVirtualAddress(entry),
      permissions: [
        (sectionFlags(entry) & 0x1) !== 0 ? 'W' : '',
        (sectionFlags(entry) & 0x2) !== 0 ? 'R' : '',
        (sectionFlags(entry) & 0x4) !== 0 ? 'X' : '',
      ].join('') || undefined,
    });
  }
  return { format, architecture, sections, note: count > 257 ? 'Liste limitée à 256 sections.' : undefined };
}

/** Indexe les noms et offsets ZIP sans décompresser ni ouvrir le contenu des fichiers. */
function readZip(bytes: Uint8Array, view: DataView): BinaryInfo {
  const searchStart = Math.max(0, bytes.length - 22 - 65_535);
  let endRecord = -1;
  for (let at = bytes.length - 22; at >= searchStart; at -= 1) {
    if (view.getUint32(at, true) === 0x06054b50) {
      const commentSize = view.getUint16(at + 20, true);
      if (safeRange(at, 22 + commentSize, bytes.length)) {
        endRecord = at;
        break;
      }
    }
  }
  if (endRecord < 0) return { format: 'ZIP', sections: [], note: 'Index central ZIP absent ou incomplet.' };

  const count = view.getUint16(endRecord + 10, true);
  const centralSize = view.getUint32(endRecord + 12, true);
  const centralOffset = view.getUint32(endRecord + 16, true);
  if (count === 0xffff || centralSize === 0xffffffff || centralOffset === 0xffffffff) {
    return { format: 'ZIP64', sections: [], note: 'Index ZIP64 détecté; ses entrées ne sont pas décodées.' };
  }
  if (!safeRange(centralOffset, centralSize, bytes.length)) {
    return { format: 'ZIP', sections: [], note: 'Index central ZIP hors limites du fichier.' };
  }

  const sections: BinarySection[] = [];
  let at = centralOffset;
  const decoder = new TextDecoder('utf-8');
  for (let index = 0; index < Math.min(count, 256); index += 1) {
    if (!safeRange(at, 46, centralOffset + centralSize) || view.getUint32(at, true) !== 0x02014b50) {
      return { format: 'ZIP', sections, note: 'Entrée d’index ZIP invalide; analyse partielle.' };
    }
    const compressedSize = view.getUint32(at + 20, true);
    const nameSize = view.getUint16(at + 28, true);
    const extraSize = view.getUint16(at + 30, true);
    const commentSize = view.getUint16(at + 32, true);
    const localHeader = view.getUint32(at + 42, true);
    const entrySize = 46 + nameSize + extraSize + commentSize;
    if (!safeRange(at, entrySize, centralOffset + centralSize) || !safeRange(localHeader, 30, bytes.length)) {
      return { format: 'ZIP', sections, note: 'Entrée ZIP tronquée; analyse partielle.' };
    }
    const localNameSize = view.getUint16(localHeader + 26, true);
    const localExtraSize = view.getUint16(localHeader + 28, true);
    const dataOffset = localHeader + 30 + localNameSize + localExtraSize;
    if (!safeRange(dataOffset, compressedSize, bytes.length)) {
      return { format: 'ZIP', sections, note: 'Contenu ZIP hors limites du fichier; analyse partielle.' };
    }
    sections.push({
      name: decoder.decode(bytes.subarray(at + 46, at + 46 + nameSize)) || `entrée #${index + 1}`,
      offset: dataOffset,
      size: compressedSize,
    });
    at += entrySize;
  }
  return { format: 'ZIP', sections, note: count > 256 ? 'Liste limitée à 256 entrées.' : 'Noms et offsets lus dans l’index, sans décompression.' };
}

export function inspectBinary(bytes: Uint8Array): BinaryInfo {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let info: BinaryInfo;
  if (bytes[0] === 77 && bytes[1] === 90) info = readPe(bytes, view);
  else if (bytes.length < 4) info = { format: bytes.length === 0 ? 'Fichier vide' : 'Format inconnu', sections: [] };
  else {
    const signature = view.getUint32(0);
    if (signature === 0x7f454c46) info = readElf(bytes, view);
    else if (signature === 0x504b0304 || signature === 0x504b0506) info = readZip(bytes, view);
    else {
      const formats: Record<number, string> = {
        0xfeedface: 'Mach-O', 0xcefaedfe: 'Mach-O', 0xfeedfacf: 'Mach-O 64 bits', 0xcffaedfe: 'Mach-O 64 bits',
        0xcafebabe: 'Java .class ou Mach-O universel', 0x504b0304: 'ZIP', 0x504b0506: 'ZIP',
        0x25504446: 'PDF', 0x89504e47: 'PNG', 0x0061736d: 'WebAssembly',
      };
      info = { format: formats[signature] ?? 'Format inconnu', sections: [] };
    }
  }
  return withEntropy(bytes, info);
}

/** Indices de triage statique : ce sont des heuristiques, jamais un verdict de sécurité. */
export function triageFindings(info: BinaryInfo, fileSize: number): BinaryFinding[] {
  const findings: BinaryFinding[] = [];
  const executableFormat = info.format.startsWith('PE') || info.format.startsWith('ELF') || info.format.startsWith('Mach-O');
  for (const section of info.sections) {
    if (section.permissions?.includes('W') && section.permissions.includes('X')) {
      findings.push({
        severity: 'attention',
        title: `Section ${section.name} inscriptible et exécutable`,
        detail: 'Cette combinaison mérite une vérification manuelle ; elle peut aussi apparaître dans des logiciels légitimes.',
      });
    }
    if (executableFormat && section.entropy !== undefined && section.entropy >= 7.2) {
      findings.push({
        severity: 'attention',
        title: `Entropie élevée dans ${section.name}`,
        detail: `Entropie échantillonnée : ${section.entropy}/8. Compression, chiffrement et empaquetage peuvent produire ce signal ; ce n’est pas une preuve de packer.`,
      });
    }
  }
  if (info.format.startsWith('PE') && info.sections.length > 0) {
    const mappedEnd = Math.max(...info.sections.map((section) => section.offset + section.size));
    const overlay = Math.max(0, fileSize - mappedEnd);
    if (overlay > 0) {
      findings.push({
        severity: 'info',
        title: 'Données présentes après les sections PE',
        detail: `${overlay} octets ne sont pas couverts par la dernière section déclarée. Un certificat ou des métadonnées peuvent aussi expliquer cette zone.`,
      });
    }
  }
  if (info.note) findings.push({ severity: 'info', title: 'Analyse partielle', detail: info.note });
  if (findings.length === 0) {
    findings.push({
      severity: 'info',
      title: 'Aucun indicateur de base détecté',
      detail: 'Ce contrôle statique ne permet pas de conclure qu’un fichier est sûr.',
    });
  }
  return findings;
}

export function inspectStrings(bytes: Uint8Array, offset: number, minLength: number): BinaryString[] {
  const results: BinaryString[] = [];
  const end = Math.min(bytes.length, offset + 256 * 1024);
  const printable = (byte: number | undefined) => byte !== undefined && byte >= 32 && byte <= 126;
  for (let at = offset; at < end && results.length < 250;) {
    if (!printable(bytes[at])) {
      at += 1;
      continue;
    }
    const start = at;
    const wide = at + 3 < end && bytes[at + 1] === 0 && printable(bytes[at + 2]) && bytes[at + 3] === 0;
    const step = wide ? 2 : 1;
    let text = '';
    while (at + step <= end && printable(bytes[at]) && (!wide || bytes[at + 1] === 0)) {
      if (text.length < 240) text += String.fromCharCode(bytes[at] ?? 0);
      at += step;
    }
    if (text.length >= minLength) results.push({ offset: start, encoding: wide ? 'UTF-16LE' : 'ASCII', text });
  }
  return results;
}
