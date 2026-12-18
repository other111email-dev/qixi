/**
 * GDSII stream read and write for the layout database (D0249). Portable (D0019): bytes in, bytes out.
 *
 * Written from the GDSII Stream Format description (Calma, release 6.0, the public record list: record
 * header = 2-byte length, 1-byte record type, 1-byte data type; 8-byte reals in excess-64 base-16),
 * not from any program's source. KLayout (GPL) is only run as an oracle in tests (D0237 §3).
 *
 * Mapping:
 * - The database is in nm with y down; GDS is y up. Database units: 1 nm, user unit 1 µm
 *   (UNITS 1e-3, 1e-9). y is negated both ways; angles and mirroring carry over unchanged (a
 *   counter-clockwise turn as drawn is counter-clockwise in both).
 * - Layers by the technology's `gds` numbers; shapes on layers without one are left out, with a warning.
 * - polygon → BOUNDARY; path → PATH (pathtype 0 flat, 1 round, 2 extended); arcs and circles are
 *   approximated (GDS has no arcs) to the technology's `arcTolerance`; text → TEXT (size as MAG, in µm);
 *   instance → SREF, or AREF for arrays; instance names as property 1 (our convention; GDS has no
 *   instance names). Nets, pads, vias and zones are PCB data GDS can't carry: left out, with a warning.
 */
import { flattenArc, flattenCircle } from "./geometry.ts";
import { type Cell, type Geom, type Instance, LAYOUT_SCHEMA_VERSION, type Layout, type NmPoint, type LayoutShape as Shape, type Technology, type TechLayer } from "./model.ts";

// Record types (GDSII stream format).
const R = {
  HEADER: 0x00, BGNLIB: 0x01, LIBNAME: 0x02, UNITS: 0x03, ENDLIB: 0x04, BGNSTR: 0x05, STRNAME: 0x06, ENDSTR: 0x07,
  BOUNDARY: 0x08, PATH: 0x09, SREF: 0x0a, AREF: 0x0b, TEXT: 0x0c, LAYER: 0x0d, DATATYPE: 0x0e, WIDTH: 0x0f, XY: 0x10,
  ENDEL: 0x11, SNAME: 0x12, COLROW: 0x13, NODE: 0x15, TEXTTYPE: 0x16, PRESENTATION: 0x17, STRING: 0x19, STRANS: 0x1a,
  MAG: 0x1b, ANGLE: 0x1c, PATHTYPE: 0x21, ELFLAGS: 0x26, NODETYPE: 0x2a, PROPATTR: 0x2b, PROPVALUE: 0x2c, BOX: 0x2d,
  BOXTYPE: 0x2e, PLEX: 0x2f, BGNEXTN: 0x30, ENDEXTN: 0x31,
} as const;
// Data types.
const D = { NONE: 0, BITS: 1, INT2: 2, INT4: 3, REAL8: 5, ASCII: 6 } as const;

/** Instance names travel as this property attribute (ours; GDS has none). */
export const GDS_NAME_PROPERTY = 1;

/** An 8-byte GDS real: sign, 7-bit excess-64 exponent of 16, 56-bit mantissa. */
export function encodeReal8(v: number): Uint8Array {
  const out = new Uint8Array(8);
  if (v === 0 || !Number.isFinite(v)) return out;
  const sign = v < 0 ? 0x80 : 0;
  let a = Math.abs(v);
  let e = 64;
  while (a >= 1) { a /= 16; e++; }
  while (a < 1 / 16) { a *= 16; e--; }
  let m = BigInt(Math.round(a * 2 ** 53)) << 3n;
  if (m >= 1n << 56n) { m >>= 4n; e++; }
  out[0] = sign | (e & 0x7f);
  for (let i = 7; i >= 1; i--) { out[i] = Number(m & 0xffn); m >>= 8n; }
  return out;
}

export function decodeReal8(b: Uint8Array, at = 0): number {
  const sign = b[at]! & 0x80 ? -1 : 1;
  const e = (b[at]! & 0x7f) - 64;
  let m = 0n;
  for (let i = 1; i < 8; i++) m = (m << 8n) | BigInt(b[at + i]!);
  return sign * (Number(m) / 2 ** 56) * 16 ** e;
}

class Writer {
  private chunks: Uint8Array[] = [];
  private size = 0;
  rec(type: number, dt: number, data: Uint8Array = new Uint8Array(0)) {
    const len = 4 + data.length;
    if (len > 0xffff) throw new Error(`GDS record too long (${len} bytes): split the shape`);
    const h = new Uint8Array(4);
    h[0] = len >> 8; h[1] = len & 0xff; h[2] = type; h[3] = dt;
    this.chunks.push(h, data);
    this.size += len;
  }
  int2(type: number, ...v: number[]) {
    const d = new Uint8Array(v.length * 2); const dv = new DataView(d.buffer);
    v.forEach((x, i) => dv.setInt16(i * 2, x));
    this.rec(type, D.INT2, d);
  }
  int4(type: number, ...v: number[]) {
    this.int4s(type, v);
  }
  /** As int4, from an array (no spread: polygons can have more points than a call takes arguments). */
  int4s(type: number, v: number[]) {
    const d = new Uint8Array(v.length * 4); const dv = new DataView(d.buffer);
    v.forEach((x, i) => {
      if (!Number.isInteger(x) || x < -(2 ** 31) || x >= 2 ** 31) throw new Error(`Coordinate ${x} nm doesn't fit a GDS 32-bit integer`);
      dv.setInt32(i * 4, x);
    });
    this.rec(type, D.INT4, d);
  }
  real8(type: number, ...v: number[]) {
    const d = new Uint8Array(v.length * 8);
    v.forEach((x, i) => d.set(encodeReal8(x), i * 8));
    this.rec(type, D.REAL8, d);
  }
  ascii(type: number, s: string) {
    const n = s.length + (s.length % 2);
    const d = new Uint8Array(n);
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      d[i] = c < 128 ? c : 0x3f; // "?": GDS strings are ASCII
    }
    this.rec(type, D.ASCII, d);
  }
  bits(type: number, v: number) {
    this.rec(type, D.BITS, new Uint8Array([v >> 8, v & 0xff]));
  }
  bytes(): Uint8Array {
    const out = new Uint8Array(this.size);
    let o = 0;
    for (const c of this.chunks) { out.set(c, o); o += c.length; }
    return out;
  }
}

const gdsXY = (pts: NmPoint[]) => pts.flatMap((p) => [p.x, -p.y]);

export interface GdsWriteOptions {
  libName?: string;
  /** Modification time written in BGNLIB; fixed by default so the same layout gives the same bytes. */
  date?: [number, number, number, number, number, number];
}

/** The layout's cells (all of them, children first) as a GDSII stream. */
export function writeGds(db: Layout, opts: GdsWriteOptions = {}): { bytes: Uint8Array; warnings: string[] } {
  const warnings: string[] = [];
  const warn = (m: string) => { if (!warnings.includes(m)) warnings.push(m); };
  const layers = new Map(db.technology.layers.map((l) => [l.id, l]));
  const tol = Math.max(1, db.technology.arcTolerance);
  const w = new Writer();
  const date = opts.date ?? [2000, 1, 1, 0, 0, 0];
  w.int2(R.HEADER, 600);
  w.int2(R.BGNLIB, ...date, ...date);
  w.ascii(R.LIBNAME, opts.libName ?? db.top);
  w.real8(R.UNITS, 1e-3, 1e-9);

  const element = (head: number, layer: { layer: number; datatype: number }, typeRec: number) => {
    w.rec(head, D.NONE);
    w.int2(R.LAYER, layer.layer);
    w.int2(typeRec, layer.datatype);
  };
  const path = (gl: { layer: number; datatype: number }, pts: NmPoint[], width: number, pathtype: number) => {
    element(R.PATH, gl, R.DATATYPE);
    w.int2(R.PATHTYPE, pathtype);
    w.int4(R.WIDTH, width);
    w.int4s(R.XY, gdsXY(pts));
    w.rec(R.ENDEL, D.NONE);
  };
  const boundary = (gl: { layer: number; datatype: number }, pts: NmPoint[]) => {
    if (pts.length < 3) return;
    if (pts.length > 8190) warn("A polygon has more than 8190 points (the GDS limit): KLayout reads it, other tools may not");
    element(R.BOUNDARY, gl, R.DATATYPE);
    w.int4s(R.XY, gdsXY([...pts, pts[0]!]));
    w.rec(R.ENDEL, D.NONE);
  };
  const geom = (cell: Cell, s: Shape, g: Geom) => {
    const tl = layers.get(s.layer);
    if (!tl?.gds) { warn(`Layer "${s.layer}" has no GDS number in technology ${db.technology.id}: its shapes are left out`); return; }
    const gl = tl.gds;
    switch (g.type) {
      case "polygon":
        if (g.holes?.length) warn(`Cell "${cell.name}": polygons with holes are written without their holes (cut lines not done yet)`);
        if (g.filled) boundary(gl, g.points);
        if (g.width > 0) path(gl, [...g.points, g.points[0]!], g.width, 1);
        break;
      case "path":
        path(gl, g.points, g.width, g.ends === "flat" ? 0 : g.ends === "round" ? 1 : 2);
        break;
      case "arc":
        path(gl, flattenArc(g.start, g.mid, g.end, tol), g.width, 1);
        break;
      case "circle": {
        const ring = flattenCircle(g.center, g.radius, tol);
        if (g.filled) boundary(gl, ring);
        if (g.width > 0) path(gl, [...ring, ring[0]!], g.width, 0);
        break;
      }
      case "text":
        element(R.TEXT, gl, R.TEXTTYPE);
        w.bits(R.PRESENTATION, 0);
        if (g.mirrored || g.rotation || g.size) {
          w.bits(R.STRANS, g.mirrored ? 0x8000 : 0);
          if (g.size) w.real8(R.MAG, g.size / 1000);
          if (g.rotation) w.real8(R.ANGLE, g.rotation);
        }
        w.int4(R.XY, g.at.x, -g.at.y);
        w.ascii(R.STRING, g.text);
        w.rec(R.ENDEL, D.NONE);
        break;
    }
  };
  const instance = (i: Instance) => {
    const arr = i.array && (i.array.cols > 1 || i.array.rows > 1) ? i.array : undefined;
    w.rec(arr ? R.AREF : R.SREF, D.NONE);
    w.ascii(R.SNAME, i.cell);
    if (i.mirror || i.rotation || i.mag !== 1) {
      w.bits(R.STRANS, i.mirror ? 0x8000 : 0);
      if (i.mag !== 1) w.real8(R.MAG, i.mag);
      if (i.rotation) w.real8(R.ANGLE, i.rotation);
    }
    if (arr) {
      w.int2(R.COLROW, arr.cols, arr.rows);
      const c = { x: i.at.x + arr.cols * arr.col.x, y: i.at.y + arr.cols * arr.col.y };
      const r = { x: i.at.x + arr.rows * arr.row.x, y: i.at.y + arr.rows * arr.row.y };
      w.int4s(R.XY, gdsXY([i.at, c, r]));
    } else w.int4(R.XY, i.at.x, -i.at.y);
    w.int2(R.PROPATTR, GDS_NAME_PROPERTY);
    w.ascii(R.PROPVALUE, i.name);
    w.rec(R.ENDEL, D.NONE);
  };

  // Children before parents (KLayout doesn't need it; some older readers do).
  const order: Cell[] = [];
  const seen = new Set<string>();
  const visit = (name: string, depth = 0) => {
    if (seen.has(name)) return;
    if (depth > 64) throw new Error(`Cell hierarchy deeper than 64 at "${name}"`);
    const c = db.cells.find((x) => x.name === name);
    if (!c) throw new Error(`Instance of missing cell "${name}"`);
    seen.add(name);
    for (const i of c.instances) visit(i.cell, depth + 1);
    order.push(c);
  };
  visit(db.top);
  for (const c of db.cells) visit(c.name);

  for (const c of order) {
    w.int2(R.BGNSTR, ...date, ...date);
    w.ascii(R.STRNAME, c.name);
    for (const s of c.shapes) geom(c, s, s.geom);
    for (const i of c.instances) instance(i);
    if (c.pads?.length) warn(`Cell "${c.name}": pads are PCB data and aren't written to GDS`);
    if (c.vias?.length || c.zones?.length) warn(`Cell "${c.name}": vias and zones are PCB data and aren't written to GDS`);
    if (c.shapes.some((s) => s.net)) warn("Nets on shapes aren't written to GDS (it has no nets)");
    w.rec(R.ENDSTR, D.NONE);
  }
  w.rec(R.ENDLIB, D.NONE);
  return { bytes: w.bytes(), warnings };
}

interface Rec { type: number; dt: number; data: Uint8Array; dv: DataView }

function* records(bytes: Uint8Array): Generator<Rec> {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let o = 0;
  while (o + 4 <= bytes.length) {
    const len = dv.getUint16(o);
    if (len === 0) break; // padding after ENDLIB
    if (len < 4 || o + len > bytes.length) throw new Error(`GDS: bad record length ${len} at byte ${o}`);
    const data = bytes.subarray(o + 4, o + len);
    yield { type: bytes[o + 2]!, dt: bytes[o + 3]!, data, dv: new DataView(data.buffer, data.byteOffset, data.byteLength) };
    o += len;
  }
}

const asciiOf = (r: Rec) => {
  let s = "";
  for (const c of r.data) { if (c === 0) break; s += String.fromCharCode(c); }
  return s;
};
const int2s = (r: Rec) => Array.from({ length: r.data.length / 2 }, (_, i) => r.dv.getInt16(i * 2));
const int4s = (r: Rec) => Array.from({ length: r.data.length / 4 }, (_, i) => r.dv.getInt32(i * 4));
const real8s = (r: Rec) => Array.from({ length: r.data.length / 8 }, (_, i) => decodeReal8(r.data, i * 8));

export interface GdsReadOptions {
  /** The technology whose `gds` numbers name the layers; unknown layer/datatype pairs become new layers "L<layer>/<datatype>". */
  technology?: Technology;
  fileName?: string;
}

/** A GDSII stream → a layout database (one cell per structure; the top is the one nothing places). */
export function readGds(bytes: Uint8Array, opts: GdsReadOptions = {}): Layout {
  const warnings: string[] = [];
  const warn = (m: string) => { if (!warnings.includes(m)) warnings.push(m); };
  const baseTech: Technology = opts.technology ?? { id: "gds", name: "Layers of the GDS file", kind: "ic", layers: [], rules: [], arcTolerance: 1, grid: 1, source: "Read from GDS" };
  const techLayers: TechLayer[] = [...baseTech.layers];
  const byNumber = new Map(techLayers.filter((l) => l.gds).map((l) => [`${l.gds!.layer}/${l.gds!.datatype}`, l.id]));
  const layerId = (layer: number, datatype: number) => {
    const key = `${layer}/${datatype}`;
    let id = byNumber.get(key);
    if (!id) {
      id = `L${key}`;
      byNumber.set(key, id);
      techLayers.push({ id, name: id, role: "other", order: techLayers.length, gds: { layer, datatype } });
      if (opts.technology) warn(`GDS layer ${key} isn't in technology ${opts.technology.id}: read as "${id}"`);
    }
    return id;
  };

  let scale = 1; // database units → nm
  const cells: Cell[] = [];
  let cell: Cell | undefined;
  let el: { kind: number; layer?: number; dtype?: number; width?: number; pathtype?: number; xy?: number[]; sname?: string; strans?: number; mag?: number; angle?: number; colrow?: number[]; text?: string; props: Map<number, string>; lastAttr?: number } | undefined;
  let libSeen = false;

  const pt = (x: number, y: number): NmPoint => ({ x: Math.round(x * scale), y: Math.round(-y * scale) + 0 });
  const pts = (xy: number[]) => Array.from({ length: xy.length / 2 }, (_, i) => pt(xy[2 * i]!, xy[2 * i + 1]!));

  const finish = () => {
    if (!el || !cell) return;
    const e = el;
    el = undefined;
    const xy = e.xy ?? [];
    switch (e.kind) {
      case R.BOUNDARY:
      case R.BOX: {
        let p = pts(xy);
        if (p.length > 1 && p[0]!.x === p.at(-1)!.x && p[0]!.y === p.at(-1)!.y) p = p.slice(0, -1);
        cell.shapes.push({ layer: layerId(e.layer ?? 0, e.dtype ?? 0), purpose: "drawing", geom: { type: "polygon", points: p, width: 0, filled: true } });
        break;
      }
      case R.PATH: {
        const pathtype = e.pathtype ?? 0;
        if (pathtype === 4) warn("Paths with custom end extensions (pathtype 4) read as extended by half the width");
        const ends = pathtype === 0 ? "flat" : pathtype === 1 ? "round" : "extended";
        const width = Math.round(Math.abs(e.width ?? 0) * scale);
        if ((e.width ?? 0) < 0) warn("Paths with absolute (non-scaling) width read as ordinary widths");
        cell.shapes.push({ layer: layerId(e.layer ?? 0, e.dtype ?? 0), purpose: "drawing", geom: { type: "path", points: pts(xy), width, ends } });
        break;
      }
      case R.TEXT: {
        const p = pts(xy)[0] ?? { x: 0, y: 0 };
        cell.shapes.push({
          layer: layerId(e.layer ?? 0, e.dtype ?? 0),
          purpose: "label",
          geom: { type: "text", at: p, text: e.text ?? "", size: e.mag ? Math.round(e.mag * 1000) : 0, rotation: e.angle ?? 0, mirrored: !!((e.strans ?? 0) & 0x8000) },
        });
        break;
      }
      case R.SREF:
      case R.AREF: {
        const p = pts(xy);
        const name = e.props.get(GDS_NAME_PROPERTY) ?? `I${cell.instances.length + 1}`;
        const inst: Instance = { name, cell: e.sname ?? "", at: p[0] ?? { x: 0, y: 0 }, rotation: e.angle ?? 0, mirror: !!((e.strans ?? 0) & 0x8000), mag: e.mag ?? 1 };
        if ((e.strans ?? 0) & 0x0006) warn("Absolute magnification or angle (STRANS bits 13/14) read as relative");
        if (e.kind === R.AREF && e.colrow && p.length === 3) {
          const [cols, rows] = e.colrow as [number, number];
          inst.array = {
            cols, rows,
            col: { x: Math.round((p[1]!.x - p[0]!.x) / cols), y: Math.round((p[1]!.y - p[0]!.y) / cols) },
            row: { x: Math.round((p[2]!.x - p[0]!.x) / rows), y: Math.round((p[2]!.y - p[0]!.y) / rows) },
          };
        }
        cell.instances.push(inst);
        break;
      }
      case R.NODE:
        warn("NODE elements skipped");
        break;
    }
  };

  for (const r of records(bytes)) {
    switch (r.type) {
      case R.HEADER: break;
      case R.BGNLIB: libSeen = true; break;
      case R.UNITS: {
        const [, meters] = real8s(r) as [number, number];
        scale = meters / 1e-9;
        if (Math.abs(scale - Math.round(scale)) > 1e-6) warn(`Database unit ${meters} m isn't a whole number of nm: coordinates rounded to 1 nm`);
        break;
      }
      case R.BGNSTR: cell = { name: "", shapes: [], instances: [] }; break;
      case R.STRNAME: if (cell) cell.name = asciiOf(r); break;
      case R.ENDSTR: if (cell) cells.push(cell); cell = undefined; break;
      case R.BOUNDARY: case R.PATH: case R.SREF: case R.AREF: case R.TEXT: case R.BOX: case R.NODE:
        el = { kind: r.type, props: new Map() }; break;
      case R.LAYER: if (el) el.layer = int2s(r)[0]; break;
      case R.DATATYPE: case R.TEXTTYPE: case R.BOXTYPE: case R.NODETYPE: if (el) el.dtype = int2s(r)[0]; break;
      case R.WIDTH: if (el) el.width = int4s(r)[0]; break;
      case R.PATHTYPE: if (el) el.pathtype = int2s(r)[0]; break;
      case R.XY: if (el) el.xy = int4s(r); break;
      case R.SNAME: if (el) el.sname = asciiOf(r); break;
      case R.STRANS: if (el) el.strans = (r.data[0]! << 8) | r.data[1]!; break;
      case R.MAG: if (el) el.mag = real8s(r)[0]; break;
      case R.ANGLE: if (el) el.angle = real8s(r)[0]; break;
      case R.COLROW: if (el) el.colrow = int2s(r); break;
      case R.STRING: if (el) el.text = asciiOf(r); break;
      case R.PROPATTR: if (el) el.lastAttr = int2s(r)[0]; break;
      case R.PROPVALUE: if (el && el.lastAttr !== undefined) el.props.set(el.lastAttr, asciiOf(r)); break;
      case R.ENDEL: finish(); break;
      case R.ENDLIB: break;
      case R.BGNEXTN: case R.ENDEXTN: warn("Path end extensions (BGNEXTN/ENDEXTN) ignored"); break;
      default: break; // LIBNAME, PRESENTATION, ELFLAGS, PLEX, …: nothing the database keeps
    }
  }
  if (!libSeen) throw new Error(`${opts.fileName ?? "GDS"}: not a GDSII stream (no BGNLIB)`);
  const placed = new Set(cells.flatMap((c) => c.instances.map((i) => i.cell)));
  const tops = cells.filter((c) => !placed.has(c.name));
  if (tops.length > 1) warn(`${tops.length} top cells (${tops.map((c) => c.name).join(", ")}): the first is the layout's top`);
  for (const c of cells) for (const i of c.instances) if (!cells.some((x) => x.name === i.cell)) warn(`Cell "${c.name}" places "${i.cell}", which the file doesn't define`);
  return {
    layoutSchemaVersion: LAYOUT_SCHEMA_VERSION,
    technology: { ...baseTech, layers: techLayers },
    top: tops[0]?.name ?? cells[0]?.name ?? "",
    cells,
    source: { format: "gds", files: opts.fileName ? [opts.fileName] : [] },
    warnings,
  };
}
