export async function compareFiles(a: Blob, b: Blob, signal: AbortSignal, progress: (percent: number) => void) {
  const size = Math.max(a.size, b.size);
  const ranges: { start: number; end: number }[] = [];
  let changed = 0;
  let groups = 0;
  let different = false;
  const block = 1024 * 1024;
  for (let base = 0; base < size; base += block) {
    signal.throwIfAborted();
    const [left, right] = await Promise.all([a, b].map(async (file) =>
      new Uint8Array(await file.slice(base, base + block).arrayBuffer())));
    signal.throwIfAborted();
    if (!left || !right) throw new Error('Lecture impossible');
    for (let i = 0; i < Math.max(left.length, right.length); i++) {
      if (left[i] === right[i]) { different = false; continue; }
      changed++;
      if (!different) {
        groups++;
        if (groups <= 50) ranges.push({ start: base + i, end: base + i });
      } else if (groups <= 50) {
        ranges[groups - 1]!.end = base + i;
      }
      different = true;
    }
    progress(Math.floor(100 * Math.min(size, base + block) / size));
  }
  return { changed, groups, ranges };
}

export function decodeBytes(bytes: Uint8Array, offset: number, little: boolean) {
  const view = new DataView(bytes.buffer, bytes.byteOffset + offset, bytes.length - offset);
  return [
    ['Uint8', view.byteLength ? view.getUint8(0) : null],
    ['Uint16', view.byteLength >= 2 ? view.getUint16(0, little) : null],
    ['Uint32', view.byteLength >= 4 ? view.getUint32(0, little) : null],
    ['Int32', view.byteLength >= 4 ? view.getInt32(0, little) : null],
    ['Float32', view.byteLength >= 4 ? view.getFloat32(0, little) : null],
    ['Uint64', view.byteLength >= 8 ? view.getBigUint64(0, little).toString() : null],
  ] as const;
}
