/**
 * Made-up triangle parts and files for the mesh reader's tests (Niulang 0242): shapes whose planes and cylinders are
 * known, as triangle soups, and writers for the three formats. Only for tests.
 */
export type P3 = [number, number, number];
export type Tri = [P3, P3, P3];

const TAU = 2 * Math.PI;
const quad = (a: P3, b: P3, c: P3, d: P3): Tri[] => [[a, b, c], [a, c, d]];

/** A box, its sides split into a grid of `n` × `n` quads. */
export function box(min: P3, max: P3, n = 1): Tri[] {
  const out: Tri[] = [];
  for (const k of [0, 1, 2]) for (const up of [0, 1]) {
    const u = (k + 1) % 3, v = (k + 2) % 3;
    const at = (i: number, j: number): P3 => { const p: P3 = [0, 0, 0]; p[k] = up ? max[k]! : min[k]!; p[u] = min[u]! + ((max[u]! - min[u]!) * i) / n; p[v] = min[v]! + ((max[v]! - min[v]!) * j) / n; return p; };
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) out.push(...(up ? quad(at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)) : quad(at(i, j), at(i, j + 1), at(i + 1, j + 1), at(i + 1, j))));
  }
  return out;
}

/** A square plate `size` wide, `h` thick, centred on the origin in x and y, z from 0, with a hole of radius `r` drawn in `n` steps. */
export function plateWithHole(size: number, h: number, r: number, n = 32, centre: [number, number] = [0, 0]): Tri[] {
  const out: Tri[] = [];
  const s = size / 2;
  // The outline seen from the hole's centre, with the corners among its points.
  const angles = [...Array.from({ length: n }, (_, i) => (i * TAU) / n), ...[[s, s], [-s, s], [-s, -s], [s, -s]].map(([x, y]) => (Math.atan2(y! - centre[1], x! - centre[0]) + TAU) % TAU)].sort((a, b) => a - b).filter((a, i, l) => !i || a - l[i - 1]! > 1e-9);
  const rimAt = (a: number): [number, number] => {
    const c = Math.cos(a), d = Math.sin(a);
    const t = Math.min(c > 1e-12 ? (s - centre[0]) / c : c < -1e-12 ? (-s - centre[0]) / c : Infinity, d > 1e-12 ? (s - centre[1]) / d : d < -1e-12 ? (-s - centre[1]) / d : Infinity);
    return [centre[0] + t * c, centre[1] + t * d];
  };
  // On the polygon of n sides, not on the circle, where a corner's angle falls between two steps.
  const holeAt = (a: number): [number, number] => {
    const step = TAU / n, k = Math.floor(a / step + 1e-9), a0 = k * step, a1 = a0 + step;
    if (Math.abs(a - a0) < 1e-9) return [centre[0] + r * Math.cos(a0), centre[1] + r * Math.sin(a0)];
    const mid = (a0 + a1) / 2, d = (r * Math.cos(step / 2)) / Math.cos(a - mid);
    return [centre[0] + d * Math.cos(a), centre[1] + d * Math.sin(a)];
  };
  for (let i = 0; i < angles.length; i++) {
    const a = angles[i]!, b = angles[(i + 1) % angles.length]!;
    const [ia, ib, oa, ob] = [holeAt(a), holeAt(b), rimAt(a), rimAt(b)];
    const z = (p: [number, number], y: number): P3 => [p[0], p[1], y];
    out.push(...quad(z(ia, h), z(oa, h), z(ob, h), z(ib, h)), ...quad(z(ia, 0), z(ib, 0), z(ob, 0), z(oa, 0)));
    out.push(...quad(z(oa, 0), z(ob, 0), z(ob, h), z(oa, h)), ...quad(z(ib, 0), z(ia, 0), z(ia, h), z(ib, h)));
  }
  return out;
}

/** A closed shape turned about z from a profile of [radius, z], bottom to top, in `n` steps (radius 0 at an end closes it to a point). */
export function turnedShape(profile: [number, number][], n: number): Tri[] {
  const out: Tri[] = [];
  const at = ([r, z]: [number, number], i: number): P3 => { const a = ((i % n) * TAU) / n; return [r * Math.cos(a), r * Math.sin(a), z]; };
  const [p0, p1] = [profile[0]!, profile[profile.length - 1]!];
  for (let i = 0; i < n; i++) {
    if (p0[0] > 0) out.push([[0, 0, p0[1]], at(p0, i + 1), at(p0, i)]);
    if (p1[0] > 0) out.push([[0, 0, p1[1]], at(p1, i), at(p1, i + 1)]);
    for (let k = 0; k + 1 < profile.length; k++) {
      const a = profile[k]!, b = profile[k + 1]!;
      if (a[0] === 0) out.push([at(a, 0), at(b, i + 1), at(b, i)]);
      else if (b[0] === 0) out.push([at(a, i), at(a, i + 1), at(b, 0)]);
      else out.push(...quad(at(a, i), at(a, i + 1), at(b, i + 1), at(b, i)));
    }
  }
  return out;
}
export const cylinder = (r: number, h: number, n: number) => turnedShape([[r, 0], [r, h]], n);
export const cone = (r0: number, r1: number, h: number, n: number) => turnedShape([[r0, 0], [r1, h]], n);
export const ball = (r: number, n: number, rows: number) => turnedShape(Array.from({ length: rows + 1 }, (_, i): [number, number] => [i === 0 || i === rows ? 0 : r * Math.sin((Math.PI * i) / rows), -r * Math.cos((Math.PI * i) / rows)]), n);

export function moved(tris: Tri[], f: (p: P3) => P3): Tri[] {
  return tris.map((t) => t.map(f) as Tri);
}

/** The same noise for the same point, so a mesh stays closed: normal, `sd` in each direction. */
export function noisy(tris: Tri[], sd: number, seed = 1): Tri[] {
  let s = seed >>> 0;
  const next = () => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const gauss = () => Math.sqrt(-2 * Math.log(1 - next())) * Math.cos(TAU * next());
  const seen = new Map<string, P3>();
  return moved(tris, (p) => {
    const k = p.map((x) => x.toFixed(6)).join();
    let q = seen.get(k);
    if (!q) seen.set(k, (q = [p[0] + sd * gauss(), p[1] + sd * gauss(), p[2] + sd * gauss()]));
    return q;
  });
}

export function stlBinary(tris: Tri[], head = "made for a test"): Uint8Array {
  const b = new Uint8Array(84 + 50 * tris.length), dv = new DataView(b.buffer);
  for (let i = 0; i < Math.min(80, head.length); i++) b[i] = head.charCodeAt(i);
  dv.setUint32(80, tris.length, true);
  tris.forEach((t, i) => t.forEach((p, k) => p.forEach((x, c) => dv.setFloat32(84 + 50 * i + 12 + 12 * k + 4 * c, x, true))));
  return b;
}
const bytes = (t: string) => Uint8Array.from(t, (c) => c.charCodeAt(0));
export const stlText = (tris: Tri[], f: (x: number) => string = (x) => x.toExponential(6)) => bytes(`solid test\n${tris.map((t) => `facet normal 0 0 0\n outer loop\n${t.map((p) => `  vertex ${p.map(f).join(" ")}\n`).join("")} endloop\nendfacet\n`).join("")}endsolid test\n`);

function shared(tris: Tri[]): { points: P3[]; faces: [number, number, number][] } {
  const at = new Map<string, number>(), points: P3[] = [];
  return { faces: tris.map((t) => t.map((p) => { const k = p.map((x) => x.toFixed(9)).join(); let i = at.get(k); if (i === undefined) { at.set(k, (i = points.length)); points.push(p); } return i; }) as [number, number, number]), points };
}
export function obj(tris: Tri[]): Uint8Array {
  const { points, faces } = shared(tris);
  return bytes(`# test\nmtllib ../../secret.mtl\no part\n${points.map((p) => `v ${p.join(" ")}\n`).join("")}${faces.map((f) => `f ${f.map((i) => `${i + 1}//1`).join(" ")}\n`).join("")}`);
}

/** The text of a 3MF `mesh` element. */
export function mesh3mf(tris: Tri[]): string {
  const { points, faces } = shared(tris);
  return `<mesh><vertices>${points.map((p) => `<vertex x="${p[0]}" y="${p[1]}" z="${p[2]}"/>`).join("")}</vertices><triangles>${faces.map((f) => `<triangle v1="${f[0]}" v2="${f[1]}" v3="${f[2]}"/>`).join("")}</triangles></mesh>`;
}
export const model3mf = (inside: string, unit = "millimeter", more = "") => `<?xml version="1.0" encoding="UTF-8"?>\n<model unit="${unit}" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" ${more}>${inside}</model>`;
export const RELS_3MF = `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>`;
