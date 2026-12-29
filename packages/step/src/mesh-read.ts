/**
 * Reading triangle files for the Qixi tools (Niulang 0242): STL (binary and text), OBJ and 3MF, with our own code (no
 * dependency). Portable: the caller gives the inflate for 3MF's zip (Node: zlib's `inflateRawSync`).
 *
 * Sources read for the formats: 3MF Core Specification 1.3 (3MF Consortium: units, `object` / `components` / `build`,
 * the 12-number transform as a row-vector matrix, part names inside the package), its Production Extension 1.1
 * (`p:path`: an object in another model part of the same package), PKWARE APPNOTE 6.3 (the zip, ZIP64 records too).
 * STL and OBJ have no standard: STL as the 80-byte header + count + 50 bytes per triangle everyone writes, OBJ's `v`
 * and `f` lines (the rest, materials and other files it names, is not read).
 *
 * **A file from anywhere is not trusted.** Every count is checked against the bytes that are there before anything is
 * made from it, the unpacked size is bounded while unpacking, no name leads out of the archive, no other file is ever
 * opened, and a number that isn't one is refused. The messages are for a person: what is wrong, and where.
 */

/** One object's triangles, millimetres (the unit applied). */
export interface RawMesh {
  name: string;
  /** xyz per corner point. */
  position: Float64Array;
  /** 3 per triangle. */
  index: Uint32Array;
}

export type MeshFormat = "stl" | "obj" | "3mf";
/** What a person can say an STL's or OBJ's numbers are in (neither file says). */
export type MeshUnit = "mm" | "inch";
export const MESH_UNIT_MM: Record<MeshUnit, number> = { mm: 1, inch: 25.4 };

/** 3MF's `unit` values in mm (Core Specification 1.3, §3.4.1 ST_Unit). */
const UNIT_3MF: Record<string, number> = { micron: 0.001, millimeter: 1, centimeter: 10, inch: 25.4, foot: 304.8, meter: 1000 };

export const MESH_LIMITS = {
  /**
   * Triangles in one file (after placing a 3MF's copies). Measured in Niulang 0242: a free shape of half a million, the
   * slowest kind, took 36 s to look over on a busy four-core laptop, and 1.2 GB; a million took over 100 s.
   */
  triangles: 500_000,
  /**
   * Points in one file (after placing a 3MF's copies): three for each triangle, what an STL has. A file can hold points no
   * triangle uses, and place them again and again: without this, fifty thousand copies of a million points.
   */
  points: 1_500_000,
  /** The file: its base64 has to fit one message to the server (100 MiB, the WebSocket library's own limit). */
  fileBytes: 72 * 1024 * 1024,
  /**
   * A 3MF unpacked, all parts together: half a million triangles and a quarter million points as XML are about
   * 40 MB (45 characters a triangle, 65 a point), so this is six times the largest file that would be taken.
   */
  unpackedBytes: 256 * 1024 * 1024,
  /** mm from the origin: a 32-bit number, what STL holds, is coarser than 0.06 mm beyond this. */
  coordinate: 1_000_000,
  /**
   * Objects, components and placed items of a 3MF, each; also how many placements are followed. Each is a mesh of its own to
   * hand over: 49 000 held the server for 1.7 s (Niulang 0242), so a fifth of that.
   */
  parts: 10_000,
  /** Corners of one OBJ polygon (cutting it into triangles takes time with the square of them). */
  polygon: 1000,
};

/** Unpack a deflated zip entry, at most `max` bytes; must throw when there are more. */
export type Inflate = (data: Uint8Array, max: number) => Uint8Array;

export const meshFormatOf = (name: string): MeshFormat | undefined => /\.(stl|obj|3mf)$/i.exec(name)?.[1]?.toLowerCase() as MeshFormat | undefined;

// In every browser and in Node; not in the portable type library.
declare const TextDecoder: { new (label?: string): { decode(b: Uint8Array): string } };
const latin1 = (b: Uint8Array) => new TextDecoder("latin1").decode(b);
const count = (n: number) => String(n).replace(/\B(?=(\d{3})+$)/g, " ");
const tooMany = (n: number) => new Error(`It has ${n > MESH_LIMITS.triangles ? `${count(n)}` : "too many"} triangles; the most Niulang takes is ${count(MESH_LIMITS.triangles)}. Reduce it first in the program it came from.`);

const tooManyPoints = () => new Error(`It has more than ${count(MESH_LIMITS.points)} points; the most Niulang takes is ${count(MESH_LIMITS.triangles)} triangles. Reduce it first in the program it came from.`);

/** Triangles added one by one, checked and bounded. */
class Growing {
  pos = new Float64Array(3 * 1024);
  idx = new Uint32Array(3 * 1024);
  np = 0;
  ni = 0;
  scale: number;
  constructor(scale: number) {
    this.scale = scale;
  }
  point(x: number, y: number, z: number, where: () => string): void {
    const s = this.scale, X = x * s, Y = y * s, Z = z * s, m = MESH_LIMITS.coordinate;
    // Written so NaN fails too.
    if (!(Math.abs(X) <= m && Math.abs(Y) <= m && Math.abs(Z) <= m)) {
      throw new Error([X, Y, Z].some((v) => !Number.isFinite(v)) ? `${where()} has a coordinate that isn't a number.` : `${where()} is more than ${count(m / 1000)} m from the origin.`);
    }
    if (this.np >= 3 * MESH_LIMITS.points) throw tooManyPoints();
    if (this.np === this.pos.length) { const n = new Float64Array(2 * this.pos.length); n.set(this.pos); this.pos = n; }
    this.pos[this.np++] = X; this.pos[this.np++] = Y; this.pos[this.np++] = Z;
  }
  tri(a: number, b: number, c: number): void {
    if (this.ni >= 3 * MESH_LIMITS.triangles) throw tooMany(0);
    if (this.ni === this.idx.length) { const n = new Uint32Array(2 * this.idx.length); n.set(this.idx); this.idx = n; }
    this.idx[this.ni++] = a; this.idx[this.ni++] = b; this.idx[this.ni++] = c;
  }
  done(name: string): RawMesh {
    return { name, position: this.pos.slice(0, this.np), index: this.idx.slice(0, this.ni) };
  }
}

/** A number as these files write it; anything else (also "", "0x10", "nan") is NaN. */
const num = (t: string | undefined): number => (t !== undefined && /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(t) ? Number(t) : NaN);

function readStl(b: Uint8Array, scale: number): RawMesh {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const n = b.length >= 84 ? dv.getUint32(80, true) : -1;
  // Many binary files start with "solid" too: the size decides, then the word.
  const text = !(n >= 0 && 84 + 50 * n === b.length) && /^\s*solid\b/i.test(latin1(b.subarray(0, 256)));
  if (text) return readStlText(b, scale);
  if (n < 0) throw new Error("This isn't an STL file: too short for a binary one, and it doesn't start with \"solid\".");
  if (84 + 50 * n > b.length) throw new Error(`This STL is cut short or isn't one: it says ${count(n)} triangles, and there are bytes for ${count(Math.floor((b.length - 84) / 50))}.`);
  if (n > MESH_LIMITS.triangles) throw tooMany(n);
  const g = new Growing(scale);
  for (let t = 0; t < n; t++) {
    const o = 84 + 50 * t + 12; // the normal is not read: the corners' order gives it
    for (let k = 0; k < 3; k++) g.point(dv.getFloat32(o + 12 * k, true), dv.getFloat32(o + 12 * k + 4, true), dv.getFloat32(o + 12 * k + 8, true), () => `Triangle ${t + 1}`);
    g.tri(3 * t, 3 * t + 1, 3 * t + 2);
  }
  return g.done("");
}

function readStlText(b: Uint8Array, scale: number): RawMesh {
  const s = latin1(b);
  const g = new Growing(scale);
  const re = /\b(?:vertex[ \t]+(\S+)[ \t]+(\S+)[ \t]+(\S+)|(endloop))/gi;
  let corners = 0, t = 0;
  for (let m = re.exec(s); m; m = re.exec(s)) {
    if (m[4]) {
      if (corners !== 3) throw new Error(`Triangle ${t + 1} has ${corners} corners.`);
      g.tri(3 * t, 3 * t + 1, 3 * t + 2);
      t++;
      corners = 0;
    } else {
      if (++corners > 3) throw new Error(`Triangle ${t + 1} has more than 3 corners.`);
      g.point(num(m[1]), num(m[2]), num(m[3]), () => `Triangle ${t + 1}`);
    }
  }
  if (corners) throw new Error(`This STL is cut short: it ends inside triangle ${t + 1}.`);
  return g.done("");
}

function readObj(b: Uint8Array, scale: number): RawMesh {
  if (b.subarray(0, 4096).includes(0)) throw new Error("This isn't an OBJ file (it isn't text).");
  const g = new Growing(scale);
  const s = latin1(b);
  let line = 0;
  for (let at = 0; at < s.length; ) {
    let l = "";
    for (;;) { // a line, with those a backslash continues
      let e = s.indexOf("\n", at);
      if (e < 0) e = s.length;
      const part = s.slice(at, e).trim();
      at = e + 1;
      line++;
      if (part.endsWith("\\") && at < s.length) { l += `${part.slice(0, -1)} `; if (l.length > 1 << 20) throw new Error(`Line ${line} is too long.`); }
      else { l += part; break; }
    }
    const c0 = l.charCodeAt(0), sp = l.charCodeAt(1);
    if (sp !== 32 && sp !== 9) continue; // vn, vt, comments, groups, materials
    if (c0 === 118 /* v */) {
      const w = l.split(/\s+/);
      g.point(num(w[1]), num(w[2]), num(w[3]), () => `Line ${line}`);
    } else if (c0 === 102 /* f */) {
      const w = l.split(/\s+/);
      const n = w.length - 1, have = g.np / 3;
      if (n < 3) throw new Error(`Line ${line}: a face needs 3 corners or more.`);
      if (n > MESH_LIMITS.polygon) throw new Error(`Line ${line}: a face with ${count(n)} corners; the most is ${count(MESH_LIMITS.polygon)}.`);
      const v = w.slice(1).map((x) => {
        const i = /^(-?\d+)(\/|$)/.exec(x);
        const k = i ? Number(i[1]) : NaN;
        const p = k < 0 ? have + k : k - 1; // 1 is the first point, −1 the last one so far
        if (!(p >= 0 && p < have)) throw new Error(`Line ${line}: a face names point ${x.slice(0, 20)}, which isn't there.`);
        return p;
      });
      if (n === 3) g.tri(v[0]!, v[1]!, v[2]!);
      else for (const [x, y, z] of cutPolygon(v, g.pos)) g.tri(x, y, z);
    }
  }
  return g.done("");
}

/** A polygon's corners as triangles, by clipping ears (right for a hollow outline too; a crossed one falls back to a fan). */
function cutPolygon(v: number[], pos: Float64Array): [number, number, number][] {
  // Newell's normal, then the plane axis pair it is largest on.
  let nx = 0, ny = 0, nz = 0;
  for (let i = 0; i < v.length; i++) {
    const p = 3 * v[i]!, q = 3 * v[(i + 1) % v.length]!;
    nx += (pos[p + 1]! - pos[q + 1]!) * (pos[p + 2]! + pos[q + 2]!);
    ny += (pos[p + 2]! - pos[q + 2]!) * (pos[p]! + pos[q]!);
    nz += (pos[p]! - pos[q]!) * (pos[p + 1]! + pos[q + 1]!);
  }
  const ax = Math.abs(nx), ay = Math.abs(ny), az = Math.abs(nz);
  const [u, w, sign] = az >= ax && az >= ay ? [0, 1, Math.sign(nz)] : ax >= ay ? [1, 2, Math.sign(nx)] : [2, 0, Math.sign(ny)];
  const X = (i: number) => pos[3 * i + u]!, Y = (i: number) => pos[3 * i + w]!;
  const area = (a: number, b: number, c: number) => sign * ((X(b) - X(a)) * (Y(c) - Y(a)) - (X(c) - X(a)) * (Y(b) - Y(a)));
  const left = v.slice();
  const out: [number, number, number][] = [];
  while (left.length > 3) {
    let cut = -1;
    for (let i = 0; i < left.length && cut < 0; i++) {
      const a = left[(i + left.length - 1) % left.length]!, b = left[i]!, c = left[(i + 1) % left.length]!;
      if (area(a, b, c) <= 0) continue;
      if (left.every((p) => p === a || p === b || p === c || !(area(a, b, p) >= 0 && area(b, c, p) >= 0 && area(c, a, p) >= 0))) cut = i;
    }
    if (cut < 0) break;
    out.push([left[(cut + left.length - 1) % left.length]!, left[cut]!, left[(cut + 1) % left.length]!]);
    left.splice(cut, 1);
  }
  for (let i = 1; i + 1 < left.length; i++) out.push([left[0]!, left[i]!, left[i + 1]!]);
  return out;
}

// ── 3MF: the zip ─────────────────────────────────────────────────────────────────────────────────────────

interface ZipPart { name: string; method: number; crc: number; packed: number; size: number; at: number }

let crcTable: Uint32Array | undefined;
function crc32(b: Uint8Array): number {
  crcTable ??= Uint32Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  let c = 0xffffffff;
  for (let i = 0; i < b.length; i++) c = crcTable[(c ^ b[i]!) & 255]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** The archive's parts by name (lower case: package part names don't differ by case), from its central directory. */
function zipParts(b: Uint8Array): Map<string, ZipPart> {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const bad = (why: string) => new Error(`This 3MF's archive is damaged (${why}).`);
  if (b.length < 22 || dv.getUint32(0, true) !== 0x04034b50) throw new Error("This isn't a 3MF file (it isn't a zip archive).");
  let end = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 65557); i--) if (dv.getUint32(i, true) === 0x06054b50) { end = i; break; }
  if (end < 0) throw bad("it has no list of its parts; the file may be cut short");
  /** A 64-bit number that a file this size can use, else a refusal. */
  const u64 = (o: number) => {
    if (o + 8 > b.length) throw bad("a record runs past its end");
    const v = dv.getUint32(o, true) + dv.getUint32(o + 4, true) * 2 ** 32;
    return v;
  };
  let entries = dv.getUint16(end + 10, true), p = dv.getUint32(end + 16, true);
  if ((entries === 0xffff || p === 0xffffffff) && end >= 20 && dv.getUint32(end - 20, true) === 0x07064b50) {
    const e = u64(end - 20 + 8);
    if (e + 56 > b.length || dv.getUint32(e, true) !== 0x06064b50) throw bad("its ZIP64 record isn't there");
    entries = u64(e + 32);
    p = u64(e + 48);
  }
  if (entries * 46 > b.length) throw bad(`it says ${count(entries)} parts, more than fit in it`);
  const out = new Map<string, ZipPart>();
  for (let k = 0; k < entries; k++) {
    if (p + 46 > b.length || dv.getUint32(p, true) !== 0x02014b50) throw bad("its list of parts is broken");
    const nameLen = dv.getUint16(p + 28, true), extraLen = dv.getUint16(p + 30, true), next = p + 46 + nameLen + extraLen + dv.getUint16(p + 32, true);
    if (next > b.length) throw bad("its list of parts is broken");
    const name = new TextDecoder().decode(b.subarray(p + 46, p + 46 + nameLen));
    let size = dv.getUint32(p + 24, true), packed = dv.getUint32(p + 20, true), at = dv.getUint32(p + 42, true);
    if (size === 0xffffffff || packed === 0xffffffff || at === 0xffffffff) {
      for (let x = p + 46 + nameLen, xe = x + extraLen; x + 4 <= xe; x += 4 + dv.getUint16(x + 2, true)) {
        if (dv.getUint16(x, true) !== 1) continue;
        let o = x + 4;
        if (size === 0xffffffff) { size = u64(o); o += 8; }
        if (packed === 0xffffffff) { packed = u64(o); o += 8; }
        if (at === 0xffffffff) at = u64(o);
      }
    }
    if (dv.getUint16(p + 8, true) & 1) throw new Error("This 3MF is encrypted.");
    if (/^[/\\]|^[A-Za-z]:|\\|\0/.test(name) || name.split("/").includes("..")) throw new Error(`This 3MF is refused: a part's name leads out of the archive ("${name.replace(/[^\x20-\x7e]/g, "?").slice(0, 60)}").`);
    const key = name.toLowerCase();
    if (out.has(key)) throw bad(`two parts are called "${name.slice(0, 60)}"`);
    out.set(key, { name, method: dv.getUint16(p + 10, true), crc: dv.getUint32(p + 16, true), packed, size, at });
    p = next;
  }
  return out;
}

class Package {
  private b: Uint8Array;
  private inflate: Inflate;
  private left = MESH_LIMITS.unpackedBytes;
  private parts: Map<string, ZipPart>;
  constructor(b: Uint8Array, inflate: Inflate) {
    this.b = b;
    this.inflate = inflate;
    this.parts = zipParts(b);
  }
  /** A part's text, by its name in the package ("/3D/3dmodel.model"); undefined when there is none. */
  text(path: string): string | undefined {
    const e = this.parts.get(path.replace(/^\/+/, "").toLowerCase());
    if (!e) return undefined;
    const b = this.b, dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
    const damaged = () => new Error(`This 3MF is damaged: its part ${e.name.slice(0, 60)} can't be unpacked.`);
    const big = () => new Error(`This 3MF is refused: it unpacks to more than ${count(MESH_LIMITS.unpackedBytes / 1024 / 1024)} MB.`);
    if (e.at + 30 > b.length || dv.getUint32(e.at, true) !== 0x04034b50) throw damaged();
    const start = e.at + 30 + dv.getUint16(e.at + 26, true) + dv.getUint16(e.at + 28, true);
    if (start + e.packed > b.length) throw damaged();
    if (e.size > this.left) throw big();
    const raw = b.subarray(start, start + e.packed);
    if (e.method !== 0 && e.method !== 8) throw new Error(`This 3MF is packed in a way Niulang doesn't read (method ${e.method}).`);
    let data: Uint8Array;
    if (e.method === 0) data = raw;
    else {
      // The size it says, one byte more asked for: a part that unpacks to more than it says is refused, not unpacked.
      try { data = this.inflate(raw, e.size + 1); } catch { throw damaged(); }
    }
    if (data.length !== e.size || crc32(data) !== e.crc) throw damaged();
    this.left -= data.length;
    return new TextDecoder().decode(data);
  }
}

// ── 3MF: the model ───────────────────────────────────────────────────────────────────────────────────────

type Attrs = Record<string, string>;
const entities = (t: string) => (t.includes("&") ? t.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|(lt|gt|amp|quot|apos));/gi, (all, h: string, d: string, n: string) => {
  if (n) return { lt: "<", gt: ">", amp: "&", quot: "\"", apos: "'" }[n.toLowerCase()] ?? all;
  const c = h ? parseInt(h, 16) : Number(d);
  return c <= 0x10ffff ? String.fromCodePoint(c) : all;
}) : t);

/** Each tag of an XML text, opening and closing (an empty element is both). No document type, so no entities of its own. */
function tags(s: string, on: (name: string, attrs: () => Attrs, open: boolean) => void): void {
  for (let i = s.indexOf("<"); i >= 0; i = s.indexOf("<", i)) {
    if (s.startsWith("<!--", i)) { const e = s.indexOf("-->", i + 4); if (e < 0) return; i = e + 3; continue; }
    if (s.startsWith("<![CDATA[", i)) { const e = s.indexOf("]]>", i); if (e < 0) return; i = e + 3; continue; }
    if (s.startsWith("<!", i)) throw new Error("This 3MF is refused: its model has a document type, which 3MF doesn't allow.");
    // The end of the tag: a ">" outside quotes.
    let e = i + 1, quote = 0;
    for (; e < s.length; e++) {
      const c = s.charCodeAt(e);
      if (quote) { if (c === quote) quote = 0; } else if (c === 34 || c === 39) quote = c; else if (c === 62) break;
    }
    if (e >= s.length) throw new Error("This 3MF's model is cut short.");
    const close = s.charCodeAt(i + 1) === 47, empty = s.charCodeAt(e - 1) === 47;
    const body = s.slice(i + (close ? 2 : 1), empty ? e - 1 : e);
    i = e + 1;
    if (body.charCodeAt(0) === 63) continue; // <?xml …?>
    const full = /^[^\s]+/.exec(body)?.[0] ?? "";
    const name = full.slice(full.indexOf(":") + 1);
    if (!close) on(name, () => {
      const a: Attrs = {};
      for (const m of body.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) a[m[1]!] = entities(m[2] ?? m[3] ?? "");
      return a;
    }, true);
    if (close || empty) on(name, () => ({}), false);
  }
}

type M34 = readonly number[];
const IDENTITY: M34 = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
function matrix(t: string | undefined): M34 {
  if (t === undefined) return IDENTITY;
  const m = t.trim().split(/\s+/).map(num);
  if (m.length !== 12 || m.some((x) => !Number.isFinite(x))) throw new Error("This 3MF places a part with something that isn't 12 numbers.");
  return m;
}
/** First `a`, then `b` (row vectors, as 3MF writes them). */
function compose(a: M34, b: M34): M34 {
  const out: number[] = [];
  for (let r = 0; r < 4; r++) for (let c = 0; c < 3; c++) out.push(a[3 * r]! * b[c]! + a[3 * r + 1]! * b[3 + c]! + a[3 * r + 2]! * b[6 + c]! + (r === 3 ? b[9 + c]! : 0));
  return out;
}

interface Obj3mf { name: string; type: string; mesh?: RawMesh; parts: { id: string; path?: string; at: M34 }[] }
interface Model3mf { unit: number; objects: Map<string, Obj3mf>; build: { id: string; path?: string; at: M34 }[] }

/** What a file may require that this reader knows: the production extension's paths; materials and triangle sets change no shape. */
const tooNested = () => new Error("This 3MF is refused: its parts are nested too deep or repeated too often.");
const KNOWN_EXTENSIONS = /\/(production|material|trianglesets)\/20\d\d\//;

function readModel(s: string): Model3mf {
  const out: Model3mf = { unit: 1, objects: new Map(), build: [] };
  let o: Obj3mf | undefined, g: Growing | undefined, id = "", building = false, seen = false, named = 0;
  const pathOf = (a: Attrs) => { const k = Object.keys(a).find((x) => x === "path" || x.endsWith(":path")); return k ? { path: a[k]! } : {}; };
  /** An object, a component in one, or a placed item. */
  const thing = (name: string, attrs: () => Attrs) => {
    const a = attrs(), use = () => ({ id: a["objectid"] ?? "", ...pathOf(a), at: matrix(a["transform"]) });
    if (name === "object") {
      id = a["id"] ?? "";
      o = { name: (a["name"] ?? "").slice(0, 200), type: a["type"] ?? "model", parts: [] };
      if (out.objects.has(id)) throw new Error(`This 3MF has two objects ${id}.`);
      out.objects.set(id, o);
    } else if (name === "component") { if (o) o.parts.push(use()); }
    else if (building) out.build.push(use());
  };
  tags(s, (name, attrs, open) => {
    if (open) {
      if (name === "vertex" && g) {
        const a = attrs();
        g.point(num(a["x"]), num(a["y"]), num(a["z"]), () => `Object ${id}: point ${g!.np / 3}`);
      } else if (name === "triangle" && g) {
        const a = attrs(), n = g.np / 3;
        const v = [a["v1"], a["v2"], a["v3"]].map((x) => (x !== undefined && /^\d+$/.test(x) ? Number(x) : NaN));
        if (!v.every((x) => x < n)) throw new Error(`Object ${id}: a triangle names a point that isn't there.`);
        g.tri(v[0]!, v[1]!, v[2]!);
      } else if (name === "object" || name === "component" || name === "item") {
        if (++named > MESH_LIMITS.parts) throw tooNested();
        thing(name, attrs);
      } else if (name === "model") {
        const a = attrs();
        seen = true;
        if (a["unit"] !== undefined) {
          const u = Object.hasOwn(UNIT_3MF, a["unit"]) ? UNIT_3MF[a["unit"]] : undefined;
          if (!u) throw new Error(`This 3MF is in "${a["unit"].slice(0, 20)}", a unit 3MF doesn't have.`);
          out.unit = u;
        }
        for (const p of (a["requiredextensions"] ?? "").split(/\s+/).filter(Boolean)) {
          const uri = a[`xmlns:${p}`] ?? p;
          if (!KNOWN_EXTENSIONS.test(uri)) throw new Error(`This 3MF needs a part of the format Niulang doesn't read (${uri.slice(0, 100)}).`);
        }
      } else if (name === "mesh" && o) g = new Growing(1);
      else if (name === "build") building = true;
    } else if (name === "mesh" && g && o) { o.mesh = g.done(o.name); g = undefined; }
    else if (name === "object") o = undefined;
    else if (name === "build") building = false;
  });
  if (!seen) throw new Error("This 3MF's model part isn't a 3MF model.");
  return out;
}

function read3mf(b: Uint8Array, inflate: Inflate): RawMesh[] {
  const zip = new Package(b, inflate);
  let root = "/3D/3dmodel.model";
  const rels = zip.text("/_rels/.rels");
  if (rels) tags(rels, (name, attrs, open) => { if (!open || name !== "Relationship") return; const a = attrs(); if (/\/3dmodel$/.test(a["Type"] ?? "") && a["Target"]) root = a["Target"]; });
  const models = new Map<string, Model3mf>();
  const modelAt = (path: string) => {
    let m = models.get(path);
    if (!m) {
      const t = zip.text(path);
      if (t === undefined) throw new Error(`This 3MF has no model part ${path.slice(0, 80)}.`);
      models.set(path, (m = readModel(t)));
    }
    return m;
  };
  const main = modelAt(root);
  const out: RawMesh[] = [];
  let triangles = 0, points = 0, visits = 0;
  const place = (path: string, id: string, at: M34, depth: number, name: string) => {
    // A thousand components that each hold a thousand components: counted, not followed.
    if (++visits > MESH_LIMITS.parts || depth > 32) throw tooNested();
    const o = modelAt(path).objects.get(id);
    if (!o) throw new Error(`This 3MF places object ${id.slice(0, 20)}, which isn't in it.`);
    if (o.type === "support" || o.type === "other") return;
    if (o.mesh) {
      triangles += o.mesh.index.length / 3;
      if (triangles > MESH_LIMITS.triangles) throw tooMany(triangles);
      points += o.mesh.position.length / 3;
      if (points > MESH_LIMITS.points) throw tooManyPoints();
      const u = main.unit, p = o.mesh.position, index = o.mesh.index.slice();
      const g = new Growing(u);
      for (let i = 0; i < p.length; i += 3) {
        const x = p[i]!, y = p[i + 1]!, z = p[i + 2]!;
        g.point(x * at[0]! + y * at[3]! + z * at[6]! + at[9]!, x * at[1]! + y * at[4]! + z * at[7]! + at[10]!, x * at[2]! + y * at[5]! + z * at[8]! + at[11]!, () => `Object ${id}: point ${i / 3 + 1}`);
      }
      // A mirroring place turns every triangle inside out: turned back.
      const det = at[0]! * (at[4]! * at[8]! - at[5]! * at[7]!) - at[1]! * (at[3]! * at[8]! - at[5]! * at[6]!) + at[2]! * (at[3]! * at[7]! - at[4]! * at[6]!);
      if (det < 0) for (let i = 0; i < index.length; i += 3) { const t = index[i + 1]!; index[i + 1] = index[i + 2]!; index[i + 2] = t; }
      out.push({ ...g.done(o.name || name), index });
    }
    for (const c of o.parts) place(c.path ?? path, c.id, compose(c.at, at), depth + 1, o.name || name);
  };
  for (const i of main.build) place(i.path ?? root, i.id, i.at, 0, "");
  return out;
}

/**
 * Read a triangle file into millimetres. `unit`: what an STL's or OBJ's numbers are in (required for them, refused in
 * words otherwise by the caller); a 3MF says its own.
 */
export function readMeshFile(bytes: Uint8Array, format: MeshFormat, opts: { unit?: MeshUnit; inflate?: Inflate } = {}): RawMesh[] {
  if (bytes.length > MESH_LIMITS.fileBytes) throw new Error(`The file is ${count(Math.round(bytes.length / 1024 / 1024))} MB; the most Niulang takes is ${MESH_LIMITS.fileBytes / 1024 / 1024} MB.`);
  if (!bytes.length) throw new Error("The file is empty.");
  let out: RawMesh[];
  if (format === "3mf") {
    if (!opts.inflate) throw new Error("reading a 3MF needs an inflate");
    out = read3mf(bytes, opts.inflate);
  } else {
    const scale = MESH_UNIT_MM[opts.unit ?? "mm"];
    out = [format === "stl" ? readStl(bytes, scale) : readObj(bytes, scale)];
  }
  if (!out.some((m) => m.index.length)) throw new Error("The file has no triangles in it.");
  return out.filter((m) => m.index.length);
}

/** The box of what was read (corners that triangles use), mm. */
export function rawBox(meshes: readonly RawMesh[]): { min: [number, number, number]; max: [number, number, number] } {
  const min: [number, number, number] = [Infinity, Infinity, Infinity], max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (const m of meshes) for (const i of m.index) for (let k = 0; k < 3; k++) {
    const v = m.position[3 * i + k]!;
    if (v < min[k]!) min[k] = v;
    if (v > max[k]!) max[k] = v;
  }
  return { min, max };
}
