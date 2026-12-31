/**
 * What a part or assembly can be sent out as (Niulang D0166, D0167): mass properties in words, STL and 3MF for
 * printing, DXF of a flat face for laser cutting. Portable (Zhinü D0019): bytes and text in, bytes and text out; the
 * engine gives the meshes, outlines and per-volume mass properties.
 *
 * No dependency: each format is small enough to write here (Zhinü D0010 prefers no new dependency over one):
 *  - STL, binary: 80-byte header, triangle count, per triangle a normal, three vertices (float32 LE) and a 2-byte
 *    attribute (the format as 3D Systems published it; read back by FreeCAD's Mesh module in the tests).
 *  - 3MF core spec 1.3 (3MF Consortium): an OPC zip with [Content_Types].xml, _rels/.rels and 3D/3dmodel.model,
 *    unit millimeter, one <object> per part and one <item> per placed copy with its 3×4 transform (row vectors:
 *    the spec's "m00 m01 m02 m10 m11 m12 m20 m21 m22 m30 m31 m32"). Zip entries stored, not deflated (the spec
 *    allows both), with CRC-32 (PKWARE APPNOTE 6.3.x §4.3).
 *  - DXF (AutoCAD R12 ASCII, the subset every laser cutter reads): HEADER with $ACADVER AC1009 and $INSUNITS 4
 *    (mm), ENTITIES of LINE, ARC and CIRCLE on layer 0.
 */
import type { FaceOutline, MassResult, Mesh, OutlineEdge } from "./engine.ts";
import type { Transform, Vec3 } from "./format.ts";

// ── UTF-8 (no TextEncoder in portable code, Zhinü D0019) ──

/** UTF-8 bytes of a string (via its code points). */
export function utf8(s: string): Uint8Array {
  const out: number[] = [];
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  return Uint8Array.from(out);
}

/** A string from UTF-8 bytes. */
export function fromUtf8(b: Uint8Array): string {
  let s = "";
  for (let i = 0; i < b.length;) {
    const x = b[i]!;
    const n = x < 0x80 ? 1 : x < 0xe0 ? 2 : x < 0xf0 ? 3 : 4;
    let c = n === 1 ? x : x & (0xff >> (n + 1));
    for (let k = 1; k < n; k++) c = (c << 6) | (b[i + k]! & 63);
    s += String.fromCodePoint(c);
    i += n;
  }
  return s;
}

// ── transforms ──

/** Rotate then translate (format.ts Transform: quaternion [x, y, z, w], then the translation). */
export function transformPoint(t: Transform | undefined, p: Vec3): Vec3 {
  if (!t) return p;
  const [x, y, z, w] = t.rotate;
  const n = Math.hypot(x, y, z, w) || 1;
  const [qx, qy, qz, qw] = [x / n, y / n, z / n, w / n];
  const m = rotationMatrix(qx, qy, qz, qw);
  return [0, 1, 2].map((i) => m[i]![0]! * p[0] + m[i]![1]! * p[1] + m[i]![2]! * p[2] + t.translate[i]!) as Vec3;
}

function rotationMatrix(qx: number, qy: number, qz: number, qw: number): number[][] {
  return [
    [1 - 2 * (qy * qy + qz * qz), 2 * (qx * qy - qz * qw), 2 * (qx * qz + qy * qw)],
    [2 * (qx * qy + qz * qw), 1 - 2 * (qx * qx + qz * qz), 2 * (qy * qz - qx * qw)],
    [2 * (qx * qz - qy * qw), 2 * (qy * qz + qx * qw), 1 - 2 * (qx * qx + qy * qy)],
  ];
}

export function transformMatrix(t: Transform | undefined): number[][] {
  if (!t) return [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  const [x, y, z, w] = t.rotate;
  const n = Math.hypot(x, y, z, w) || 1;
  return rotationMatrix(x / n, y / n, z / n, w / n);
}

// ── mass ──

export interface MassPart { name: string; props: MassResult; density?: number; transform?: Transform }

/** Mass properties as stored and shown (Niulang D0166). */
export interface MassProps {
  volume: number;
  area: number;
  /** g/cm³ when every part has one. */
  density?: number;
  /** g, when every part has a density. */
  mass?: number;
  centre: Vec3;
  /** About the centre of mass, along the model axes: g·mm² with a density, else mm⁵ (per unit density). */
  inertia: [Vec3, Vec3, Vec3];
  /** Principal moments, smallest first (same unit as `inertia`). */
  principal: Vec3;
  parts?: { name: string; volume: number; mass?: number; centre: Vec3 }[];
}

/**
 * Several solids as one (Niulang D0166): each part's per-volume properties times its density (g/cm³ = 1e-3 g/mm³),
 * turned by its transform (I' = R I Rᵀ), moved to the common centre of mass by the parallel axis theorem (the
 * products keep OCCT's sign, −∫xy: I_ij += m(|d|²δ_ij − d_i d_j)).
 */
export function combineMass(parts: readonly MassPart[]): MassProps {
  const withD = parts.every((p) => p.density !== undefined);
  const w = (p: MassPart) => (withD ? p.density! * 1e-3 : 1);
  let m = 0, area = 0, volume = 0;
  const c: Vec3 = [0, 0, 0];
  const placed = parts.map((p) => {
    const R = transformMatrix(p.transform);
    const centre = transformPoint(p.transform, p.props.centre);
    const k = w(p);
    const I = p.props.inertia.map((row) => row.map((x) => x * k));
    // R I Rᵀ
    const RI = R.map((r) => [0, 1, 2].map((j) => r[0]! * I[0]![j]! + r[1]! * I[1]![j]! + r[2]! * I[2]![j]!));
    const Ir = RI.map((r) => [0, 1, 2].map((j) => r[0]! * R[j]![0]! + r[1]! * R[j]![1]! + r[2]! * R[j]![2]!));
    const mass = p.props.volume * k;
    m += mass; area += p.props.area; volume += p.props.volume;
    for (let i = 0; i < 3; i++) c[i]! += centre[i]! * mass;
    return { p, centre, mass, I: Ir };
  });
  const centre = (m ? c.map((x) => x / m) : [0, 0, 0]) as Vec3;
  // Parallel axis: diagonal + m(|d|² − d_i²), products − m d_i d_j (OCCT's sign for products).
  const I = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (const x of placed) {
    const d = [0, 1, 2].map((i) => x.centre[i]! - centre[i]!);
    const dd = d[0]! ** 2 + d[1]! ** 2 + d[2]! ** 2;
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) I[i]![j]! += x.I[i]![j]! + x.mass * (i === j ? dd - d[i]! * d[i]! : -d[i]! * d[j]!);
  }
  const inertia = I as [Vec3, Vec3, Vec3];
  return {
    volume, area, ...(withD ? { mass: m, density: volume ? m / volume / 1e-3 : 0 } : {}), centre, inertia, principal: eigenSym(inertia),
    ...(parts.length > 1 ? { parts: placed.map((x) => ({ name: x.p.name, volume: x.p.props.volume, ...(withD ? { mass: x.mass } : {}), centre: x.centre })) } : {}),
  };
}

/** Eigenvalues of a symmetric 3×3 (the closed form for real symmetric matrices, Smith 1961), smallest first. */
export function eigenSym(a: readonly (readonly number[])[]): Vec3 {
  const p1 = a[0]![1]! ** 2 + a[0]![2]! ** 2 + a[1]![2]! ** 2;
  const tr = a[0]![0]! + a[1]![1]! + a[2]![2]!;
  if (p1 < 1e-18 * (tr * tr + 1)) return [a[0]![0]!, a[1]![1]!, a[2]![2]!].sort((x, y) => x - y) as Vec3;
  const q = tr / 3;
  const p2 = (a[0]![0]! - q) ** 2 + (a[1]![1]! - q) ** 2 + (a[2]![2]! - q) ** 2 + 2 * p1;
  const p = Math.sqrt(p2 / 6);
  const B = a.map((r, i) => r.map((x, j) => (x - (i === j ? q : 0)) / p));
  const det = B[0]![0]! * (B[1]![1]! * B[2]![2]! - B[1]![2]! * B[2]![1]!) - B[0]![1]! * (B[1]![0]! * B[2]![2]! - B[1]![2]! * B[2]![0]!) + B[0]![2]! * (B[1]![0]! * B[2]![1]! - B[1]![1]! * B[2]![0]!);
  const r = Math.max(-1, Math.min(1, det / 2));
  const phi = Math.acos(r) / 3;
  const e1 = q + 2 * p * Math.cos(phi);
  const e3 = q + 2 * p * Math.cos(phi + (2 * Math.PI) / 3);
  return [e3, 3 * q - e1 - e3, e1].sort((x, y) => x - y) as Vec3;
}

const fmt = (n: number, digits = 4) => (Math.abs(n) >= 1e5 || (Math.abs(n) < 1e-3 && n !== 0) ? n.toExponential(digits - 1) : `${+n.toPrecision(digits + 2)}`);

/** Mass properties in words (for agents and the part card). */
export function massText(name: string, m: Pick<MassProps, "volume" | "centre"> & Partial<MassProps>, material?: string): string {
  const unit = m.mass !== undefined ? "g·mm²" : "mm⁵ (per unit density)";
  const I = m.inertia;
  const lines = [
    `${name}: volume ${fmt(m.volume)} mm³ (${fmt(m.volume / 1000)} cm³)${m.area !== undefined ? `, surface ${fmt(m.area)} mm²` : ""}`,
    m.mass !== undefined ? `mass ${fmt(m.mass)} g${material ? ` (${material}, ${fmt(m.density!, 3)} g/cm³)` : ` (${fmt(m.density!, 3)} g/cm³)`}` : "mass: no material set (give one: niulang_params material, e.g. PLA, aluminium, steel)",
    `centre of mass (${m.centre.map((x) => fmt(x)).join(", ")}) mm`,
    I && m.principal && `inertia about the centre of mass, ${unit}: Ixx ${fmt(I[0][0])}, Iyy ${fmt(I[1][1])}, Izz ${fmt(I[2][2])}, Ixy ${fmt(I[0][1])}, Ixz ${fmt(I[0][2])}, Iyz ${fmt(I[1][2])}; principal ${m.principal.map((x) => fmt(x)).join(", ")}`,
  ].filter((x) => typeof x === "string");
  if (m.parts?.length) lines.push(`parts: ${m.parts.map((p) => `${p.name} ${fmt(p.volume)} mm³${p.mass !== undefined ? ` ${fmt(p.mass)} g` : ""}`).join("; ")}`);
  return lines.join("\n");
}

// ── meshes ──

export interface PlacedMesh { name: string; mesh: Mesh; transform?: Transform }

/** Triangles of placed meshes in model mm. */
export function* triangles(parts: readonly PlacedMesh[]): Generator<[Vec3, Vec3, Vec3]> {
  for (const { mesh, transform } of parts) {
    const P = mesh.position;
    const at = (i: number): Vec3 => transformPoint(transform, [P[3 * i]!, P[3 * i + 1]!, P[3 * i + 2]!]);
    for (let k = 0; k + 2 < mesh.index.length; k += 3) yield [at(mesh.index[k]!), at(mesh.index[k + 1]!), at(mesh.index[k + 2]!)];
  }
}

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** Binary STL of placed meshes. */
export function writeStl(parts: readonly PlacedMesh[], header = "Niulang STL"): Uint8Array {
  const tris = [...triangles(parts)];
  const buf = new ArrayBuffer(84 + 50 * tris.length);
  const dv = new DataView(buf);
  const h = utf8(header.slice(0, 79)).subarray(0, 80);
  new Uint8Array(buf, 0, 80).set(h);
  dv.setUint32(80, tris.length, true);
  let o = 84;
  for (const t of tris) {
    const n = cross(sub(t[1], t[0]), sub(t[2], t[0]));
    const l = Math.hypot(...n) || 1;
    for (const x of [n[0] / l, n[1] / l, n[2] / l, ...t[0], ...t[1], ...t[2]]) { dv.setFloat32(o, x, true); o += 4; }
    dv.setUint16(o, 0, true); o += 2;
  }
  return new Uint8Array(buf);
}

/** Read a binary STL (for tests and checks): its triangles. */
export function readStl(bytes: Uint8Array): [Vec3, Vec3, Vec3][] {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const n = dv.getUint32(80, true);
  if (84 + 50 * n !== bytes.byteLength) throw new Error(`not a binary STL: ${n} triangles need ${84 + 50 * n} bytes, the file has ${bytes.byteLength}`);
  const out: [Vec3, Vec3, Vec3][] = [];
  for (let i = 0, o = 84 + 12; i < n; i++, o += 50) {
    const v = (k: number): Vec3 => [dv.getFloat32(o + 12 * k, true), dv.getFloat32(o + 12 * k + 4, true), dv.getFloat32(o + 12 * k + 8, true)];
    out.push([v(0), v(1), v(2)]);
  }
  return out;
}

/** The volume a closed triangle mesh encloses (divergence theorem: sum of signed tetrahedra from the origin). */
export function meshVolume(tris: Iterable<[Vec3, Vec3, Vec3]>): number {
  let v = 0;
  for (const [a, b, c] of tris) v += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
  return v;
}

// ── zip (stored) ──

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
export function crc32(b: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** A zip of stored (uncompressed) entries (APPNOTE §4.3: local headers, then the central directory, then its end). */
export function zipStore(files: readonly { name: string; data: Uint8Array }[]): Uint8Array {
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  // DOS date 1980-01-01 00:00 (a fixed time: the same parts give the same bytes).
  const time = 0, date = (0 << 9) | (1 << 5) | 1;
  for (const f of files) {
    const name = utf8(f.name);
    const crc = crc32(f.data);
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0, true); lh.setUint16(8, 0, true);
    lh.setUint16(10, time, true); lh.setUint16(12, date, true); lh.setUint32(14, crc, true);
    lh.setUint32(18, f.data.length, true); lh.setUint32(22, f.data.length, true); lh.setUint16(26, name.length, true); lh.setUint16(28, 0, true);
    parts.push(new Uint8Array(lh.buffer), name, f.data);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0, true); ch.setUint16(10, 0, true);
    ch.setUint16(12, time, true); ch.setUint16(14, date, true); ch.setUint32(16, crc, true); ch.setUint32(20, f.data.length, true); ch.setUint32(24, f.data.length, true);
    ch.setUint16(28, name.length, true); ch.setUint16(30, 0, true); ch.setUint16(32, 0, true); ch.setUint16(34, 0, true); ch.setUint16(36, 0, true); ch.setUint32(38, 0, true); ch.setUint32(42, offset, true);
    central.push(new Uint8Array(ch.buffer), name);
    offset += 30 + name.length + f.data.length;
  }
  const cdSize = central.reduce((s, x) => s + x.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, cdSize, true); end.setUint32(16, offset, true);
  const all = [...parts, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((s, x) => s + x.length, 0));
  let o = 0;
  for (const x of all) { out.set(x, o); o += x.length; }
  return out;
}

/** Read a zip's stored entries (for tests and checks; deflated entries are refused, in words). */
export function unzipStore(z: Uint8Array): Map<string, Uint8Array> {
  const dv = new DataView(z.buffer, z.byteOffset, z.byteLength);
  let e = z.length - 22;
  while (e >= 0 && dv.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error("not a zip: no end of central directory");
  const n = dv.getUint16(e + 10, true);
  let o = dv.getUint32(e + 16, true);
  const out = new Map<string, Uint8Array>();
  for (let i = 0; i < n; i++) {
    if (dv.getUint32(o, true) !== 0x02014b50) throw new Error("zip central directory is broken");
    const method = dv.getUint16(o + 10, true), size = dv.getUint32(o + 20, true), nl = dv.getUint16(o + 28, true), xl = dv.getUint16(o + 30, true), cl = dv.getUint16(o + 32, true), lo = dv.getUint32(o + 42, true);
    const name = fromUtf8(z.subarray(o + 46, o + 46 + nl));
    if (method !== 0) throw new Error(`${name} is compressed; only stored entries are read here`);
    const at = lo + 30 + dv.getUint16(lo + 26, true) + dv.getUint16(lo + 28, true);
    out.set(name, z.subarray(at, at + size));
    o += 46 + nl + xl + cl;
  }
  return out;
}

// ── 3MF ──

const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const num = (x: number) => `${+x.toFixed(6)}`;

/**
 * A 3MF package: one object per distinct mesh (`objects`), one build item per placed copy (`items`, by object
 * index, with a transform). Vertices shared within an object as the mesh gives them.
 */
export function write3mf(objects: readonly { name: string; mesh: Mesh; colour?: string | undefined; /** Each B-rep face's colour (mesh.faces order, Niulang D0227): a colour per triangle. */ faces?: readonly (string | undefined)[] | undefined }[], items: readonly { object: number; transform?: Transform }[], title = "Niulang"): Uint8Array {
  // Colours (Niulang D0213): one <basematerials> group (core spec 1.3 §4.1) holding each distinct colour as a <base>
  // with displaycolor "#RRGGBB"; an object points at its base with pid / pindex, which slicers read as its colour.
  // Per-face colours (Niulang D0227): each triangle points at its face's base with `p1` (core spec 1.3 §4.1.4.1: a
  // triangle's p1 overrides the object's pindex within the object's pid group). An object with face colours and no
  // colour of its own takes the 3D view's default (#D8C39A) for its other faces, since the object then needs a pid.
  const DEFAULT = "#D8C39A";
  const own = (o: (typeof objects)[number]) => (o.colour ?? (o.faces?.some(Boolean) ? DEFAULT : undefined))?.toUpperCase();
  const colours = [...new Set(objects.flatMap((o) => [own(o), ...(o.faces ?? []).map((c) => c?.toUpperCase())]).filter((c): c is string => !!c))];
  const first = colours.length ? 2 : 1; // resource ids: the group is 1, objects follow
  const group = colours.length ? `<basematerials id="1">${colours.map((c) => `<base name="${c}" displaycolor="${c}"/>`).join("")}</basematerials>` : "";
  const obj = objects.map((o, i) => {
    const P = o.mesh.position, I = o.mesh.index;
    const v: string[] = [];
    for (let k = 0; k + 2 < P.length; k += 3) v.push(`<vertex x="${num(P[k]!)}" y="${num(P[k + 1]!)}" z="${num(P[k + 2]!)}"/>`);
    const t: string[] = [];
    const base = own(o);
    const tri: (string | undefined)[] = [];
    if (o.faces) o.mesh.faces.forEach((f, i) => { const c = o.faces![i]?.toUpperCase(); for (let k = f.first; k <= f.last; k++) tri[k] = c; });
    for (let k = 0; k + 2 < I.length; k += 3) {
      if (I[k] === I[k + 1] || I[k + 1] === I[k + 2] || I[k] === I[k + 2]) continue;
      const c = tri[k / 3];
      t.push(`<triangle v1="${I[k]}" v2="${I[k + 1]}" v3="${I[k + 2]}"${c && c !== base ? ` p1="${colours.indexOf(c)}"` : ""}/>`);
    }
    const pc = base ? ` pid="1" pindex="${colours.indexOf(base)}"` : "";
    return `<object id="${i + first}" name="${xml(o.name)}"${pc} type="model"><mesh><vertices>${v.join("")}</vertices><triangles>${t.join("")}</triangles></mesh></object>`;
  });
  const build = items.map((it) => {
    if (!it.transform) return `<item objectid="${it.object + first}"/>`;
    const R = transformMatrix(it.transform), T = it.transform.translate;
    // 3MF multiplies row vectors (p' = p·M): M's rows are the images of the axes, i.e. R's columns.
    const m = [R[0]![0]!, R[1]![0]!, R[2]![0]!, R[0]![1]!, R[1]![1]!, R[2]![1]!, R[0]![2]!, R[1]![2]!, R[2]![2]!, T[0], T[1], T[2]];
    return `<item objectid="${it.object + first}" transform="${m.map(num).join(" ")}"/>`;
  });
  const model = `<?xml version="1.0" encoding="UTF-8"?>\n<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><metadata name="Title">${xml(title)}</metadata><metadata name="Application">Niulang</metadata><resources>${group}${obj.join("")}</resources><build>${build.join("")}</build></model>\n`;
  const types = `<?xml version="1.0" encoding="UTF-8"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>\n`;
  const rels = `<?xml version="1.0" encoding="UTF-8"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>\n`;
  return zipStore([{ name: "[Content_Types].xml", data: utf8(types) }, { name: "_rels/.rels", data: utf8(rels) }, { name: "3D/3dmodel.model", data: utf8(model) }]);
}

/** Read a 3MF written as above (for tests and checks): its build's triangles in model mm, per item. */
export function read3mf(bytes: Uint8Array): { objects: number; items: number; triangles: [Vec3, Vec3, Vec3][]; unit: string; /** Per build item: its object's name and colour ("#RRGGBB", from basematerials; none when it has none). */ colours: { name: string; colour?: string }[]; /** Per triangle of `triangles`: its colour (its own p1, else its object's), Niulang D0227. */ triangleColours: (string | undefined)[] } {
  const files = unzipStore(bytes);
  const model = files.get("3D/3dmodel.model");
  if (!model) throw new Error("no 3D/3dmodel.model in the package");
  if (!files.has("[Content_Types].xml") || !files.has("_rels/.rels")) throw new Error("the package lacks [Content_Types].xml or _rels/.rels");
  const text = fromUtf8(model);
  const unit = /<model[^>]*unit="([^"]+)"/.exec(text)?.[1] ?? "millimeter";
  const objs = new Map<string, [Vec3, Vec3, Vec3][]>();
  const bases = new Map<string, string[]>();
  for (const g of text.matchAll(/<basematerials id="(\d+)">([\s\S]*?)<\/basematerials>/g)) bases.set(g[1]!, [...g[2]!.matchAll(/displaycolor="([^"]+)"/g)].map((x) => x[1]!));
  const meta = new Map<string, { name: string; colour?: string; pid?: string }>();
  for (const m of text.matchAll(/<object id="(\d+)"([^>]*)>/g)) {
    const pid = /pid="(\d+)"/.exec(m[2]!)?.[1], pi = /pindex="(\d+)"/.exec(m[2]!)?.[1];
    const colour = pid && pi ? bases.get(pid)?.[Number(pi)] : undefined;
    meta.set(m[1]!, { name: /name="([^"]*)"/.exec(m[2]!)?.[1] ?? "", ...(colour ? { colour } : {}), ...(pid ? { pid } : {}) });
  }
  const triColours = new Map<string, (string | undefined)[]>();
  for (const m of text.matchAll(/<object id="(\d+)"[^>]*>([\s\S]*?)<\/object>/g)) {
    const v = [...m[2]!.matchAll(/<vertex x="([^"]+)" y="([^"]+)" z="([^"]+)"\/>/g)].map((x) => [Number(x[1]), Number(x[2]), Number(x[3])] as Vec3);
    const tm = [...m[2]!.matchAll(/<triangle v1="(\d+)" v2="(\d+)" v3="(\d+)"([^/]*)\/>/g)];
    const t = tm.map((x) => [v[Number(x[1])]!, v[Number(x[2])]!, v[Number(x[3])]!] as [Vec3, Vec3, Vec3]);
    const o = meta.get(m[1]!);
    triColours.set(m[1]!, tm.map((x) => { const p1 = /p1="(\d+)"/.exec(x[4]!)?.[1], pid = /pid="(\d+)"/.exec(x[4]!)?.[1] ?? o?.pid; return p1 !== undefined && pid ? bases.get(pid)?.[Number(p1)] : o?.colour; }));
    objs.set(m[1]!, t);
  }
  const triangles: [Vec3, Vec3, Vec3][] = [];
  let items = 0;
  const colours: { name: string; colour?: string }[] = [];
  const triangleColours: (string | undefined)[] = [];
  for (const m of text.matchAll(/<item objectid="(\d+)"(?: transform="([^"]+)")?\/>/g)) {
    items++;
    const { pid: _pid, ...mm } = meta.get(m[1]!) ?? { name: "" };
    colours.push(mm);
    triangleColours.push(...(triColours.get(m[1]!) ?? []));
    const tris = objs.get(m[1]!) ?? [];
    const M = m[2]?.split(/\s+/).map(Number);
    const tp = (p: Vec3): Vec3 => (M ? [p[0] * M[0]! + p[1] * M[3]! + p[2] * M[6]! + M[9]!, p[0] * M[1]! + p[1] * M[4]! + p[2] * M[7]! + M[10]!, p[0] * M[2]! + p[1] * M[5]! + p[2] * M[8]! + M[11]!] : p);
    for (const t of tris) triangles.push([tp(t[0]), tp(t[1]), tp(t[2])]);
  }
  return { objects: objs.size, items, triangles, unit, colours, triangleColours };
}

// ── DXF ──

/** A 2D frame on a face: origin, x and y in the plane, so that looking at the face from outside x goes right, y up. */
export function faceFrame(plane: FaceOutline["plane"]): { origin: Vec3; x: Vec3; y: Vec3; n: Vec3 } {
  const n = plane.normal;
  // x along the model axis least along the normal (as a sketch on a face gets, kb-niulang basePlaneOfSupport).
  const axes: Vec3[] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  const a = [...axes].sort((p, q) => Math.abs(p[0] * n[0] + p[1] * n[1] + p[2] * n[2]) - Math.abs(q[0] * n[0] + q[1] * n[1] + q[2] * n[2]))[0]!;
  const k = a[0] * n[0] + a[1] * n[1] + a[2] * n[2];
  const xr: Vec3 = [a[0] - k * n[0], a[1] - k * n[1], a[2] - k * n[2]];
  const l = Math.hypot(...xr);
  const x: Vec3 = [xr[0] / l, xr[1] / l, xr[2] / l];
  return { origin: plane.origin, x, y: cross(n, x), n };
}

export type Edge2D =
  | { type: "line"; from: [number, number]; to: [number, number] }
  | { type: "circle"; center: [number, number]; radius: number }
  /** Counter-clockwise from `start` to `end`, degrees. */
  | { type: "arc"; center: [number, number]; radius: number; start: number; end: number };

/** A face's outline flattened onto its own plane (outside view), every edge a line, circle or arc. */
export function flattenOutline(o: FaceOutline): Edge2D[][] {
  const f = faceFrame(o.plane);
  const to2 = (p: Vec3): [number, number] => {
    const d = sub(p, f.origin);
    return [d[0] * f.x[0] + d[1] * f.x[1] + d[2] * f.x[2], d[0] * f.y[0] + d[1] * f.y[1] + d[2] * f.y[2]];
  };
  const deg = (c: [number, number], p: [number, number]) => { const a = (Math.atan2(p[1] - c[1], p[0] - c[0]) * 180) / Math.PI; return a < 0 ? a + 360 : a; };
  const one = (e: OutlineEdge): Edge2D[] => {
    if (e.type === "line") return [{ type: "line", from: to2(e.from), to: to2(e.to) }];
    if (e.type === "polyline") return e.points.slice(1).map((p, i) => ({ type: "line" as const, from: to2(e.points[i]!), to: to2(p) }));
    const c = to2(e.center);
    if (!e.from || !e.to) return [{ type: "circle", center: c, radius: e.radius }];
    // CCW about the circle's axis; seen from outside the face that is CCW only if the axis points out.
    const out = e.normal[0] * f.n[0] + e.normal[1] * f.n[1] + e.normal[2] * f.n[2] > 0;
    const a = deg(c, to2(e.from)), b = deg(c, to2(e.to));
    return [{ type: "arc", center: c, radius: e.radius, start: out ? a : b, end: out ? b : a }];
  };
  return o.wires.map((w) => w.flatMap(one));
}

/** DXF R12 text of 2D edges (mm). */
export function writeFaceDxf(wires: readonly (readonly Edge2D[])[], comment = "Niulang"): string {
  const L: (string | number)[] = [999, comment.replace(/\n/g, " "), 0, "SECTION", 2, "HEADER", 9, "$ACADVER", 1, "AC1009", 9, "$INSUNITS", 70, 4, 0, "ENDSEC", 0, "SECTION", 2, "ENTITIES"];
  const r = (x: number) => +x.toFixed(6);
  for (const w of wires) for (const e of w) {
    if (e.type === "line") L.push(0, "LINE", 8, "0", 10, r(e.from[0]), 20, r(e.from[1]), 30, 0, 11, r(e.to[0]), 21, r(e.to[1]), 31, 0);
    else if (e.type === "circle") L.push(0, "CIRCLE", 8, "0", 10, r(e.center[0]), 20, r(e.center[1]), 30, 0, 40, r(e.radius));
    else L.push(0, "ARC", 8, "0", 10, r(e.center[0]), 20, r(e.center[1]), 30, 0, 40, r(e.radius), 50, r(e.start), 51, r(e.end));
  }
  L.push(0, "ENDSEC", 0, "EOF");
  return L.map(String).join("\n") + "\n";
}

/** Read the entities of a DXF written as above (for tests): LINE, CIRCLE and ARC with their numbers. */
export function readFaceDxf(text: string): Edge2D[] {
  const t = text.split(/\r?\n/);
  const out: Edge2D[] = [];
  let i = t.indexOf("ENTITIES");
  if (i < 0) throw new Error("no ENTITIES section");
  while (i < t.length - 1) {
    if (t[i]!.trim() === "0" && ["LINE", "CIRCLE", "ARC"].includes(t[i + 1]!.trim())) {
      const kind = t[i + 1]!.trim();
      const g = new Map<number, number>();
      let j = i + 2;
      for (; j < t.length - 1 && t[j]!.trim() !== "0"; j += 2) g.set(Number(t[j]), Number(t[j + 1]));
      if (kind === "LINE") out.push({ type: "line", from: [g.get(10)!, g.get(20)!], to: [g.get(11)!, g.get(21)!] });
      else if (kind === "CIRCLE") out.push({ type: "circle", center: [g.get(10)!, g.get(20)!], radius: g.get(40)! });
      else out.push({ type: "arc", center: [g.get(10)!, g.get(20)!], radius: g.get(40)!, start: g.get(50)!, end: g.get(51)! });
      i = j;
    } else i++;
  }
  return out;
}

/** The area inside 2D edges (outer minus holes): shoelace over each wire's chained points, arcs sampled. */
export function outlineArea(wires: readonly (readonly Edge2D[])[]): number {
  let total = 0;
  wires.forEach((w, k) => {
    if (w.length === 1 && w[0]!.type === "circle") { const a = Math.PI * w[0]!.radius ** 2; total += k === 0 ? a : -a; return; }
    // Chain the edges end to end (an edge may run either way in its wire).
    const segs = w.map((e) => {
      if (e.type === "line") return [e.from, e.to];
      if (e.type === "circle") return [] as [number, number][];
      const sweep = (((e.end - e.start) % 360) + 360) % 360 || 360;
      const n = Math.max(8, Math.ceil(sweep / 2));
      return Array.from({ length: n + 1 }, (_, i) => { const a = ((e.start + (sweep * i) / n) * Math.PI) / 180; return [e.center[0] + e.radius * Math.cos(a), e.center[1] + e.radius * Math.sin(a)] as [number, number]; });
    });
    const pts: [number, number][] = [...segs[0]!];
    const left = segs.slice(1);
    const close = (a: [number, number], b: [number, number]) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-4;
    while (left.length) {
      const end = pts[pts.length - 1]!;
      const i = left.findIndex((s) => close(s[0]!, end) || close(s[s.length - 1]!, end));
      if (i < 0) break;
      const s = left.splice(i, 1)[0]!;
      pts.push(...(close(s[0]!, end) ? s : [...s].reverse()).slice(1));
    }
    let a = 0;
    for (let i = 0; i + 1 < pts.length; i++) a += pts[i]![0] * pts[i + 1]![1] - pts[i + 1]![0] * pts[i]![1];
    total += (k === 0 ? 1 : -1) * Math.abs(a / 2);
  });
  return total;
}
