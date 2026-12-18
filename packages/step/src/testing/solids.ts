/**
 * A tiny STEP writer for tests (Niulang D0016): axis-aligned boxes and z-axis cylinders as exact B-rep
 * (planes, a cylindrical surface with a seam edge), one product, millimetres, AP214. Enough for test
 * enclosures and boards without a CAD tool on the machine. Not a general writer: batch 8's S1 builds the
 * real one in @niulang/core; this one only feeds @qixi/step's and the Niulang app's tests and dev fixture.
 *
 * Entity shapes from ISO 10303-42 (topology and geometry) as OpenCascade's STEP reader accepts them;
 * checked by reading the output back with occt-import-js (packages/step/src/step.test.ts).
 */
export type Solid =
  | { kind: "box"; min: [number, number, number]; max: [number, number, number] }
  | { kind: "cylinder"; center: [number, number]; radius: number; z: [number, number] };

type V3 = [number, number, number];

export function writeStep(name: string, solids: Solid[]): string {
  const lines: string[] = [];
  let n = 0;
  const e = (s: string) => {
    n += 1;
    lines.push(`#${n}=${s};`);
    return `#${n}`;
  };
  const f = (x: number) => {
    const s = (Math.abs(x) < 1e-12 ? 0 : x).toFixed(6);
    return s.replace(/0+$/, "").replace(/\.$/, ".");
  };
  const pt = (p: V3) => e(`CARTESIAN_POINT('',(${p.map(f).join(",")}))`);
  const dir = (d: V3) => e(`DIRECTION('',(${d.map(f).join(",")}))`);
  const axis = (origin: V3, z: V3, x: V3) => e(`AXIS2_PLACEMENT_3D('',${pt(origin)},${dir(z)},${dir(x)})`);
  const vertex = (p: V3) => e(`VERTEX_POINT('',${pt(p)})`);
  const line = (a: V3, b: V3) => {
    const d: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const len = Math.hypot(...d);
    const vec = e(`VECTOR('',${dir(d.map((c) => c / len) as V3)},${f(len)})`);
    return e(`LINE('',${pt(a)},${vec})`);
  };
  const edge = (v1: string, v2: string, curve: string) => e(`EDGE_CURVE('',${v1},${v2},${curve},.T.)`);
  const oriented = (ed: string, same: boolean) => e(`ORIENTED_EDGE('',*,*,${ed},${same ? ".T." : ".F."})`);
  const face = (loops: string[][], surface: string) => {
    const bounds = loops.map((l, i) => e(`${i === 0 ? "FACE_OUTER_BOUND" : "FACE_BOUND"}('',${e(`EDGE_LOOP('',(${l.join(",")}))`)},.T.)`));
    return e(`ADVANCED_FACE('',(${bounds.join(",")}),${surface},.T.)`);
  };

  const breps: string[] = [];
  for (const s of solids) {
    const faces: string[] = [];
    if (s.kind === "box") {
      const [x0, y0, z0] = s.min, [x1, y1, z1] = s.max;
      // Corners: bottom 0-3, top 4-7, counter-clockwise seen from +z.
      const c: V3[] = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]];
      const v = c.map(vertex);
      const edges = new Map<string, string>();
      const ed = (a: number, b: number) => {
        const k = a < b ? `${a}-${b}` : `${b}-${a}`;
        let x = edges.get(k);
        if (!x) {
          const [p, q] = a < b ? [a, b] : [b, a];
          x = edge(v[p]!, v[q]!, line(c[p]!, c[q]!));
          edges.set(k, x);
        }
        return { x, same: a < b };
      };
      // Each face's corners counter-clockwise seen from outside, with its outward normal and a direction in it.
      const quads: [number[], V3, V3][] = [
        [[0, 3, 2, 1], [0, 0, -1], [1, 0, 0]],
        [[4, 5, 6, 7], [0, 0, 1], [1, 0, 0]],
        [[0, 1, 5, 4], [0, -1, 0], [1, 0, 0]],
        [[1, 2, 6, 5], [1, 0, 0], [0, 1, 0]],
        [[2, 3, 7, 6], [0, 1, 0], [-1, 0, 0]],
        [[3, 0, 4, 7], [-1, 0, 0], [0, -1, 0]],
      ];
      for (const [q, normal, ref] of quads) {
        const loop = q.map((a, i) => {
          const { x, same } = ed(a, q[(i + 1) % 4]!);
          return oriented(x, same);
        });
        faces.push(face([loop], e(`PLANE('',${axis(c[q[0]!]!, normal, ref)})`)));
      }
    } else {
      const [cx, cy] = s.center, r = s.radius, [z0, z1] = s.z;
      const bottom: V3 = [cx + r, cy, z0], top: V3 = [cx + r, cy, z1];
      const vb = vertex(bottom), vt = vertex(top);
      const circle = (z: number) => e(`CIRCLE('',${axis([cx, cy, z], [0, 0, 1], [1, 0, 0])},${f(r)})`);
      const cb = edge(vb, vb, circle(z0)), ct = edge(vt, vt, circle(z1));
      const seam = edge(vb, vt, line(bottom, top));
      faces.push(face([[oriented(ct, true)]], e(`PLANE('',${axis([cx, cy, z1], [0, 0, 1], [1, 0, 0])})`)));
      faces.push(face([[oriented(cb, false)]], e(`PLANE('',${axis([cx, cy, z0], [0, 0, -1], [1, 0, 0])})`)));
      const side = e(`CYLINDRICAL_SURFACE('',${axis([cx, cy, z0], [0, 0, 1], [1, 0, 0])},${f(r)})`);
      faces.push(face([[oriented(cb, true), oriented(seam, true), oriented(ct, false), oriented(seam, false)]], side));
    }
    breps.push(e(`MANIFOLD_SOLID_BREP('',${e(`CLOSED_SHELL('',(${faces.join(",")}))`)})`));
  }

  const len = e("(LENGTH_UNIT()NAMED_UNIT(*)SI_UNIT(.MILLI.,.METRE.))");
  const ang = e("(NAMED_UNIT(*)PLANE_ANGLE_UNIT()SI_UNIT($,.RADIAN.))");
  const sol = e("(NAMED_UNIT(*)SI_UNIT($,.STERADIAN.)SOLID_ANGLE_UNIT())");
  const unc = e(`UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE(1.E-07),${len},'distance_accuracy_value','')`);
  const ctx = e(`(GEOMETRIC_REPRESENTATION_CONTEXT(3)GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT((${unc}))GLOBAL_UNIT_ASSIGNED_CONTEXT((${len},${ang},${sol}))REPRESENTATION_CONTEXT('',''))`);
  const brep = e(`ADVANCED_BREP_SHAPE_REPRESENTATION('${name}',(${breps.join(",")}),${ctx})`);
  // The product's shape is a plain SHAPE_REPRESENTATION related to the B-rep one, as CAD tools write it.
  const rep = e(`SHAPE_REPRESENTATION('${name}',(${axis([0, 0, 0], [0, 0, 1], [1, 0, 0])}),${ctx})`);
  e(`SHAPE_REPRESENTATION_RELATIONSHIP('','',${rep},${brep})`);
  const appCtx = e("APPLICATION_CONTEXT('automotive design')");
  e(`APPLICATION_PROTOCOL_DEFINITION('international standard','automotive_design',2000,${appCtx})`);
  const prodCtx = e(`PRODUCT_CONTEXT('',${appCtx},'mechanical')`);
  const product = e(`PRODUCT('${name}','${name}','',(${prodCtx}))`);
  const formation = e(`PRODUCT_DEFINITION_FORMATION('','',${product})`);
  const defCtx = e(`PRODUCT_DEFINITION_CONTEXT('part definition',${appCtx},'design')`);
  const def = e(`PRODUCT_DEFINITION('design','',${formation},${defCtx})`);
  const shape = e(`PRODUCT_DEFINITION_SHAPE('','',${def})`);
  e(`SHAPE_DEFINITION_REPRESENTATION(${shape},${rep})`);

  return [
    "ISO-10303-21;",
    "HEADER;",
    "FILE_DESCRIPTION(('Qixi test solids'),'2;1');",
    `FILE_NAME('${name}.step','2026-11-24T00:00:00',(''),(''),'qixi test writer','qixi','');`,
    "FILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }'));",
    "ENDSEC;",
    "DATA;",
    ...lines,
    "ENDSEC;",
    "END-ISO-10303-21;",
    "",
  ].join("\n");
}
