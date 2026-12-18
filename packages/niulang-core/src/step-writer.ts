/**
 * A tiny STEP writer for test fixtures: boxes and upright cylinders as exact
 * B-rep solids (planes, cylindrical surfaces, lines and circles), AP214,
 * millimetres. Niulang D0010: Phase 0 only reads STEP, and this laptop has no
 * CAD tool (no FreeCAD, CadQuery or OpenSCAD), so the fixture enclosures are
 * written by code, from numbers a test can reason about.
 *
 * Not a modeller: no booleans. A body is a list of solids that may overlap
 * (a floor, walls, standoffs), which every STEP reader accepts and draws.
 * Reads back in occt-import-js (tested in @niulang/kb) and in KiCad's STEP
 * reader. The entity layout follows ISO 10303-42 (topology and geometry) and
 * -21 (the file); written from the standard's entity definitions, not copied
 * from another writer.
 */
import type { Vec3 } from "./format.ts";
import { cross, dot, norm, sub } from "./geom.ts";

export type Solid =
  | { type: "box"; name?: string; min: Vec3; max: Vec3 }
  /** A cylinder standing on z: centre of its bottom face, radius, height (along +z). */
  | { type: "cylinder"; name?: string; base: Vec3; radius: number; height: number };

/** A real number as STEP wants it: always with a decimal point, no exponent for ordinary sizes. */
function real(n: number): string {
  if (!Number.isFinite(n)) throw new Error(`not a finite number: ${n}`);
  if (Object.is(n, -0) || Math.abs(n) < 1e-12) return "0.";
  const s = Number(n.toFixed(6)).toString();
  if (s.includes("e")) return n.toExponential(6).toUpperCase().replace(/E([+-])(\d)$/, "E$10$2");
  return s.includes(".") ? s : `${s}.`;
}

const str = (s: string) => `'${s.replace(/'/g, "''")}'`;

class Data {
  lines: string[] = [];
  private n = 0;
  add(entity: string): string {
    this.n++;
    this.lines.push(`#${this.n}=${entity};`);
    return `#${this.n}`;
  }
  pt(p: Vec3) { return this.add(`CARTESIAN_POINT('',(${p.map(real).join(",")}))`); }
  dir(d: Vec3) { return this.add(`DIRECTION('',(${norm(d).map(real).join(",")}))`); }
  placement(o: Vec3, axis: Vec3, ref: Vec3) { return this.add(`AXIS2_PLACEMENT_3D('',${this.pt(o)},${this.dir(axis)},${this.dir(ref)})`); }
  vertex(p: Vec3) { return this.add(`VERTEX_POINT('',${this.pt(p)})`); }
  line(a: Vec3, b: Vec3) {
    const d = sub(b, a);
    const l = Math.hypot(...d);
    return this.add(`LINE('',${this.pt(a)},${this.add(`VECTOR('',${this.dir(d)},${real(l)})`)})`);
  }
}

/** Any direction perpendicular to n (for a placement's reference direction). */
function perpendicular(n: Vec3): Vec3 {
  return norm(cross(n, Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]));
}

function box(d: Data, s: Extract<Solid, { type: "box" }>): string {
  const { min: a, max: b } = s;
  if (!(a[0] < b[0] && a[1] < b[1] && a[2] < b[2])) throw new Error(`box ${s.name ?? ""}: min must be below max on every axis`);
  const corner = (i: number): Vec3 => [i & 1 ? b[0] : a[0], i & 2 ? b[1] : a[1], i & 4 ? b[2] : a[2]];
  const v = Array.from({ length: 8 }, (_, i) => d.vertex(corner(i)));
  const edges = new Map<string, string>();
  const edge = (i: number, j: number): string => {
    const [lo, hi] = i < j ? [i, j] : [j, i];
    const key = `${lo}-${hi}`;
    let e = edges.get(key);
    if (!e) {
      e = d.add(`EDGE_CURVE('',${v[lo]},${v[hi]},${d.line(corner(lo), corner(hi))},.T.)`);
      edges.set(key, e);
    }
    return e;
  };
  // Each face: its outward normal and four corners; ordered below so they run counter-clockwise seen from outside.
  const faces: [Vec3, number[]][] = [
    [[0, 0, -1], [0, 1, 3, 2]],
    [[0, 0, 1], [4, 5, 7, 6]],
    [[0, -1, 0], [0, 1, 5, 4]],
    [[0, 1, 0], [2, 3, 7, 6]],
    [[-1, 0, 0], [0, 2, 6, 4]],
    [[1, 0, 0], [1, 3, 7, 5]],
  ];
  const refs = faces.map(([n, c]) => {
    const p = c.map(corner);
    const turn = cross(sub(p[1]!, p[0]!), sub(p[2]!, p[1]!));
    const loop = dot(turn, n) > 0 ? c : [...c].reverse();
    const oriented = loop.map((i, k) => {
      const j = loop[(k + 1) % 4]!;
      return d.add(`ORIENTED_EDGE('',*,*,${edge(i, j)},${i < j ? ".T." : ".F."})`);
    });
    const bound = d.add(`FACE_OUTER_BOUND('',${d.add(`EDGE_LOOP('',(${oriented.join(",")}))`)},.T.)`);
    const plane = d.add(`PLANE('',${d.placement(corner(loop[0]!), n, perpendicular(n))})`);
    return d.add(`ADVANCED_FACE('',(${bound}),${plane},.T.)`);
  });
  return d.add(`MANIFOLD_SOLID_BREP(${str(s.name ?? "box")},${d.add(`CLOSED_SHELL('',(${refs.join(",")}))`)})`);
}

function cylinder(d: Data, s: Extract<Solid, { type: "cylinder" }>): string {
  const { base: c, radius: r, height: h } = s;
  if (!(r > 0 && h > 0)) throw new Error(`cylinder ${s.name ?? ""}: radius and height must be positive`);
  const top: Vec3 = [c[0], c[1], c[2] + h];
  const z: Vec3 = [0, 0, 1], x: Vec3 = [1, 0, 0];
  const pb: Vec3 = [c[0] + r, c[1], c[2]], pt: Vec3 = [c[0] + r, c[1], c[2] + h];
  const vb = d.vertex(pb), vt = d.vertex(pt);
  const cb = d.add(`EDGE_CURVE('',${vb},${vb},${d.add(`CIRCLE('',${d.placement(c, z, x)},${real(r)})`)},.T.)`);
  const ct = d.add(`EDGE_CURVE('',${vt},${vt},${d.add(`CIRCLE('',${d.placement(top, z, x)},${real(r)})`)},.T.)`);
  const seam = d.add(`EDGE_CURVE('',${vb},${vt},${d.line(pb, pt)},.T.)`);
  const oe = (e: string, sense: boolean) => d.add(`ORIENTED_EDGE('',*,*,${e},${sense ? ".T." : ".F."})`);
  const face = (edgesInLoop: string[], surface: string) =>
    d.add(`ADVANCED_FACE('',(${d.add(`FACE_OUTER_BOUND('',${d.add(`EDGE_LOOP('',(${edgesInLoop.join(",")}))`)},.T.)`)}),${surface},.T.)`);
  // Top: circle counter-clockwise about +z (outward normal +z). Bottom: the same circle reversed (normal -z).
  const fTop = face([oe(ct, true)], d.add(`PLANE('',${d.placement(top, z, x)})`));
  const fBottom = face([oe(cb, false)], d.add(`PLANE('',${d.placement(c, [0, 0, -1], x)})`));
  // Side, in (angle, height) parameters: bottom circle forward, up the seam, top circle back, down the seam.
  const fSide = face([oe(cb, true), oe(seam, true), oe(ct, false), oe(seam, false)], d.add(`CYLINDRICAL_SURFACE('',${d.placement(c, z, x)},${real(r)})`));
  return d.add(`MANIFOLD_SOLID_BREP(${str(s.name ?? "cylinder")},${d.add(`CLOSED_SHELL('',(${[fTop, fBottom, fSide].join(",")}))`)})`);
}

/**
 * One STEP file holding one product (`name`) made of the solids. `timestamp`
 * is fixed by the caller so fixture files are byte-for-byte reproducible.
 */
export function writeStep(name: string, solids: readonly Solid[], opts: { timestamp?: string } = {}): string {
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
  const items = solids.map((s) => (s.type === "box" ? box(d, s) : cylinder(d, s)));
  const rep = d.add(`ADVANCED_BREP_SHAPE_REPRESENTATION(${str(name)},(${[origin, ...items].join(",")}),${ctx})`);
  d.add(`SHAPE_DEFINITION_REPRESENTATION(${shape},${rep})`);
  const ts = opts.timestamp ?? "2026-11-24T00:00:00";
  return [
    "ISO-10303-21;",
    "HEADER;",
    "FILE_DESCRIPTION(('Niulang test fixture'),'2;1');",
    `FILE_NAME(${str(name + ".step")},${str(ts)},(''),(''),'niulang fixture writer (Niulang D0010)','','');`,
    "FILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }'));",
    "ENDSEC;",
    "DATA;",
    ...d.lines,
    "ENDSEC;",
    "END-ISO-10303-21;",
    "",
  ].join("\n");
}
