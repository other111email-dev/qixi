/**
 * A small TrueType reader (Niulang D0162): glyph outlines, advances and `kern` pairs from a .ttf, for text in
 * sketches. Portable (Zhinü D0019): it takes the file's bytes; the knowledge base (Node) reads the file. Our own,
 * written from Apple's and Microsoft's published TrueType / OpenType specifications (tables `head`, `maxp`,
 * `hhea`, `hmtx`, `cmap` formats 4 and 12, `loca`, `glyf` simple and composite glyphs, `kern` format 0), so no
 * new dependency (Zhinü D0010).
 *
 * Why `kern` and not GPOS: FreeCAD 1.1.4's ShapeString (src/Mod/Part/App/FT2FC.cpp) asks FreeType for kerning
 * with `FT_Get_Kerning`, which reads only the `kern` table; reading the same table gives the same spacing.
 * TrueType outlines are quadratic: each curved piece is a quadratic Bézier (an off-curve control point between two
 * on-curve points; two off-curve points in a row imply an on-curve point half way between them).
 */

export interface FontPoint { x: number; y: number }
/** One piece of a glyph contour in font units: a straight line, or a quadratic Bézier through `ctrl`. */
export interface GlyphSegment { from: FontPoint; to: FontPoint; ctrl?: FontPoint }
export interface Glyph {
  index: number;
  /** Closed contours, each a list of segments end to end. */
  contours: GlyphSegment[][];
  advance: number;
}

export interface Font {
  /** The family name from the `name` table, when it has one. */
  family: string;
  unitsPerEm: number;
  ascender: number;
  descender: number;
  /** Height of a capital H in font units (from its outline), the size text is measured by when asked. */
  capHeight: number;
  glyphIndex(codePoint: number): number;
  glyph(index: number): Glyph;
  /** Kerning between two glyphs (font units, usually negative), from the `kern` table; 0 without one. */
  kerning(left: number, right: number): number;
}

class Reader {
  readonly v: DataView;
  constructor(bytes: Uint8Array) { this.v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength); }
  u8(o: number) { return this.v.getUint8(o); }
  u16(o: number) { return this.v.getUint16(o); }
  i16(o: number) { return this.v.getInt16(o); }
  u32(o: number) { return this.v.getUint32(o); }
  tag(o: number) { return String.fromCharCode(this.u8(o), this.u8(o + 1), this.u8(o + 2), this.u8(o + 3)); }
}

/** Read a TrueType font (glyf outlines). Throws in words for a font it can't read (CFF / OpenType-PostScript, a collection). */
export function readFont(bytes: Uint8Array): Font {
  const r = new Reader(bytes);
  const version = r.u32(0);
  if (r.tag(0) === "ttcf") throw new Error("this is a font collection (.ttc); give one .ttf");
  if (r.tag(0) === "OTTO") throw new Error("this font has PostScript (CFF) outlines; only TrueType (.ttf, glyf) outlines are read");
  if (version !== 0x00010000 && r.tag(0) !== "true") throw new Error("this isn't a TrueType font");
  const tables = new Map<string, { offset: number; length: number }>();
  const n = r.u16(4);
  for (let i = 0; i < n; i++) {
    const at = 12 + 16 * i;
    tables.set(r.tag(at), { offset: r.u32(at + 8), length: r.u32(at + 12) });
  }
  const need = (t: string) => {
    const x = tables.get(t);
    if (!x) throw new Error(`the font has no '${t}' table`);
    return x.offset;
  };
  const head = need("head"), maxp = need("maxp"), hhea = need("hhea"), hmtx = need("hmtx"), loca = need("loca"), glyf = need("glyf"), cmap = need("cmap");
  const unitsPerEm = r.u16(head + 18);
  const longLoca = r.i16(head + 50) === 1;
  const numGlyphs = r.u16(maxp + 4);
  const ascender = r.i16(hhea + 4), descender = r.i16(hhea + 6);
  const numHMetrics = r.u16(hhea + 34);
  const glyphOffset = (i: number): [number, number] => (longLoca ? [r.u32(loca + 4 * i), r.u32(loca + 4 * i + 4)] : [2 * r.u16(loca + 2 * i), 2 * r.u16(loca + 2 * i + 2)]);
  const advance = (i: number) => r.u16(hmtx + 4 * Math.min(i, numHMetrics - 1));

  // cmap: a Unicode subtable, format 12 (full Unicode) preferred, else format 4 (the BMP).
  let fmt12: number | undefined, fmt4: number | undefined;
  for (let i = 0, k = r.u16(cmap + 2); i < k; i++) {
    const pid = r.u16(cmap + 4 + 8 * i), eid = r.u16(cmap + 6 + 8 * i), off = cmap + r.u32(cmap + 8 + 8 * i);
    const unicode = pid === 0 || (pid === 3 && (eid === 1 || eid === 10));
    if (!unicode) continue;
    const f = r.u16(off);
    if (f === 12) fmt12 ??= off;
    else if (f === 4) fmt4 ??= off;
  }
  if (fmt12 === undefined && fmt4 === undefined) throw new Error("the font has no Unicode character map");
  const glyphIndex = (cp: number): number => {
    if (fmt12 !== undefined) {
      const groups = r.u32(fmt12 + 12);
      for (let g = 0; g < groups; g++) {
        const at = fmt12 + 16 + 12 * g, s = r.u32(at), e = r.u32(at + 4);
        if (cp >= s && cp <= e) return r.u32(at + 8) + cp - s;
      }
      return 0;
    }
    const t = fmt4!, seg = r.u16(t + 6) / 2;
    const ends = t + 14, starts = ends + 2 * seg + 2, deltas = starts + 2 * seg, ranges = deltas + 2 * seg;
    for (let s = 0; s < seg; s++) {
      if (cp > r.u16(ends + 2 * s)) continue;
      const start = r.u16(starts + 2 * s);
      if (cp < start) return 0;
      const ro = r.u16(ranges + 2 * s);
      if (!ro) return (cp + r.i16(deltas + 2 * s)) & 0xffff;
      const g = r.u16(ranges + 2 * s + ro + 2 * (cp - start));
      return g ? (g + r.i16(deltas + 2 * s)) & 0xffff : 0;
    }
    return 0;
  };

  // kern format 0 (the table FreeType's FT_Get_Kerning reads).
  const kernPairs = new Map<number, number>();
  const kern = tables.get("kern");
  if (kern) {
    let at = kern.offset + 4;
    for (let t = 0, nt = r.u16(kern.offset + 2); t < nt; t++) {
      const len = r.u16(at + 2), coverage = r.u16(at + 4);
      if (coverage >> 8 === 0 && (coverage & 1)) {
        for (let p = 0, np = r.u16(at + 6); p < np; p++) {
          const q = at + 14 + 6 * p;
          kernPairs.set(r.u16(q) * 65536 + r.u16(q + 2), r.i16(q + 4));
        }
      }
      at += len;
    }
  }

  const contoursOf = (index: number, depth = 0): FontPoint[][] & { onCurve?: boolean[][] } => {
    if (depth > 8) throw new Error("the font's composite glyphs nest too deep");
    if (index >= numGlyphs) return [];
    const [a, b] = glyphOffset(index);
    if (b <= a) return []; // an empty glyph (space)
    const g = glyf + a;
    const nc = r.i16(g);
    const out: FontPoint[][] & { onCurve?: boolean[][] } = [];
    out.onCurve = [];
    if (nc >= 0) {
      const endPts = Array.from({ length: nc }, (_, i) => r.u16(g + 10 + 2 * i));
      const count = nc ? endPts[nc - 1]! + 1 : 0;
      let p = g + 10 + 2 * nc;
      p += 2 + r.u16(p); // instructions
      const flags: number[] = [];
      while (flags.length < count) {
        const f = r.u8(p++);
        flags.push(f);
        if (f & 8) { let rep = r.u8(p++); while (rep-- > 0) flags.push(f); }
      }
      const coords = (short: number, same: number) => {
        const vals: number[] = [];
        let v = 0;
        for (const f of flags) {
          if (f & short) { const d = r.u8(p++); v += f & same ? d : -d; }
          else if (!(f & same)) { v += r.i16(p); p += 2; }
          vals.push(v);
        }
        return vals;
      };
      const xs = coords(2, 16), ys = coords(4, 32);
      let s = 0;
      for (const e of endPts) {
        out.push(Array.from({ length: e - s + 1 }, (_, k) => ({ x: xs[s + k]!, y: ys[s + k]! })));
        out.onCurve.push(Array.from({ length: e - s + 1 }, (_, k) => (flags[s + k]! & 1) === 1));
        s = e + 1;
      }
      return out;
    }
    // A composite glyph: its parts, each moved (and scaled) as its flags say.
    let p = g + 10, more = true;
    while (more) {
      const flags = r.u16(p), part = r.u16(p + 2);
      p += 4;
      let dx: number, dy: number;
      if (flags & 1) { dx = r.i16(p); dy = r.i16(p + 2); p += 4; }
      else { dx = (r.u8(p) << 24) >> 24; dy = (r.u8(p + 1) << 24) >> 24; p += 2; }
      if (!(flags & 2)) { dx = 0; dy = 0; } // matching points instead of offsets: not used by the bundled font
      let m = [1, 0, 0, 1];
      const f2 = (o: number) => r.i16(o) / 16384;
      if (flags & 8) { const s = f2(p); m = [s, 0, 0, s]; p += 2; }
      else if (flags & 0x40) { m = [f2(p), 0, 0, f2(p + 2)]; p += 4; }
      else if (flags & 0x80) { m = [f2(p), f2(p + 2), f2(p + 4), f2(p + 6)]; p += 8; }
      const sub = contoursOf(part, depth + 1);
      sub.forEach((c, i) => {
        out.push(c.map((q) => ({ x: m[0]! * q.x + m[2]! * q.y + dx, y: m[1]! * q.x + m[3]! * q.y + dy })));
        out.onCurve!.push(sub.onCurve![i]!);
      });
      more = (flags & 0x20) !== 0;
    }
    return out;
  };

  const glyph = (index: number): Glyph => {
    const pts = contoursOf(index);
    const contours = pts.map((c, ci) => toSegments(c, pts.onCurve![ci]!)).filter((c) => c.length);
    return { index, contours, advance: advance(index) };
  };

  // The family name (name id 1), Windows Unicode or Mac Roman.
  let family = "";
  const nameT = tables.get("name");
  if (nameT) {
    const base = nameT.offset, count = r.u16(base + 2), strings = base + r.u16(base + 4);
    for (let i = 0; i < count && !family; i++) {
      const at = base + 6 + 12 * i;
      const pid = r.u16(at), nid = r.u16(at + 6), len = r.u16(at + 8), off = strings + r.u16(at + 10);
      if (nid !== 1) continue;
      if (pid === 3 || pid === 0) family = String.fromCharCode(...Array.from({ length: len / 2 }, (_, k) => r.u16(off + 2 * k)));
      else if (pid === 1) family = String.fromCharCode(...Array.from({ length: len }, (_, k) => r.u8(off + k)));
    }
  }
  const H = glyph(glyphIndex(72));
  const capHeight = H.contours.length ? Math.max(...H.contours.flat().map((s) => s.from.y)) : ascender;
  return { family, unitsPerEm, ascender, descender, capHeight, glyphIndex, glyph, kerning: (a, b) => kernPairs.get(a * 65536 + b) ?? 0 };
}

/** A TrueType contour (points with on / off curve flags) as lines and quadratic Béziers. */
function toSegments(pts: FontPoint[], on: boolean[]): GlyphSegment[] {
  const n = pts.length;
  if (n < 2) return [];
  // Start at an on-curve point; with none, at the midpoint of the first two off-curve points.
  let first = on.indexOf(true);
  const seq: { p: FontPoint; on: boolean }[] = [];
  if (first < 0) {
    const m = { x: (pts[0]!.x + pts[1]!.x) / 2, y: (pts[0]!.y + pts[1]!.y) / 2 };
    seq.push({ p: m, on: true });
    for (let k = 1; k <= n; k++) seq.push({ p: pts[k % n]!, on: false });
    first = 0;
  } else {
    for (let k = 0; k <= n; k++) seq.push({ p: pts[(first + k) % n]!, on: on[(first + k) % n]! });
  }
  const out: GlyphSegment[] = [];
  let at = seq[0]!.p, ctrl: FontPoint | undefined;
  const same = (a: FontPoint, b: FontPoint) => a.x === b.x && a.y === b.y;
  for (let k = 1; k < seq.length; k++) {
    const { p, on: isOn } = seq[k]!;
    if (isOn) {
      if (ctrl) out.push({ from: at, ctrl, to: p });
      else if (!same(at, p)) out.push({ from: at, to: p });
      at = p;
      ctrl = undefined;
    } else if (ctrl) {
      const mid = { x: (ctrl.x + p.x) / 2, y: (ctrl.y + p.y) / 2 };
      out.push({ from: at, ctrl, to: mid });
      at = mid;
      ctrl = p;
    } else ctrl = p;
  }
  if (ctrl) out.push({ from: at, ctrl, to: seq[0]!.p });
  // A quadratic whose control point is on its chord is a straight line (keeps the profile simple).
  return out.map((s) => {
    if (!s.ctrl) return s;
    const cr = (s.to.x - s.from.x) * (s.ctrl.y - s.from.y) - (s.to.y - s.from.y) * (s.ctrl.x - s.from.x);
    return Math.abs(cr) < 1e-9 ? { from: s.from, to: s.to } : s;
  });
}
