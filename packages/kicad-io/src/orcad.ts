/**
 * WORK IN PROGRESS, not wired in or exported (see apps/zhinu/docs/research/orcad-dsn-import.md):
 * reads the pages of modern OrCAD Capture designs (Library version 3.x) to the
 * end: wires, placed parts and the net table. Legacy designs (version < 3,
 * Capture 10 and older) need every structure's body reader, since nothing
 * bounds their records; not yet.
 *
 * Follows KiCad master's OrCAD reader (commit fbf29339, eeschema/sch_io/orcad;
 * KiCad 9.0.8 has none), reimplemented: ORCAD_STREAM (orcad_stream.cpp),
 * ORCAD_STRUCT_READER::ReadPrefixes / readLegacyPrefix / ReadStructure and
 * OrcadLongPrefixCount, OrcadReadWire, OrcadReadPlacedInstance, OrcadReadT0x34Raw
 * / T0x35Raw (orcad_structures.cpp), OrcadParsePage (orcad_page.cpp),
 * OrcadParsePageSettings (orcad_library.cpp), and ORCAD_V2_FORMAT.md.
 *
 * Framing: a modern structure starts with N long prefixes (type u8, body length
 * u32, zero u32; N fixed per type), a short prefix (type u8, i16 pair count,
 * u32/u32 string-index pairs), then FF E4 5C 39, a u32 length and that many
 * bytes. The outermost body length bounds the whole structure, so unknown
 * bodies are skipped. A legacy structure has only the short prefix, with
 * u16/u16 pairs, and no preamble.
 */
import { applyTransform, type Project, type Rotation, SCHEMA_VERSION, type SheetDoc, type SheetRef, type SymbolInstance, symbolTransform } from "@zhinu/core";
import { readCompoundFile } from "./cfb.ts";
import { parseSymbolLibrary } from "./schematic.ts";

class Stream {
  pos = 0;
  readonly b: Uint8Array;
  private v: DataView;
  constructor(b: Uint8Array) {
    this.b = b;
    this.v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  }
  need(n: number) {
    if (this.pos + n > this.b.length) throw new Error(`OrCAD: past the end of the stream (offset ${this.pos})`);
  }
  u8() { this.need(1); return this.b[this.pos++]!; }
  u16() { this.need(2); const x = this.v.getUint16(this.pos, true); this.pos += 2; return x; }
  i16() { this.need(2); const x = this.v.getInt16(this.pos, true); this.pos += 2; return x; }
  u32() { this.need(4); const x = this.v.getUint32(this.pos, true); this.pos += 4; return x; }
  i32() { this.need(4); const x = this.v.getInt32(this.pos, true); this.pos += 4; return x; }
  skip(n: number) { this.need(n); this.pos += n; }
  /** ReadLzt: u16 length, the bytes (Windows-1252), a NUL. */
  lzt() {
    const len = this.u16();
    this.need(len + 1);
    let s = "";
    for (let i = 0; i < len; i++) s += String.fromCharCode(this.b[this.pos + i]!);
    if (this.b[this.pos + len] !== 0) throw new Error(`OrCAD: string not NUL-terminated at ${this.pos}`);
    this.pos += len + 1;
    return s;
  }
  atPreamble() {
    return this.pos + 4 <= this.b.length && this.b[this.pos] === 0xff && this.b[this.pos + 1] === 0xe4 && this.b[this.pos + 2] === 0x5c && this.b[this.pos + 3] === 0x39;
  }
}

/** OrcadLongPrefixCount: how many long prefixes each structure type carries (modern files). */
const LONG_PREFIXES: Record<number, number> = {};
for (const t of [9, 66, 67, 68, 69, 82, 91]) LONG_PREFIXES[t] = 1;
for (const t of [10, 16, 17, 20, 21, 26, 27, 29, 32, 37, 38, 39, 48, 49, 55, 56, 57, 58, 59, 60, 61, 62, 88, 89]) LONG_PREFIXES[t] = 2;
for (const t of [2, 6, 12, 23, 31, 65, 77]) LONG_PREFIXES[t] = 3;
for (const t of [13, 33, 34, 35, 64, 75, 76]) LONG_PREFIXES[t] = 4;
LONG_PREFIXES[24] = 5;

interface Prefixes {
  type: number;
  props: [number, number][];
  /** Where the structure ends (modern files); undefined for legacy ones. */
  end?: number;
  /** One checkpoint per long prefix: start + 9·(i+1) + its body length. */
  stops: number[];
}

class Reader {
  readonly s: Stream;
  readonly legacy: boolean;
  constructor(s: Stream, legacy: boolean) {
    this.s = s;
    this.legacy = legacy;
  }
  /** ReadPrefixes / readLegacyPrefix. */
  prefixes(expect = -1): Prefixes {
    const s = this.s;
    const start = s.pos;
    if (this.legacy) {
      const type = s.u8();
      if (expect >= 0 && type !== expect) throw new Error(`OrCAD: expected structure ${expect}, got ${type} at ${start}`);
      const n = s.i16();
      if (n > 1000) throw new Error(`OrCAD: absurd property count ${n} at ${start}`);
      const props: [number, number][] = [];
      for (let i = 0; i < n; i++) props.push([s.u16(), s.u16()]);
      return { type, props, stops: [] };
    }
    const type = s.b[s.pos];
    if (type === undefined) throw new Error("OrCAD: missing structure type");
    if (expect >= 0 && type !== expect) throw new Error(`OrCAD: expected structure ${expect}, got ${type} at ${start}`);
    const count = LONG_PREFIXES[type];
    if (!count) throw new Error(`OrCAD: unregistered structure type ${type} at ${start}`);
    const lens: number[] = [];
    for (let i = 0; i < count; i++) {
      if (s.u8() !== type) throw new Error(`OrCAD: prefix type mismatch at ${s.pos - 1}`);
      lens.push(s.u32());
      if (s.u32() !== 0) throw new Error(`OrCAD: long prefix pad not zero at ${s.pos - 4}`);
    }
    if (s.u8() !== type) throw new Error(`OrCAD: short prefix type mismatch at ${s.pos - 1}`);
    const n = s.i16();
    const props: [number, number][] = [];
    for (let i = 0; i < n; i++) props.push([s.u32(), s.u32()]);
    if (!s.atPreamble()) throw new Error(`OrCAD: no structure preamble at ${s.pos}`);
    s.skip(4);
    s.skip(s.u32());
    // The outermost body length counts the bytes after its own 9-byte prefix.
    const end = start + 9 + lens[0]!;
    if (end < s.pos || end > s.b.length) throw new Error(`OrCAD: structure end ${end} outside the stream`);
    return { type, props, end, stops: lens.map((l, i) => start + 9 * (i + 1) + l) };
  }
  strIdx() {
    return this.legacy ? this.s.u16() : this.s.u32();
  }
  /** ReadStructure: read a structure with `body` and continue at its end (modern files skip unknown bodies). */
  structure<T>(body: (p: Prefixes) => T | undefined): T | undefined {
    const p = this.prefixes();
    let out: T | undefined;
    try {
      out = body(p);
    } catch (e) {
      if (p.end === undefined) throw e;
      out = undefined;
    }
    if (p.end !== undefined) this.s.pos = p.end;
    else if (out === undefined) throw new Error(`OrCAD: can't skip legacy structure type ${p.type}`);
    return out;
  }
  list<T>(body: (p: Prefixes) => T | undefined, after = 0): T[] {
    const n = this.s.u16();
    const out: T[] = [];
    for (let i = 0; i < n; i++) {
      const v = this.structure(body);
      if (v !== undefined) out.push(v);
      this.s.skip(after);
    }
    return out;
  }
}

export interface OrcadWire {
  netId: number;
  a: { x: number; y: number };
  b: { x: number; y: number };
  bus: boolean;
}
export interface OrcadPart {
  /** Package (part) name, e.g. "RESISTOR". */
  pkg: string;
  reference: string;
  at: { x: number; y: number };
  rotation: number;
  mirror: boolean;
  /** Which unit of the package (OrcadReadPlacedInstance: unitIndex after the pins). */
  unit: number;
  /** Placed pins: index into the package's pins (negative = no-connect), sheet position. */
  pins: { index: number; at: { x: number; y: number } }[];
}
export interface OrcadPage {
  name: string;
  size: string;
  wires: OrcadWire[];
  parts: OrcadPart[];
  /** Net names by id (the page's net table). */
  nets: Map<number, string>;
  counts: { titleBlocks: number; ports: number; globals: number; offPage: number; busEntries: number; graphics: number };
}

/** OrcadReadWire. */
function wire(r: Reader, p: Prefixes): OrcadWire | undefined {
  if (p.type !== 20 && p.type !== 21) return undefined;
  const s = r.s;
  s.u32(); // db id
  const netId = s.u32();
  s.u32(); // colour
  const [x1, y1, x2, y2] = [s.i32(), s.i32(), s.i32(), s.i32()];
  return { netId, a: { x: x1, y: y1 }, b: { x: x2, y: y2 }, bus: p.type === 21 };
}

/** OrcadReadPlacedInstance, up to the reference (the rest is skipped by the structure's end). */
function placed(r: Reader, p: Prefixes): OrcadPart | undefined {
  if (p.type !== 13) return undefined;
  const s = r.s;
  r.strIdx();
  r.strIdx(); // source library
  if (r.legacy) s.skip(4);
  const pkg = s.lzt();
  s.u32(); // db id
  s.skip(8); // bounding box
  const at = { x: s.i16(), y: s.i16() };
  s.u8(); // colour
  const orientation = s.u8();
  s.skip(2); // part index, part byte
  // Display properties: each its own structure.
  r.list(() => true);
  s.skip(1);
  const reference = s.lzt();
  r.strIdx(); // value
  s.skip(r.legacy ? 6 : 10);
  // Pins (OrcadReadPinInst; types 16 scalar, 17 bus): index, x, y, two words, display properties.
  const pins = r.list((q) => {
    if (q.type !== 16 && q.type !== 17) return undefined;
    const index = s.i16();
    return { index, at: { x: s.i16(), y: s.i16() } };
  });
  s.lzt(); // source package
  const unit = s.u16();
  return { pkg, reference, at, rotation: (orientation & 3) * 90, mirror: (orientation & 4) !== 0, pins, unit };
}

/** OrcadReadT0x34Raw (T0x35 adds a member list): net groups, not prefix-framed. */
function netGroup(s: Stream, members: boolean) {
  s.skip(9);
  s.u32();
  s.lzt();
  s.skip(16);
  if (members) s.skip(s.u16() * 4);
}

/** One page stream (OrcadParsePage). Modern files only for now. */
export function readOrcadPage(bytes: Uint8Array, legacy = false): OrcadPage {
  if (legacy) throw new Error("OrCAD: legacy (Capture 10 and older) pages aren't read yet");
  const s = new Stream(bytes);
  const r = new Reader(s, legacy);
  const head = r.prefixes(10);
  const page: OrcadPage = { name: s.lzt(), size: s.lzt(), wires: [], parts: [], nets: new Map(), counts: { titleBlocks: 0, ports: 0, globals: 0, offPage: 0, busEntries: 0, graphics: 0 } };
  s.skip(156); // OrcadParsePageSettings
  page.counts.titleBlocks = r.list(() => true).length;
  for (let n = s.u16(), i = 0; i < n; i++) netGroup(s, false);
  for (let n = s.u16(), i = 0; i < n; i++) netGroup(s, true);
  for (let n = s.u16(), i = 0; i < n; i++) {
    const name = s.lzt();
    page.nets.set(s.u32(), name);
  }
  page.wires = r.list((p) => wire(r, p));
  page.parts = r.list((p) => placed(r, p));
  page.counts.ports = r.list(() => true).length;
  page.counts.globals = r.list(() => true, 5).length;
  page.counts.offPage = r.list(() => true, 5).length;
  r.list(() => true); // ERC objects
  page.counts.busEntries = r.list(() => true).length;
  page.counts.graphics = r.list(() => true).length;
  if (head.end !== undefined && s.pos > head.end) throw new Error("OrCAD: page body runs past its end");
  return page;
}

export interface OrcadPackage {
  name: string;
  refDes: string;
  footprint: string;
  /** Per unit (device): its pin numbers by pin index ("" = empty slot). */
  devices: { unitRef: string; pins: string[] }[];
}

export interface OrcadPrim {
  kind: "rect" | "line" | "arc" | "ellipse" | "polygon" | "polyline" | "text";
  x1: number; y1: number; x2: number; y2: number;
  pts: { x: number; y: number }[];
  start?: { x: number; y: number };
  end?: { x: number; y: number };
  text?: string;
}
export interface OrcadSymbol {
  name: string;
  prims: OrcadPrim[];
  /** Pins by position: name, the body end (start) and the connection point (hot point). */
  pins: ({ name: string; start: { x: number; y: number }; hot: { x: number; y: number }; type: number } | undefined)[];
}

/** OrcadReadPrimitive / readPrimitiveBody / readPrimitiveFields (modern): type twice, u32 size, pad, fields. */
function primitive(s: Stream): OrcadPrim | undefined {
  const t = s.u8();
  if (t === 48) {
    // A symbol vector (nested, framed): skipped as a whole for now.
    s.pos--;
    const r = new Reader(s, false);
    const p = r.prefixes(48);
    s.pos = p.end!;
    return undefined;
  }
  if (s.u8() !== t) throw new Error(`OrCAD: bad primitive prefix at ${s.pos - 2}`);
  const start = s.pos;
  const size = s.u32();
  const available = s.b.length - start;
  const recordSize = t !== 90 && available - size >= 8 ? size + 8 : size;
  s.skip(4); // pad
  const i32 = () => s.i32();
  let prim: OrcadPrim | undefined;
  const box = () => ({ x1: i32(), y1: i32(), x2: i32(), y2: i32(), pts: [] as { x: number; y: number }[] });
  switch (t) {
    case 40: case 43: prim = { kind: t === 40 ? "rect" : "ellipse", ...box() }; break;
    case 41: prim = { kind: "line", ...box() }; break;
    case 42: { const b = box(); prim = { kind: "arc", ...b, start: { x: i32(), y: i32() }, end: { x: i32(), y: i32() } }; break; }
    case 44: case 45: case 87: {
      s.skip(t === 44 ? 16 : 8);
      const pts: { x: number; y: number }[] = [];
      for (let k = 0, n = s.u16(); k < n; k++) { const y = s.i16(); pts.push({ x: s.i16(), y }); }
      prim = { kind: t === 44 ? "polygon" : "polyline", x1: 0, y1: 0, x2: 0, y2: 0, pts };
      break;
    }
    case 46: { const b = box(); s.skip(12); prim = { kind: "text", ...b, text: s.lzt().replace(/[\x00-\x1f]/g, "") }; break; }
  }
  // Every record's own length says where it ends (both length conventions; readPrimitiveBody).
  s.pos = t === 46 || !prim ? start + recordSize : s.pos;
  if (s.atPreamble()) { s.skip(4); s.skip(s.u32()); }
  return prim;
}

/** Library parts (Cache section 1, type 24; OrcadReadSymbolDef, OrcadReadSymbolPin), by name. */
export function readOrcadSymbols(file: Uint8Array): Map<string, OrcadSymbol> {
  const out = new Map<string, OrcadSymbol>();
  const bytes = readCompoundFile(file).read(["Cache"]);
  if (!bytes || orcadVersion(file).major < 3) return out;
  const s = new Stream(bytes);
  const r = new Reader(s, false);
  s.u16();
  for (let section = 0; section < 4; section++)
    for (let g = 0, groups = s.u16(); g < groups; g++) {
      s.lzt();
      for (let v = 0, variants = s.u16(); v < variants; v++) {
        s.lzt();
        s.skip(8);
        const type = s.u8();
        s.u8();
        const p = r.prefixes(type);
        if (type === 24) {
          try {
            const sym: OrcadSymbol = { name: s.lzt(), prims: [], pins: [] };
            s.lzt(); // source library
            s.u32(); // colour
            for (let k = 0, n = s.u16(); k < n; k++) {
              const prim = primitive(s);
              if (prim) sym.prims.push(prim);
              if (k + 1 < n && s.b.slice(s.pos, s.pos + 8).every((x) => x === 0) && s.pos + 8 <= s.b.length) s.skip(8);
            }
            // The bounding box sits just before the next checkpoint.
            const next = [...p.stops].sort((a, b) => a - b).find((x) => x > s.pos);
            if (next !== undefined) s.pos = next;
            for (let k = 0, n = s.u16(); k < n; k++) {
              if (s.b[s.pos] === 0) {
                s.skip(1);
                sym.pins.push(undefined);
                continue;
              }
              const pp = r.prefixes();
              const name = s.lzt();
              const start = { x: s.i32(), y: s.i32() }, hot = { x: s.i32(), y: s.i32() };
              s.skip(4);
              const type = s.u32();
              sym.pins.push({ name, start, hot, type });
              s.pos = pp.end!;
            }
            if (!out.has(sym.name)) out.set(sym.name, sym);
          } catch {
            /* a symbol we can't read: that part stays a box */
          }
        }
        s.pos = p.end!;
      }
    }
  return out;
}

/**
 * The packages in a modern design's Cache stream (OrcadParseCache, OrcadReadPackage,
 * OrcadReadDevice): a zero u16, then four counted sections (loose symbols, library
 * parts, part cells, packages) of named groups of variants; every entry is framed,
 * so all but packages are skipped. The first variant of a name wins.
 */
export function readOrcadPackages(file: Uint8Array): Map<string, OrcadPackage> {
  const out = new Map<string, OrcadPackage>();
  if (orcadVersion(file).major < 3) throw new Error("OrCAD: legacy (Capture 10 and older) caches aren't read yet");
  const bytes = readCompoundFile(file).read(["Cache"]);
  if (!bytes) return out;
  const s = new Stream(bytes);
  const r = new Reader(s, false);
  if (s.u16() !== 0) throw new Error("OrCAD Cache: invalid marker");
  for (let section = 0; section < 4; section++)
    for (let g = 0, groups = s.u16(); g < groups; g++) {
      s.lzt(); // group name
      for (let v = 0, variants = s.u16(); v < variants; v++) {
        s.lzt(); // source library
        s.skip(8); // dates
        const type = s.u8();
        if (s.u8() !== 0) throw new Error(`OrCAD Cache: entry pad not zero at ${s.pos - 1}`);
        const p = r.prefixes(type);
        if (type === 31) {
          const pkg: OrcadPackage = { name: s.lzt(), refDes: "", footprint: "", devices: [] };
          s.lzt(); // source library
          pkg.refDes = s.lzt();
          s.lzt();
          pkg.footprint = s.lzt();
          for (let d = 0, n = s.u16(); d < n; d++) {
            const dp = r.prefixes(32);
            const dev = { unitRef: s.lzt(), pins: [] as string[] };
            s.lzt(); // reference designator prefix
            for (let k = 0, pins = s.u16(); k < pins; k++) {
              if (s.b[s.pos] === 0xff && s.b[s.pos + 1] === 0xff) {
                s.skip(2);
                dev.pins.push("");
                continue;
              }
              dev.pins.push(s.lzt());
              s.u8(); // pin configuration
            }
            pkg.devices.push(dev);
            s.pos = dp.end!;
          }
          if (!out.has(pkg.name)) out.set(pkg.name, pkg);
        }
        s.pos = p.end!;
      }
    }
  return out;
}

/**
 * A placed pin's number: its package (the placed name without the ".Normal" / ".Convert"
 * view), the part's unit, and position |pin index| − 1 (the sign marks a no-connect;
 * orcad_converter_symbols.cpp). Undefined when the cache doesn't say.
 */
export function orcadPinNumber(pkgs: Map<string, OrcadPackage>, part: OrcadPart, pinIndex: number): string | undefined {
  const pkg = pkgs.get(part.pkg.replace(/\.(Normal|Convert)$/, ""));
  const dev = pkg?.devices[part.unit] ?? pkg?.devices[0];
  return dev?.pins[Math.abs(pinIndex) - 1] || undefined;
}

/** The Library stream's version (ORCAD_V2_FORMAT.md): "OrCAD Windows Design" in 32 bytes, u16 major, u16 minor. */
export function orcadVersion(file: Uint8Array): { kind: string; major: number; minor: number } {
  const lib = readCompoundFile(file).read(["Library"]);
  if (!lib || lib.length < 36) throw new Error("Not an OrCAD design: no Library stream");
  let kind = "";
  for (let i = 0; i < 32 && lib[i]; i++) kind += String.fromCharCode(lib[i]!);
  const v = new DataView(lib.buffer, lib.byteOffset, lib.byteLength);
  return { kind: kind.trim(), major: v.getUint16(32, true), minor: v.getUint16(34, true) };
}

/** Every page of a .DSN: [schematic folder, page]. */
export function readOrcadPages(file: Uint8Array): { schematic: string; page: OrcadPage }[] {
  const legacy = orcadVersion(file).major < 3;
  const cf = readCompoundFile(file);
  return cf.entries
    .filter((e) => e.kind === "stream" && e.path[0] === "Views" && e.path[2] === "Pages" && e.path.length === 4)
    .map((e) => ({ schematic: e.path[1]!, page: readOrcadPage(cf.read(e.path)!, legacy) }));
}

// ---------- A Zhinü project (modern designs; parts as boxes until symbol drawings are read) ----------

/** A stable uuid from a string (FNV-1a, formatted as a v4-shaped uuid). */
function uuidOf(seed: string): string {
  let h = "";
  for (let k = 0; k < 4; k++) {
    let x = 0x811c9dc5 ^ k;
    for (let i = 0; i < seed.length; i++) x = Math.imul(x ^ seed.charCodeAt(i), 0x01000193) >>> 0;
    h += x.toString(16).padStart(8, "0");
  }
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/**
 * Import a modern OrCAD Capture design (EXPERIMENTAL): each page becomes a sheet
 * under a top sheet; parts are drawn from their library symbols (or boxes with
 * their pins where a drawing can't be read; pin numbers from the Cache's
 * packages), wires as drawn, and named nets as global
 * labels (OrCAD net names are design-wide through globals and off-page
 * connectors). Units: 1/100 inch, y down (as Capture stores them).
 */
export function importOrcad(file: Uint8Array, name = "OrCAD design"): { project: Project; warnings: string[] } {
  const warnings: string[] = ["OrCAD import is experimental (Capture 16 and later); check the result."];
  const pkgs = readOrcadPackages(file);
  const syms = readOrcadSymbols(file);
  const pages = readOrcadPages(file);
  let boxed = 0;
  const u = (v: number) => Math.round(v * 0.254 * 1e4) / 1e4;
  const safe = (s: string) => s.replace(/[^\w.-]+/g, "_");
  const docs: Record<string, SheetDoc> = {};
  const boxes: SheetRef[] = [];
  pages.forEach(({ schematic, page }, n) => {
    const file = `${safe(name)}_${safe(page.name)}.kicad_sch`;
    const uuid = uuidOf(`orcad:${name}:${schematic}:${page.name}`);
    const doc: SheetDoc = {
      file, uuid, libSymbols: {}, symbols: [], wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 431.8, y: 279.4 },
      kicad: { head: [`(version 20250114)`, `(generator "zhinu")`, `(generator_version "9.0")`, `(uuid "${uuid}")`, `(paper "B")`], libSymbols: {}, items: {}, passthrough: [] },
    };
    for (const part of page.parts) {
      if (!part.pins.length) continue;
      const drawn = drawnSymbol(part, n, syms, pkgs, u);
      if (drawn) {
        doc.libSymbols[drawn.entry.symbol.libId] = drawn.entry.symbol;
        doc.kicad!.libSymbols[drawn.entry.symbol.libId] = drawn.entry.kicad;
        const pkg = pkgs.get(part.pkg.replace(/\.(Normal|Convert)$/, ""));
        doc.symbols.push({
          uuid: uuidOf(`orcad:${name}:${page.name}:${part.reference}:${part.unit}`), libId: drawn.entry.symbol.libId, at: drawn.at, rotation: drawn.rotation, mirror: drawn.mirror, unit: 1, bodyStyle: 1,
          fields: { Reference: part.reference, Value: part.pkg.replace(/\.(Normal|Convert)$/, ""), Footprint: pkg?.footprint ?? "", Datasheet: "" },
          fieldStyles: { Reference: { at: { x: drawn.at.x, y: Math.round((drawn.at.y - 2.54) * 1e4) / 1e4 }, style: { size: 1.27, angle: 0, h: "left", v: "bottom", hidden: false, bold: false, italic: false } } },
          inBom: true, onBoard: true, dnp: false, fieldsAutoplaced: false, annotations: [],
        });
        continue;
      }
      boxed++;
      const at = { x: u(part.at.x), y: u(part.at.y) };
      // Library coordinates are y up: a pin at sheet (x, y) sits at (x − at.x, at.y − y).
      const pins = part.pins.map((p, k) => ({ num: orcadPinNumber(pkgs, part, p.index) ?? String(Math.abs(p.index) || k + 1), x: u(p.at.x) - at.x, y: at.y - u(p.at.y) }));
      const xs = pins.map((p) => p.x), ys = pins.map((p) => p.y);
      const [x0, x1, y0, y1] = [Math.min(...xs, 0), Math.max(...xs, 0), Math.min(...ys, 0), Math.max(...ys, 0)];
      const id = `${part.reference}_${n}`.replace(/[^\w.+-]/g, "_");
      const f = (v: number) => String(Math.round(v * 1e4) / 1e4);
      const text = `(kicad_symbol_lib (version 20241209) (generator "zhinu")
(symbol "${id}" (pin_names (offset 0.508)) (exclude_from_sim no) (in_bom yes) (on_board yes)
(property "Reference" "${part.reference.replace(/[^A-Za-z_#].*$/, "") || "U"}" (at 0 0 0) (effects (font (size 1.27 1.27)))) (property "Value" "${part.pkg.replace(/\.(Normal|Convert)$/, "").replace(/"/g, "'")}" (at 0 0 0) (effects (font (size 1.27 1.27)))) (property "Footprint" "" (at 0 0 0) (effects (font (size 1.27 1.27)) (hide yes))) (property "Datasheet" "" (at 0 0 0) (effects (font (size 1.27 1.27)) (hide yes)))
(symbol "${id}_1_1" (rectangle (start ${f(x0)} ${f(y0)}) (end ${f(x1)} ${f(y1)}) (stroke (width 0.254) (type default)) (fill (type background)))
${pins.map((p) => `(pin passive line (at ${f(p.x)} ${f(p.y)} 0) (length 0) (name "~" (effects (font (size 1.27 1.27)))) (number "${p.num.replace(/"/g, "'")}" (effects (font (size 1.27 1.27)))))`).join("\n")})
))`;
      const entry = [...parseSymbolLibrary(text, "OrCAD").values()][0]!;
      doc.libSymbols[entry.symbol.libId] = entry.symbol;
      doc.kicad!.libSymbols[entry.symbol.libId] = entry.kicad;
      const pkg = pkgs.get(part.pkg.replace(/\.(Normal|Convert)$/, ""));
      const sym: SymbolInstance = {
        uuid: uuidOf(`orcad:${name}:${page.name}:${part.reference}:${part.unit}`), libId: entry.symbol.libId, at, rotation: 0, mirror: null, unit: 1, bodyStyle: 1,
        fields: { Reference: part.reference, Value: part.pkg.replace(/\.(Normal|Convert)$/, ""), Footprint: pkg?.footprint ?? "", Datasheet: "" },
        fieldStyles: { Reference: { at: { x: at.x, y: Math.round((at.y - 1.27) * 1e4) / 1e4 }, style: { size: 1.27, angle: 0, h: "left", v: "bottom", hidden: false, bold: false, italic: false } } },
        inBom: true, onBoard: true, dnp: false, fieldsAutoplaced: false, annotations: [],
      };
      doc.symbols.push(sym);
    }
    // Pieces of one net joined only through power symbols or off-page connectors: one label per
    // connected piece of wire (wires joined at their ends), named after the net.
    const parent = page.wires.map((_, k) => k);
    const find = (k: number): number => (parent[k] === k ? k : (parent[k] = find(parent[k]!)));
    const byEnd = new Map<string, number>();
    page.wires.forEach((w, k) => {
      for (const e of [w.a, w.b]) {
        const key = `${e.x},${e.y}`;
        const other = byEnd.get(key);
        if (other === undefined) byEnd.set(key, k);
        else parent[find(k)] = find(other);
      }
    });
    const labelled = new Set<number>();
    page.wires.forEach((w, k) => {
      const a = { x: u(w.a.x), y: u(w.a.y) }, b = { x: u(w.b.x), y: u(w.b.y) };
      (w.bus ? doc.buses : doc.wires).push({ uuid: uuidOf(`orcad:${name}:${page.name}:wire:${k}`), a, b });
      const net = page.nets.get(w.netId);
      if (!w.bus && net && !labelled.has(find(k))) {
        labelled.add(find(k));
        doc.labels.push({ uuid: uuidOf(`orcad:${name}:${page.name}:net:${w.netId}:${k}`), kind: "global", text: net, at: a, angle: 0, size: 1.27, shape: "passive" });
      }
    });
    docs[file] = doc;
    boxes.push({ uuid: uuidOf(`orcad-box:${name}:${page.name}`), name: page.name, file, at: { x: 25.4 + (n % 4) * 63.5, y: 25.4 + Math.floor(n / 4) * 38.1 }, size: { x: 50.8, y: 25.4 }, pins: [] });
  });
  if (boxed) warnings.push(`${boxed} part(s) drawn as boxes: their symbol drawings couldn't be read.`);
  const rootFile = `${safe(name)}.kicad_sch`;
  const rootUuid = uuidOf(`orcad-root:${name}`);
  docs[rootFile] = {
    file: rootFile, uuid: rootUuid, libSymbols: {}, symbols: [], wires: [], junctions: [], noConnects: [], labels: [], sheets: boxes, buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 },
    kicad: { head: [`(version 20250114)`, `(generator "zhinu")`, `(generator_version "9.0")`, `(uuid "${rootUuid}")`, `(paper "A4")`], libSymbols: {}, items: {}, passthrough: [] },
  };
  const project: Project = { schemaVersion: SCHEMA_VERSION, name, rootFile, sheets: docs, warnings, provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {} };
  for (const b of boxes) for (const s of docs[b.file]!.symbols) s.annotations = [{ path: `/${rootUuid}/${b.uuid}`, reference: s.fields["Reference"]!, unit: 1 }];
  return { project, warnings };
}

/** ORCAD_ORIENT_TABLE (orcad_orient.h): orientation bits (quarter turns | mirror·4) → KiCad angle and mirror. */
const ORIENT: [Rotation, "x" | "y" | null][] = [[0, null], [90, null], [180, null], [270, null], [0, "y"], [90, "x"], [0, "x"], [270, "x"]];

/**
 * A placed part drawn from its library symbol: graphics and pins in library
 * coordinates (y up), oriented by ORCAD_ORIENT_TABLE. OrCAD turns parts about
 * their box, KiCad about the anchor, so the anchor is found from the placed
 * pins (anchor = placed pin − oriented library pin) and every pin must agree;
 * otherwise undefined (the part is drawn as a box).
 */
function drawnSymbol(part: OrcadPart, page: number, syms: Map<string, OrcadSymbol>, pkgs: Map<string, OrcadPackage>, u: (v: number) => number) {
  const sym = syms.get(part.pkg);
  if (!sym) return undefined;
  const L = (p: { x: number; y: number }) => ({ x: u(p.x), y: -u(p.y) });
  const f = (v: number) => String(Math.round(v * 1e4) / 1e4);
  const [rotation, mirror] = ORIENT[(part.rotation / 90) | (part.mirror ? 4 : 0)]!;
  const t = symbolTransform(rotation, mirror);
  const pkg = pkgs.get(part.pkg.replace(/\.(Normal|Convert)$/, ""));
  const dev = pkg?.devices[part.unit] ?? pkg?.devices[0];
  let at: { x: number; y: number } | undefined;
  for (const placed of part.pins) {
    const sp = sym.pins[Math.abs(placed.index) - 1];
    if (!sp) return undefined;
    const o = applyTransform({ x: 0, y: 0 }, t, L(sp.hot));
    const want = { x: Math.round((u(placed.at.x) - o.x) * 1e4) / 1e4, y: Math.round((u(placed.at.y) - o.y) * 1e4) / 1e4 };
    if (!at) at = want;
    else if (Math.abs(at.x - want.x) > 1e-3 || Math.abs(at.y - want.y) > 1e-3) return undefined;
  }
  if (!at) return undefined;
  const stroke = "(stroke (width 0) (type default))", none = "(fill (type none))";
  const items: string[] = [];
  for (const p of sym.prims) {
    const a = L({ x: p.x1, y: p.y1 }), b = L({ x: p.x2, y: p.y2 });
    if (p.kind === "rect") items.push(`(rectangle (start ${f(a.x)} ${f(a.y)}) (end ${f(b.x)} ${f(b.y)}) ${stroke} ${none})`);
    else if (p.kind === "line") items.push(`(polyline (pts (xy ${f(a.x)} ${f(a.y)}) (xy ${f(b.x)} ${f(b.y)})) ${stroke} ${none})`);
    else if ((p.kind === "polygon" || p.kind === "polyline") && p.pts.length >= 2) {
      const pts = p.pts.map(L);
      if (p.kind === "polygon") pts.push(pts[0]!);
      items.push(`(polyline (pts ${pts.map((q) => `(xy ${f(q.x)} ${f(q.y)})`).join(" ")}) ${stroke} ${p.kind === "polygon" ? "(fill (type outline))" : none})`);
    } else if (p.kind === "ellipse" || p.kind === "arc") {
      const c = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, rx = Math.abs(b.x - a.x) / 2, ry = Math.abs(b.y - a.y) / 2;
      if (p.kind === "ellipse" && Math.abs(rx - ry) < 1e-6) items.push(`(circle (center ${f(c.x)} ${f(c.y)}) (radius ${f(rx)}) ${stroke} ${none})`);
      else {
        // FITTED: arcs run counter-clockwise (as drawn, y up) from start to end, on the box's ellipse.
        const ang = (q: { x: number; y: number }) => Math.atan2((q.y - c.y) / (ry || 1), (q.x - c.x) / (rx || 1));
        let a0 = 0, a1 = 2 * Math.PI;
        if (p.kind === "arc" && p.start && p.end) {
          a0 = ang(L(p.start));
          a1 = ang(L(p.end));
          if (a1 <= a0) a1 += 2 * Math.PI;
        }
        const pt = (q: number) => ({ x: c.x + rx * Math.cos(q), y: c.y + ry * Math.sin(q) });
        const steps = Math.max(2, Math.ceil(((a1 - a0) / (2 * Math.PI)) * 32));
        items.push(`(polyline (pts ${Array.from({ length: steps + 1 }, (_, k) => pt(a0 + ((a1 - a0) * k) / steps)).map((q) => `(xy ${f(q.x)} ${f(q.y)})`).join(" ")}) ${stroke} ${none})`);
      }
    } else if (p.kind === "text" && p.text) items.push(`(text "${p.text.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}" (at ${f(a.x)} ${f(b.y)} 0) (effects (font (size 1.27 1.27)) (justify left bottom)))`);
  }
  sym.pins.forEach((sp, k) => {
    if (!sp) return;
    const h = L(sp.hot), s0 = L(sp.start);
    const dx = s0.x - h.x, dy = s0.y - h.y;
    const angle = Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? 0 : 180) : dy >= 0 ? 90 : 270;
    const num = dev?.pins[k] || String(k + 1);
    const esc = (v: string) => v.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
    items.push(`(pin passive line (at ${f(h.x)} ${f(h.y)} ${angle}) (length ${f(Math.hypot(dx, dy))}) (name "${esc(sp.name || "~")}" (effects (font (size 1.27 1.27)))) (number "${esc(num)}" (effects (font (size 1.27 1.27)))))`);
  });
  const id = `${part.reference}_${page}`.replace(/[^\w.+-]/g, "_");
  const value = part.pkg.replace(/\.(Normal|Convert)$/, "").replace(/"/g, "'");
  const text = `(kicad_symbol_lib (version 20241209) (generator "zhinu")
(symbol "${id}" (pin_names (offset 0.508)) (exclude_from_sim no) (in_bom yes) (on_board yes)
(property "Reference" "${part.reference.replace(/[^A-Za-z_#].*$/, "") || "U"}" (at 0 0 0) (effects (font (size 1.27 1.27)))) (property "Value" "${value}" (at 0 0 0) (effects (font (size 1.27 1.27)))) (property "Footprint" "" (at 0 0 0) (effects (font (size 1.27 1.27)) (hide yes))) (property "Datasheet" "" (at 0 0 0) (effects (font (size 1.27 1.27)) (hide yes)))
(symbol "${id}_1_1" ${items.join("\n")})
))`;
  const entry = [...parseSymbolLibrary(text, "OrCAD").values()][0]!;
  return { entry, at, rotation, mirror };
}
