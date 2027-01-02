/**
 * A small STEP writer for Zhinü's 3D model generators (batch 22 H2, D0430): exact B-rep solids (planar prisms and
 * upright cylinders), each with its own colour, AP214, millimetres. Not a modeller: no booleans; a model is a list of
 * solids that may overlap (a body, its terminals, a printed marking just above the top), which STEP readers accept.
 *
 * Colours are written the way AP214 presentation does it (ISO 10303-214 / -46): STYLED_ITEM → PRESENTATION_STYLE_
 * ASSIGNMENT → SURFACE_STYLE_USAGE → SURFACE_SIDE_STYLE → SURFACE_STYLE_FILL_AREA → FILL_AREA_STYLE → FILL_AREA_STYLE_
 * COLOUR → COLOUR_RGB, all gathered in a MECHANICAL_DESIGN_GEOMETRIC_PRESENTATION_REPRESENTATION. occt-import-js
 * (@qixi/step) reads them as face colours, as it does KiCad's models.
 *
 * Written from the standard's entity definitions; the box / cylinder topology follows Niulang's fixture writer
 * (packages/niulang-core/src/step-writer.ts, same repository), generalised to any planar prism. Deterministic: the
 * same solids give the same bytes (no clock in the header), so the same footprint gives the same model.
 *
 * Portable (D0019): strings only.
 */

export type V3 = readonly [number, number, number];
export type Rgb = readonly [number, number, number];
export type P2 = readonly [number, number];

export type GenSolid =
  /** A planar polygon (any simple polygon, in a plane perpendicular to `extrude`) swept along `extrude`. */
  | { type: "prism"; name: string; colour: Rgb; points: readonly V3[]; extrude: V3 }
  /** A cylinder standing on z: centre of its bottom face, radius, height (along +z). */
  | { type: "cylinder"; name: string; colour: Rgb; base: V3; radius: number; height: number };
/** A flat plate (a circuit board, Q0593): its edge, what is cut out of it, and round holes, which touch neither each other nor an edge. */
export type PlateSolid = { type: "plate"; name: string; colour: Rgb; edge: readonly P2[]; cutouts: readonly (readonly P2[])[]; holes: readonly { at: P2; radius: number }[]; z: number; thickness: number };

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a: V3) => Math.hypot(a[0], a[1], a[2]);
const norm = (a: V3): V3 => {
  const l = len(a);
  if (!(l > 0)) throw new Error("zero-length direction");
  return [a[0] / l, a[1] / l, a[2] / l];
};

/** A real number as STEP wants it: always with a decimal point. */
function real(n: number): string {
  if (!Number.isFinite(n)) throw new Error(`not a finite number: ${n}`);
  if (Object.is(n, -0) || Math.abs(n) < 1e-9) return "0.";
  const s = Number(n.toFixed(6)).toString();
  if (s.includes("e")) return n.toExponential(6).toUpperCase().replace(/E([+-])(\d)$/, "E$10$2");
  return s.includes(".") ? s : `${s}.`;
}
const str = (s: string) => `'${s.replace(/\\/g, "\\\\").replace(/'/g, "''").replace(/[^\x20-\x7e]/g, "?")}'`;

class Data {
  lines: string[] = [];
  private n = 0;
  add(entity: string): string {
    this.n++;
    this.lines.push(`#${this.n}=${entity};`);
    return `#${this.n}`;
  }
  pt(p: V3) { return this.add(`CARTESIAN_POINT('',(${p.map(real).join(",")}))`); }
  dir(d: V3) { return this.add(`DIRECTION('',(${norm(d).map(real).join(",")}))`); }
  placement(o: V3, axis: V3, ref: V3) { return this.add(`AXIS2_PLACEMENT_3D('',${this.pt(o)},${this.dir(axis)},${this.dir(ref)})`); }
  vertex(p: V3) { return this.add(`VERTEX_POINT('',${this.pt(p)})`); }
  line(a: V3, b: V3) {
    const d = sub(b, a);
    return this.add(`LINE('',${this.pt(a)},${this.add(`VECTOR('',${this.dir(d)},${real(len(d))})`)})`);
  }
}

/** Newell's normal of a polygon (its winding: counter-clockwise about the result). */
function newell(p: readonly V3[]): V3 {
  let x = 0, y = 0, z = 0;
  for (let i = 0; i < p.length; i++) {
    const a = p[i]!, b = p[(i + 1) % p.length]!;
    x += (a[1] - b[1]) * (a[2] + b[2]);
    y += (a[2] - b[2]) * (a[0] + b[0]);
    z += (a[0] - b[0]) * (a[1] + b[1]);
  }
  return [x, y, z];
}

function prism(d: Data, s: Extract<GenSolid, { type: "prism" }>): string {
  if (s.points.length < 3) throw new Error(`${s.name}: a prism needs 3 or more points`);
  const v = s.extrude, vn = norm(v);
  const n0 = newell(s.points);
  if (!(len(n0) > 1e-12)) throw new Error(`${s.name}: the polygon has no area`);
  if (Math.abs(Math.abs(dot(norm(n0), vn)) - 1) > 1e-6) throw new Error(`${s.name}: extrude must be perpendicular to the polygon`);
  // Counter-clockwise about the extrusion, so the bottom's outward normal is -v and the sides face out.
  const base = dot(n0, vn) > 0 ? [...s.points] : [...s.points].reverse();
  const n = base.length;
  const corner = (i: number): V3 => (i < n ? base[i]! : add(base[i - n]!, v));
  const vx = Array.from({ length: 2 * n }, (_, i) => d.vertex(corner(i)));
  const edges = new Map<string, string>();
  const edge = (i: number, j: number) => {
    const [lo, hi] = i < j ? [i, j] : [j, i];
    const key = `${lo}-${hi}`;
    let e = edges.get(key);
    if (!e) edges.set(key, (e = d.add(`EDGE_CURVE('',${vx[lo]},${vx[hi]},${d.line(corner(lo), corner(hi))},.T.)`)));
    return d.add(`ORIENTED_EDGE('',*,*,${e},${i < j ? ".T." : ".F."})`);
  };
  const face = (loop: number[], normal: V3) => {
    const oriented = loop.map((i, k) => edge(i, loop[(k + 1) % loop.length]!));
    const bound = d.add(`FACE_OUTER_BOUND('',${d.add(`EDGE_LOOP('',(${oriented.join(",")}))`)},.T.)`);
    const p0 = corner(loop[0]!), p1 = corner(loop[1]!);
    const plane = d.add(`PLANE('',${d.placement(p0, normal, sub(p1, p0))})`);
    return d.add(`ADVANCED_FACE('',(${bound}),${plane},.T.)`);
  };
  const faces: string[] = [];
  faces.push(face(Array.from({ length: n }, (_, i) => n - 1 - i), [-vn[0], -vn[1], -vn[2]]));
  faces.push(face(Array.from({ length: n }, (_, i) => n + i), vn));
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    faces.push(face([i, j, n + j, n + i], norm(cross(sub(base[j]!, base[i]!), vn))));
  }
  return d.add(`MANIFOLD_SOLID_BREP(${str(s.name)},${d.add(`CLOSED_SHELL('',(${faces.join(",")}))`)})`);
}

function cylinder(d: Data, s: Extract<GenSolid, { type: "cylinder" }>): string {
  const { base: c, radius: r, height: h } = s;
  if (!(r > 0 && h > 0)) throw new Error(`${s.name}: radius and height must be positive`);
  const top: V3 = [c[0], c[1], c[2] + h];
  const z: V3 = [0, 0, 1], x: V3 = [1, 0, 0];
  const pb: V3 = [c[0] + r, c[1], c[2]], pt: V3 = [c[0] + r, c[1], c[2] + h];
  const vb = d.vertex(pb), vt = d.vertex(pt);
  const cb = d.add(`EDGE_CURVE('',${vb},${vb},${d.add(`CIRCLE('',${d.placement(c, z, x)},${real(r)})`)},.T.)`);
  const ct = d.add(`EDGE_CURVE('',${vt},${vt},${d.add(`CIRCLE('',${d.placement(top, z, x)},${real(r)})`)},.T.)`);
  const seam = d.add(`EDGE_CURVE('',${vb},${vt},${d.line(pb, pt)},.T.)`);
  const oe = (e: string, sense: boolean) => d.add(`ORIENTED_EDGE('',*,*,${e},${sense ? ".T." : ".F."})`);
  const face = (loop: string[], surface: string) => d.add(`ADVANCED_FACE('',(${d.add(`FACE_OUTER_BOUND('',${d.add(`EDGE_LOOP('',(${loop.join(",")}))`)},.T.)`)}),${surface},.T.)`);
  const fTop = face([oe(ct, true)], d.add(`PLANE('',${d.placement(top, z, x)})`));
  const fBottom = face([oe(cb, false)], d.add(`PLANE('',${d.placement(c, [0, 0, -1], x)})`));
  const fSide = face([oe(cb, true), oe(seam, true), oe(ct, false), oe(seam, false)], d.add(`CYLINDRICAL_SURFACE('',${d.placement(c, z, x)},${real(r)})`));
  return d.add(`MANIFOLD_SOLID_BREP(${str(s.name)},${d.add(`CLOSED_SHELL('',(${[fTop, fBottom, fSide].join(",")}))`)})`);
}

function plate(d: Data, s: PlateSolid): string {
  const z0 = s.z, z1 = s.z + s.thickness, up: V3 = [0, 0, 1], down: V3 = [0, 0, -1], x: V3 = [1, 0, 0];
  if (!(s.thickness > 0)) throw new Error(`${s.name}: the thickness must be positive`);
  const oe = (e: string, sense: boolean) => d.add(`ORIENTED_EDGE('',*,*,${e},${sense ? ".T." : ".F."})`);
  const loop = (edges: string[], outer: boolean) => d.add(`${outer ? "FACE_OUTER_BOUND" : "FACE_BOUND"}('',${d.add(`EDGE_LOOP('',(${edges.join(",")}))`)},.T.)`);
  const top: string[] = [], bottom: string[] = [], faces: string[] = [];
  // Every edge runs with the board on its left, seen from above: the outside counter-clockwise, cut-outs clockwise.
  const ring = (given: readonly P2[], outer: boolean) => {
    const points = given.filter((p, i) => Math.hypot(p[0] - given[(i + 1) % given.length]![0], p[1] - given[(i + 1) % given.length]![1]) > 1e-6);
    const area = points.reduce((a, p, i) => a + p[0] * points[(i + 1) % points.length]![1] - points[(i + 1) % points.length]![0] * p[1], 0);
    if (points.length < 3 || Math.abs(area) < 1e-9) throw new Error(`${s.name}: an edge encloses no area`);
    const ps = area > 0 === outer ? points : [...points].reverse(), n = ps.length;
    const at = (i: number, z: number): V3 => [ps[i % n]![0], ps[i % n]![1], z];
    const v0 = ps.map((_, i) => d.vertex(at(i, z0))), v1 = ps.map((_, i) => d.vertex(at(i, z1)));
    const e0 = ps.map((_, i) => d.add(`EDGE_CURVE('',${v0[i]},${v0[(i + 1) % n]},${d.line(at(i, z0), at(i + 1, z0))},.T.)`));
    const e1 = ps.map((_, i) => d.add(`EDGE_CURVE('',${v1[i]},${v1[(i + 1) % n]},${d.line(at(i, z1), at(i + 1, z1))},.T.)`));
    const upright = ps.map((_, i) => d.add(`EDGE_CURVE('',${v0[i]},${v1[i]},${d.line(at(i, z0), at(i, z1))},.T.)`));
    top.push(loop(e1.map((e) => oe(e, true)), outer));
    bottom.push(loop([...e0].reverse().map((e) => oe(e, false)), outer));
    ps.forEach((_, i) => {
      const along = sub(at(i + 1, z0), at(i, z0));
      faces.push(d.add(`ADVANCED_FACE('',(${loop([oe(e0[i]!, true), oe(upright[(i + 1) % n]!, true), oe(e1[i]!, false), oe(upright[i]!, false)], true)}),${d.add(`PLANE('',${d.placement(at(i, z0), cross(along, up), along)})`)},.T.)`));
    });
  };
  ring(s.edge, true);
  for (const c of s.cutouts) ring(c, false);
  for (const { at, radius: r } of s.holes) {
    if (!(r > 0)) throw new Error(`${s.name}: a hole needs a radius`);
    const c0: V3 = [at[0], at[1], z0], c1: V3 = [at[0], at[1], z1], p0: V3 = [at[0] + r, at[1], z0], p1: V3 = [at[0] + r, at[1], z1];
    const v0 = d.vertex(p0), v1 = d.vertex(p1);
    const e0 = d.add(`EDGE_CURVE('',${v0},${v0},${d.add(`CIRCLE('',${d.placement(c0, up, x)},${real(r)})`)},.T.)`);
    const e1 = d.add(`EDGE_CURVE('',${v1},${v1},${d.add(`CIRCLE('',${d.placement(c1, up, x)},${real(r)})`)},.T.)`);
    const seam = d.add(`EDGE_CURVE('',${v0},${v1},${d.line(p0, p1)},.T.)`);
    top.push(loop([oe(e1, false)], false));
    bottom.push(loop([oe(e0, true)], false));
    // The wall faces the hole's middle: against the cylinder's own outward side.
    faces.push(d.add(`ADVANCED_FACE('',(${loop([oe(e0, false), oe(seam, true), oe(e1, true), oe(seam, false)], true)}),${d.add(`CYLINDRICAL_SURFACE('',${d.placement(c0, up, x)},${real(r)})`)},.F.)`));
  }
  const o: V3 = [s.edge[0]![0], s.edge[0]![1], 0];
  faces.push(d.add(`ADVANCED_FACE('',(${top.join(",")}),${d.add(`PLANE('',${d.placement([o[0], o[1], z1], up, x)})`)},.T.)`));
  faces.push(d.add(`ADVANCED_FACE('',(${bottom.join(",")}),${d.add(`PLANE('',${d.placement([o[0], o[1], z0], down, x)})`)},.T.)`));
  return d.add(`MANIFOLD_SOLID_BREP(${str(s.name)},${d.add(`CLOSED_SHELL('',(${faces.join(",")}))`)})`);
}

/** An axis-aligned box as a prism. */
export function box(name: string, colour: Rgb, min: V3, max: V3): GenSolid {
  if (!(min[0] < max[0] && min[1] < max[1] && min[2] < max[2])) throw new Error(`${name}: min must be below max on every axis`);
  return { type: "prism", name, colour, points: [[min[0], min[1], min[2]], [max[0], min[1], min[2]], [max[0], max[1], min[2]], [min[0], max[1], min[2]]], extrude: [0, 0, max[2] - min[2]] };
}

/**
 * One STEP file: one product (`name`) made of the coloured solids. `description` goes in the header
 * (FILE_DESCRIPTION), e.g. the generator and its version.
 */
export function writeColouredStep(name: string, solids: readonly (GenSolid | PlateSolid)[], opts: { description?: string; author?: string } = {}): string {
  const d = new Data();
  const app = d.add(`APPLICATION_CONTEXT('automotive design')`);
  d.add(`APPLICATION_PROTOCOL_DEFINITION('international standard','automotive_design',2000,${app})`);
  const pctx = d.add(`PRODUCT_CONTEXT('',${app},'mechanical')`);
  const product = d.add(`PRODUCT(${str(name)},${str(name)},'',(${pctx}))`);
  const formation = d.add(`PRODUCT_DEFINITION_FORMATION('','',${product})`);
  const defCtx = d.add(`PRODUCT_DEFINITION_CONTEXT('part definition',${app},'design')`);
  const def = d.add(`PRODUCT_DEFINITION('design','',${formation},${defCtx})`);
  const shape = d.add(`PRODUCT_DEFINITION_SHAPE('','',${def})`);
  const mm = d.add(`(LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.))`);
  const rad = d.add(`(NAMED_UNIT(*) PLANE_ANGLE_UNIT() SI_UNIT($,.RADIAN.))`);
  const sr = d.add(`(NAMED_UNIT(*) SI_UNIT($,.STERADIAN.) SOLID_ANGLE_UNIT())`);
  const unc = d.add(`UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE(1.E-07),${mm},'distance_accuracy_value','confusion accuracy')`);
  const ctx = d.add(`(GEOMETRIC_REPRESENTATION_CONTEXT(3) GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT((${unc})) GLOBAL_UNIT_ASSIGNED_CONTEXT((${mm},${rad},${sr})) REPRESENTATION_CONTEXT('Context #1','3D Context with UNIT and UNCERTAINTY'))`);
  const origin = d.placement([0, 0, 0], [0, 0, 1], [1, 0, 0]);
  const items = solids.map((s) => (s.type === "prism" ? prism(d, s) : s.type === "plate" ? plate(d, s) : cylinder(d, s)));
  const rep = d.add(`ADVANCED_BREP_SHAPE_REPRESENTATION(${str(name)},(${[origin, ...items].join(",")}),${ctx})`);
  d.add(`SHAPE_DEFINITION_REPRESENTATION(${shape},${rep})`);
  // Colours: one style per distinct colour, one STYLED_ITEM per solid.
  const styles = new Map<string, string>();
  const styleOf = (c: Rgb) => {
    const key = c.map((x) => real(Math.min(1, Math.max(0, x)))).join(",");
    let st = styles.get(key);
    if (!st) {
      const rgb = d.add(`COLOUR_RGB('',${key})`);
      const fill = d.add(`FILL_AREA_STYLE('',(${d.add(`FILL_AREA_STYLE_COLOUR('',${rgb})`)}))`);
      const side = d.add(`SURFACE_SIDE_STYLE('',(${d.add(`SURFACE_STYLE_FILL_AREA(${fill})`)}))`);
      st = d.add(`PRESENTATION_STYLE_ASSIGNMENT((${d.add(`SURFACE_STYLE_USAGE(.BOTH.,${side})`)}))`);
      styles.set(key, st);
    }
    return st;
  };
  const styled = solids.map((s, i) => d.add(`STYLED_ITEM('color',(${styleOf(s.colour)}),${items[i]})`));
  if (styled.length) d.add(`MECHANICAL_DESIGN_GEOMETRIC_PRESENTATION_REPRESENTATION('',(${styled.join(",")}),${ctx})`);
  return [
    "ISO-10303-21;",
    "HEADER;",
    `FILE_DESCRIPTION((${str(opts.description ?? "Zhinu 3D model generator")}),'2;1');`,
    // No clock: the same inputs give the same bytes (the record's hash), D0430.
    `FILE_NAME(${str(`${name}.step`)},'1970-01-01T00:00:00',(${str(opts.author ?? "")}),(''),'Zhinu model generator (D0430)','','');`,
    "FILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }'));",
    "ENDSEC;",
    "DATA;",
    ...d.lines,
    "ENDSEC;",
    "END-ISO-10303-21;",
    "",
  ].join("\n");
}
