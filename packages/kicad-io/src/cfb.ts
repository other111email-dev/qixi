/**
 * Reading Microsoft compound files (OLE / "Compound File Binary"), the
 * container of Altium .SchDoc and OrCAD .DSN files (D0059). Written from
 * Microsoft's published specification [MS-CFB] (header, FAT / DIFAT /
 * MiniFAT chains, directory entries); read-only, version 3 and 4 files.
 */

export interface CfbEntry {
  /** Path of names, e.g. ["FileHeader"] or ["Cache", "Data"]. */
  path: string[];
  kind: "storage" | "stream";
  size: number;
}

export interface CompoundFile {
  entries: CfbEntry[];
  /** A stream's bytes by its path, or undefined if there's none. */
  read(path: string[]): Uint8Array | undefined;
}

const FREE = 0xffffffff, END = 0xfffffffe;

export function readCompoundFile(data: Uint8Array): CompoundFile {
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const sig = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
  if (data.length < 512 || sig.some((b, i) => data[i] !== b)) throw new Error("Not a compound file (OLE): wrong signature");
  const u16 = (o: number) => v.getUint16(o, true), u32 = (o: number) => v.getUint32(o, true);
  const sectorSize = 1 << u16(0x1e);
  const miniSize = 1 << u16(0x20);
  const numFatSectors = u32(0x2c);
  const firstDir = u32(0x30);
  const cutoff = u32(0x38);
  const firstMiniFat = u32(0x3c);
  const firstDifat = u32(0x44);
  const sector = (n: number) => 512 + n * sectorSize; // header occupies "sector -1" (512 bytes; v4 pads to 4096)
  const sectorAt = (n: number) => (sectorSize === 4096 ? (n + 1) * 4096 : sector(n));

  // DIFAT: the first 109 FAT sector numbers are in the header, the rest in a chain.
  const fatSectors: number[] = [];
  for (let i = 0; i < 109 && fatSectors.length < numFatSectors; i++) fatSectors.push(u32(0x4c + i * 4));
  for (let s = firstDifat, guard = 0; s !== END && s !== FREE && fatSectors.length < numFatSectors && guard < 1e6; guard++) {
    const base = sectorAt(s);
    const per = sectorSize / 4 - 1;
    for (let i = 0; i < per && fatSectors.length < numFatSectors; i++) fatSectors.push(u32(base + i * 4));
    s = u32(base + per * 4);
  }
  const fat: number[] = [];
  for (const s of fatSectors) for (let i = 0; i < sectorSize / 4; i++) fat.push(u32(sectorAt(s) + i * 4));
  const chain = (start: number, table: number[]) => {
    const out: number[] = [];
    const seen = new Set<number>();
    for (let s = start; s !== END && s !== FREE && s < table.length; s = table[s]!) {
      if (seen.has(s)) throw new Error("Compound file: a sector chain loops");
      seen.add(s);
      out.push(s);
    }
    return out;
  };
  const readChain = (start: number, size: number) => {
    const out = new Uint8Array(size);
    let off = 0;
    for (const s of chain(start, fat)) {
      if (off >= size) break;
      const n = Math.min(sectorSize, size - off);
      out.set(data.subarray(sectorAt(s), sectorAt(s) + n), off);
      off += n;
    }
    return out;
  };

  // Directory: 128-byte entries in the directory chain.
  const dirSectors = chain(firstDir, fat);
  interface Raw { name: string; type: number; left: number; right: number; child: number; start: number; size: number }
  const raw: Raw[] = [];
  for (const s of dirSectors)
    for (let i = 0; i < sectorSize / 128; i++) {
      const o = sectorAt(s) + i * 128;
      const nameLen = u16(o + 0x40);
      let name = "";
      for (let k = 0; k + 2 < nameLen; k += 2) name += String.fromCharCode(u16(o + k));
      raw.push({ name, type: data[o + 0x42]!, left: u32(o + 0x44), right: u32(o + 0x48), child: u32(o + 0x4c), start: u32(o + 0x74), size: u32(o + 0x78) });
    }
  const root = raw[0];
  if (!root || root.type !== 5) throw new Error("Compound file: no root entry");
  // Mini stream: small streams live in the root entry's chain, addressed through the MiniFAT.
  const miniStream = readChain(root.start, root.size);
  const miniFat: number[] = [];
  for (const s of chain(firstMiniFat, fat)) for (let i = 0; i < sectorSize / 4; i++) miniFat.push(u32(sectorAt(s) + i * 4));
  const readMini = (start: number, size: number) => {
    const out = new Uint8Array(size);
    let off = 0;
    for (const s of chain(start, miniFat)) {
      if (off >= size) break;
      const n = Math.min(miniSize, size - off);
      out.set(miniStream.subarray(s * miniSize, s * miniSize + n), off);
      off += n;
    }
    return out;
  };

  // Walk the red-black trees of each storage.
  const entries: (CfbEntry & { raw: Raw })[] = [];
  const walk = (id: number, parent: string[], seen: Set<number>) => {
    if (id === FREE || id >= raw.length || seen.has(id)) return;
    seen.add(id);
    const e = raw[id]!;
    walk(e.left, parent, seen);
    if (e.type === 1 || e.type === 2) {
      const path = [...parent, e.name];
      entries.push({ path, kind: e.type === 1 ? "storage" : "stream", size: e.size, raw: e });
      if (e.type === 1) walk(e.child, path, seen);
    }
    walk(e.right, parent, seen);
  };
  walk(root.child, [], new Set());

  return {
    entries: entries.map(({ path, kind, size }) => ({ path, kind, size })),
    read(path) {
      const e = entries.find((x) => x.kind === "stream" && x.path.length === path.length && x.path.every((p, i) => p.toLowerCase() === path[i]!.toLowerCase()));
      if (!e) return undefined;
      return e.size < cutoff ? readMini(e.raw.start, e.size) : readChain(e.raw.start, e.size);
    },
  };
}
