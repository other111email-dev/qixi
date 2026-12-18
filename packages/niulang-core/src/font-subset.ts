/**
 * A TrueType subset for embedding in a PDF (Niulang D0201, batch 22 item J): only the glyphs a drawing uses, numbered
 * from 1 in the order asked (0 stays .notdef), so a page with a Chinese note carries a few kilobytes of the CJK font,
 * not its 4 MB. Portable (Zhinü D0019), no dependency (Zhinü D0010): written from Apple's / Microsoft's TrueType
 * specifications (tables `head`, `hhea`, `maxp`, `hmtx`, `loca`, `glyf`; composite glyphs' component indices
 * renumbered and their components kept) and the PDF 1.7 reference §9.9 (embedded font programs: a TrueType font
 * for a CIDFontType2 needs `head`, `hhea`, `loca`, `maxp`, `cvt `, `prep`, `glyf`, `hmtx`, `fpgm`; no `cmap`,
 * because the CIDs are the glyph ids, `CIDToGIDMap /Identity`).
 */

export interface FontSubset {
  /** The subset font file (TrueType). */
  bytes: Uint8Array;
  /** Old glyph id → new glyph id (the CID written in the page). */
  gid: Map<number, number>;
  /** Advance of each new glyph id, font units. */
  advances: number[];
  unitsPerEm: number;
  ascender: number;
  descender: number;
  /** The font's box (head xMin, yMin, xMax, yMax), font units. */
  bbox: [number, number, number, number];
}

const TABLES_KEPT = ["OS/2", "cvt ", "fpgm", "prep"];

/**
 * The subset of a TrueType font holding `glyphs` (old ids; their composite parts are added). `chars` (old glyph id →
 * its character) adds a Unicode `cmap` (format 12): not needed by a PDF, but it makes the subset a font that reads
 * back on its own (the tests compare its outlines with the original's).
 */
export function subsetFont(bytes: Uint8Array, glyphs: Iterable<number>, chars?: Map<number, string>): FontSubset {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (o: number) => String.fromCharCode(bytes[o]!, bytes[o + 1]!, bytes[o + 2]!, bytes[o + 3]!);
  const tables = new Map<string, { offset: number; length: number }>();
  for (let i = 0, n = v.getUint16(4); i < n; i++) {
    const at = 12 + 16 * i;
    tables.set(tag(at), { offset: v.getUint32(at + 8), length: v.getUint32(at + 12) });
  }
  const need = (t: string) => {
    const x = tables.get(t);
    if (!x) throw new Error(`the font has no '${t}' table (only TrueType outlines can be embedded)`);
    return x;
  };
  const head = need("head"), hhea = need("hhea"), maxp = need("maxp"), hmtx = need("hmtx"), loca = need("loca"), glyf = need("glyf");
  const longLoca = v.getInt16(head.offset + 50) === 1;
  const numGlyphs = v.getUint16(maxp.offset + 4);
  const numHMetrics = v.getUint16(hhea.offset + 34);
  const range = (g: number): [number, number] => {
    const a = longLoca ? v.getUint32(loca.offset + 4 * g) : 2 * v.getUint16(loca.offset + 2 * g);
    const b = longLoca ? v.getUint32(loca.offset + 4 * g + 4) : 2 * v.getUint16(loca.offset + 2 * g + 2);
    return [glyf.offset + a, glyf.offset + b];
  };
  const advance = (g: number) => v.getUint16(hmtx.offset + 4 * Math.min(g, numHMetrics - 1));
  const lsb = (g: number) => (g < numHMetrics ? v.getInt16(hmtx.offset + 4 * g + 2) : v.getInt16(hmtx.offset + 4 * numHMetrics + 2 * (g - numHMetrics)));

  // A composite glyph's components: [offset of the glyph index in the file, the index].
  const components = (g: number): [number, number][] => {
    const [a, b] = range(g);
    if (b <= a || v.getInt16(a) >= 0) return [];
    const out: [number, number][] = [];
    let p = a + 10, more = true;
    while (more) {
      const flags = v.getUint16(p);
      out.push([p + 2, v.getUint16(p + 2)]);
      p += 4 + (flags & 1 ? 4 : 2) + (flags & 8 ? 2 : flags & 0x40 ? 4 : flags & 0x80 ? 8 : 0);
      more = (flags & 0x20) !== 0;
    }
    return out;
  };

  // The glyphs kept: .notdef, those asked, and every component of a kept composite.
  const order: number[] = [0];
  const gid = new Map<number, number>([[0, 0]]);
  const keep = (g: number) => {
    if (g >= numGlyphs || gid.has(g)) return;
    gid.set(g, order.length);
    order.push(g);
    for (const [, c] of components(g)) keep(c);
  };
  for (const g of glyphs) keep(g);

  // glyf and loca (long offsets), each glyph padded to 4 bytes; composites' component indices renumbered.
  const pieces: Uint8Array[] = [];
  const offsets: number[] = [0];
  let total = 0;
  for (const g of order) {
    const [a, b] = range(g);
    const data = bytes.slice(a, Math.max(a, b));
    if (data.length) {
      const dv = new DataView(data.buffer);
      for (const [at, c] of components(g)) dv.setUint16(at - a, gid.get(c)!);
    }
    const padded = new Uint8Array((data.length + 3) & ~3);
    padded.set(data);
    pieces.push(padded);
    total += padded.length;
    offsets.push(total);
  }
  const glyfOut = concat(pieces);
  const locaOut = new Uint8Array(4 * offsets.length);
  offsets.forEach((o, i) => new DataView(locaOut.buffer).setUint32(4 * i, o));
  const hmtxOut = new Uint8Array(4 * order.length);
  order.forEach((g, i) => { const d = new DataView(hmtxOut.buffer); d.setUint16(4 * i, advance(g)); d.setInt16(4 * i + 2, lsb(g)); });

  const copy = (t: { offset: number; length: number }) => bytes.slice(t.offset, t.offset + t.length);
  const headOut = copy(head);
  new DataView(headOut.buffer).setUint32(8, 0); // checkSumAdjustment, set below
  new DataView(headOut.buffer).setInt16(50, 1); // long loca
  const hheaOut = copy(hhea);
  new DataView(hheaOut.buffer).setUint16(34, order.length);
  const maxpOut = copy(maxp);
  new DataView(maxpOut.buffer).setUint16(4, order.length);
  // post format 3: no glyph names.
  const post = new Uint8Array(32);
  new DataView(post.buffer).setUint32(0, 0x00030000);

  const out: Record<string, Uint8Array> = { head: headOut, hhea: hheaOut, maxp: maxpOut, hmtx: hmtxOut, loca: locaOut, glyf: glyfOut, post };
  for (const t of TABLES_KEPT) { const x = tables.get(t); if (x) out[t] = copy(x); }
  if (chars?.size) out.cmap = cmap12([...chars].filter(([g]) => gid.has(g)).map(([g, ch]) => [ch.codePointAt(0)!, gid.get(g)!] as [number, number]));
  const file = assemble(out);
  // head.checkSumAdjustment = 0xB1B0AFBA − the whole font's checksum.
  const headAt = tableOffset(file, "head");
  new DataView(file.buffer).setUint32(headAt + 8, (0xb1b0afba - checksum(file)) >>> 0);

  const hv = new DataView(headOut.buffer);
  return {
    bytes: file,
    gid,
    advances: order.map(advance),
    unitsPerEm: hv.getUint16(18),
    ascender: v.getInt16(hhea.offset + 4),
    descender: v.getInt16(hhea.offset + 6),
    bbox: [hv.getInt16(36), hv.getInt16(38), hv.getInt16(40), hv.getInt16(42)],
  };
}

/** A cmap with one subtable, Windows Unicode full repertoire (3, 10), format 12: one group per character. */
function cmap12(pairs: [number, number][]): Uint8Array {
  const sorted = [...new Map(pairs).entries()].sort((a, b) => a[0] - b[0]);
  const out = new Uint8Array(12 + 16 + 12 * sorted.length);
  const v = new DataView(out.buffer);
  v.setUint16(0, 0); v.setUint16(2, 1);
  v.setUint16(4, 3); v.setUint16(6, 10); v.setUint32(8, 12);
  v.setUint16(12, 12); v.setUint16(14, 0); v.setUint32(16, 16 + 12 * sorted.length); v.setUint32(20, 0); v.setUint32(24, sorted.length);
  sorted.forEach(([cp, g], i) => { v.setUint32(28 + 12 * i, cp); v.setUint32(32 + 12 * i, cp); v.setUint32(36 + 12 * i, g); });
  return out;
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

function checksum(b: Uint8Array): number {
  const padded = b.length % 4 ? concat([b, new Uint8Array(4 - (b.length % 4))]) : b;
  const v = new DataView(padded.buffer, padded.byteOffset, padded.byteLength);
  let s = 0;
  for (let i = 0; i < padded.length; i += 4) s = (s + v.getUint32(i)) >>> 0;
  return s;
}

/** A font file from its tables: the offset table, the directory sorted by tag, each table 4-byte aligned. */
function assemble(tables: Record<string, Uint8Array>): Uint8Array {
  const tags = Object.keys(tables).sort();
  const n = tags.length;
  const pow = 2 ** Math.floor(Math.log2(n));
  const header = new Uint8Array(12 + 16 * n);
  const hv = new DataView(header.buffer);
  hv.setUint32(0, 0x00010000);
  hv.setUint16(4, n);
  hv.setUint16(6, pow * 16);
  hv.setUint16(8, Math.log2(pow));
  hv.setUint16(10, n * 16 - pow * 16);
  const parts: Uint8Array[] = [header];
  let at = header.length;
  tags.forEach((t, i) => {
    const data = tables[t]!;
    const e = 12 + 16 * i;
    for (let k = 0; k < 4; k++) hv.setUint8(e + k, t.charCodeAt(k));
    hv.setUint32(e + 4, checksum(data));
    hv.setUint32(e + 8, at);
    hv.setUint32(e + 12, data.length);
    const padded = new Uint8Array((data.length + 3) & ~3);
    padded.set(data);
    parts.push(padded);
    at += padded.length;
  });
  return concat(parts);
}

function tableOffset(file: Uint8Array, t: string): number {
  const v = new DataView(file.buffer, file.byteOffset, file.byteLength);
  for (let i = 0, n = v.getUint16(4); i < n; i++) {
    const e = 12 + 16 * i;
    if (String.fromCharCode(file[e]!, file[e + 1]!, file[e + 2]!, file[e + 3]!) === t) return v.getUint32(e + 8);
  }
  throw new Error(`no ${t} table`);
}
