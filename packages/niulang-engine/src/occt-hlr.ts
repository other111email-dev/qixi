/**
 * Hidden-line removal for drawings (Niulang D0174, batch 20 item E): the engine's `hlr` message. Kept out of
 * occt-worker.ts so the worker only gains one `case` line; the worker passes its OCCT module and shapes in.
 *
 * Reimplemented after FreeCAD 1.1 TechDraw (src/Mod/TechDraw/App/GeometryObject.cpp,
 * `GeometryObject::projectShape`, read 2026-12-01; LGPL, read not copied): an exact `HLRBRep_Algo` with the
 * shape added with no isolines, an orthographic `HLRAlgo_Projector` built from the view's `gp_Ax2`
 * (`GeometryObject::getProjector`; the axis from the view's Direction and XDirection as
 * `DrawViewPart::getProjectionCS` builds it), `Update`, `Hide`, then `HLRBRep_HLRToShape`'s compounds:
 * visible sharp (`VCompound`), smooth (`Rg1LineVCompound`) and outline (`OutLineVCompound`), and with
 * `hidden` the same three hidden (`HCompound`, `Rg1LineHCompound`, `OutLineHCompound`); seams and isolines are
 * off, as TechDraw's defaults (SeamViz, IsoViz false). Each compound gets `BRepLib::BuildCurves3d`, as there.
 * Unlike TechDraw we don't centre or scale the shape first: the 2D coordinates are the model's (x = p·xDir,
 * y = p·(dir × xDir), mm), so a dimension's 3D points project with the same two dot products
 * (@niulang/core drawing.ts `viewPoint`); placing and scaling on the sheet is the caller's.
 *
 * The eye is on the +dir side (checked: a blind hole seen along +Z from the top is visible, from the bottom
 * hidden). HLR doesn't remove superimposed lines (OCCT's own warning): hidden lines under visible ones are
 * dropped here, for straight lines (the common case: a box's back edges).
 *
 * **Cuts** (Niulang 0245, batch 43 n3): a view's `cuts` take material away before the lines are made: per shape a
 * prism over the cut plane (a square past the shape, or the `inside` polygon) is cut off (`BRepAlgoAPI_Cut`), and
 * what the cut goes through is the plane's face common with the shape (`BRepAlgoAPI_Common`), less the part's own faces
 * in that plane (it only touches those). Checked against
 * FreeCAD 26.3.0's TechDraw sections and Part's own booleans by running them (drawing-techdraw.test.ts); TechDraw's
 * source wasn't at hand, so nothing here claims to follow it.
 */
import type { HlrCut, HlrCutFace, HlrLine, HlrParams, HlrResult, HlrView, HlrViewSpec, Vec3 } from "@niulang/core";

// biome-ignore lint/suspicious/noExplicitAny: the OCCT binding is untyped here on purpose (as occt-worker.ts)
type O = any;

type P2 = [number, number];
const r4 = (v: number) => Math.round(v * 1e4) / 1e4 || 0;

/** One compound's edges as 2D lines: a straight line's two ends, a circle or arc's centre and radius with its points, else sampled. */
function linesOf(oc: O, compound: O, kind: HlrLine["kind"], visible: boolean, out: HlrLine[]) {
  if (!compound || compound.IsNull()) return;
  oc.BRepLib.BuildCurves3d(compound);
  const E = oc.TopAbs_ShapeEnum;
  for (const ex = new oc.TopExp_Explorer(compound, E.TopAbs_EDGE, E.TopAbs_SHAPE); ex.More(); ex.Next()) {
    const c = new oc.BRepAdaptor_Curve(oc.TopoDS.Edge(ex.Current()));
    const t0 = c.FirstParameter(), t1 = c.LastParameter();
    const at = (t: number): P2 => {
      const p = c.Value(t);
      return [r4(p.X()), r4(p.Y())];
    };
    const ty = c.GetType();
    const T = oc.GeomAbs_CurveType;
    if (ty === T.GeomAbs_Line) {
      out.push({ kind, visible, pts: [at(t0), at(t1)] });
      continue;
    }
    if (ty === T.GeomAbs_Circle) {
      const circ = c.Circle();
      const loc = circ.Location();
      const full = Math.abs(t1 - t0 - 2 * Math.PI) < 1e-7;
      const n = Math.max(8, Math.ceil(((t1 - t0) / (2 * Math.PI)) * 64));
      out.push({ kind, visible, pts: Array.from({ length: n + 1 }, (_, i) => at(t0 + ((t1 - t0) * i) / n)), circle: { c: [r4(loc.X()), r4(loc.Y())], r: r4(circ.Radius()), ...(full ? { full: true } : {}) } });
      continue;
    }
    // Ellipses (a hole seen at an angle), B-splines: sampled finely enough to draw at 10:1.
    const n = 48;
    const pts = Array.from({ length: n + 1 }, (_, i) => at(t0 + ((t1 - t0) * i) / n));
    // A curve seen edge-on (a hole's rim from the side) projects to a straight line: kept as one, so a hidden one
    // under a visible line is dropped like any other (found against TechDraw, batch 22 item J, Niulang D0199).
    const flat = straight(pts);
    out.push({ kind, visible, pts: flat ?? pts });
  }
}

/** The two ends of a sampled curve whose points all lie on one straight line (within 1e-4 mm), else undefined. */
function straight(pts: P2[]): [P2, P2] | undefined {
  // The two points furthest apart along the curve's spread (a rim seen edge-on goes there and back).
  let a = pts[0]!, b = pts[0]!, best = 0;
  for (const p of pts) {
    const d = Math.hypot(p[0] - pts[0]![0], p[1] - pts[0]![1]);
    if (d > best) { best = d; b = p; }
  }
  best = 0;
  for (const p of pts) {
    const d = Math.hypot(p[0] - b[0], p[1] - b[1]);
    if (d > best) { best = d; a = p; }
  }
  if (best < 1e-6) return undefined;
  const dx = b[0] - a[0], dy = b[1] - a[1];
  for (const p of pts) if (Math.abs((p[0] - a[0]) * dy - (p[1] - a[1]) * dx) / best > 1e-4) return undefined;
  return [a, b];
}

/** Drop hidden straight lines that lie on a visible straight line (the same segment or inside it), and hidden circles under visible ones. */
function dropCovered(lines: HlrLine[]): HlrLine[] {
  const vis = lines.filter((l) => l.visible && l.pts.length === 2 && !l.circle);
  const on = (p: P2, a: P2, b: P2) => {
    const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy);
    if (L < 1e-9) return false;
    const cr = Math.abs((p[0] - a[0]) * dy - (p[1] - a[1]) * dx) / L;
    const t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (L * L);
    return cr < 1e-4 && t > -1e-6 && t < 1 + 1e-6;
  };
  // A hidden circle under a visible full circle of the same centre and radius (a through hole's far rim, seen along
  // its axis): dropped too (found against TechDraw, batch 22 item J, Niulang D0199).
  const rims = lines.filter((l) => l.visible && l.circle?.full).map((l) => l.circle!);
  const underRim = (l: HlrLine) => !!l.circle && rims.some((c) => Math.hypot(c.c[0] - l.circle!.c[0], c.c[1] - l.circle!.c[1]) < 1e-4 && Math.abs(c.r - l.circle!.r) < 1e-4);
  return lines.filter((l) => l.visible || (l.circle ? !underRim(l) : l.pts.length !== 2 || !vis.some((v) => on(l.pts[0]!, v.pts[0]!, v.pts[1]!) && on(l.pts[1]!, v.pts[0]!, v.pts[1]!))));
}

const vdot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const vcross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const vunit = (a: Vec3): Vec3 => {
  const l = Math.hypot(a[0], a[1], a[2]);
  if (!(l > 0)) throw new Error("a view's or a cut's direction can't be zero");
  return [a[0] / l, a[1] / l, a[2] / l];
};

/** The cut's face on its plane, and the prism over it that is taken away (out past the shape's box). */
function cutTool(oc: O, shape: O, c: HlrCut, v: HlrViewSpec): { face: O; prism: O } {
  const n = vunit(c.normal);
  const box = new oc.Bnd_Box();
  oc.BRepBndLib.Add(shape, box, false);
  const a = box.CornerMin(), b = box.CornerMax();
  const lo: Vec3 = [a.X(), a.Y(), a.Z()], hi: Vec3 = [b.X(), b.Y(), b.Z()];
  const mid: Vec3 = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2];
  const D = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) + 1;
  // How far the plane is under the shape's middle, and so how deep the prism must be to pass the whole shape.
  const w = vdot([mid[0] - c.origin[0], mid[1] - c.origin[1], mid[2] - c.origin[2]], n);
  let pts: Vec3[];
  if (c.inside) {
    if (c.inside.length < 3) throw new Error("a broken-out section needs an outline of at least three points");
    const x = vunit(v.xDir), y = vcross(vunit(v.dir), x);
    if (vdot(n, vunit(v.dir)) < 1 - 1e-9) throw new Error("a broken-out section is cut along the view's own direction");
    const k = vdot(c.origin, n);
    pts = c.inside.map(([p, q]) => [p * x[0] + q * y[0] + k * n[0], p * x[1] + q * y[1] + k * n[1], p * x[2] + q * y[2] + k * n[2]]);
  } else {
    const s: Vec3 = Math.abs(n[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
    const x = vunit(vcross(s, n)), y = vcross(n, x);
    const o: Vec3 = [mid[0] - w * n[0], mid[1] - w * n[1], mid[2] - w * n[2]];
    pts = ([[-D, -D], [D, -D], [D, D], [-D, D]] as P2[]).map(([p, q]) => [o[0] + p * x[0] + q * y[0], o[1] + p * x[1] + q * y[1], o[2] + p * x[2] + q * y[2]]);
  }
  const P = (p: Vec3) => new oc.gp_Pnt(p[0], p[1], p[2]);
  const mw = new oc.BRepBuilderAPI_MakeWire();
  for (let i = 0; i < pts.length; i++) mw.Add(new oc.BRepBuilderAPI_MakeEdge(P(pts[i]!), P(pts[(i + 1) % pts.length]!)).Edge());
  const face = new oc.BRepBuilderAPI_MakeFace(mw.Wire(), true).Face();
  const L = Math.max(w, 0) + D;
  return { face, prism: new oc.BRepPrimAPI_MakePrism(face, new oc.gp_Vec(n[0] * L, n[1] * L, n[2] * L), false, true).Shape() };
}

/** Each edge of the cut faces as a polyline in the view's 2D (sampled as `linesOf` samples lines). */
function faceEdges(oc: O, shape: O, v: HlrViewSpec): P2[][] {
  const x = vunit(v.xDir), y = vcross(vunit(v.dir), x);
  const E = oc.TopAbs_ShapeEnum, T = oc.GeomAbs_CurveType;
  const out: P2[][] = [];
  for (const ex = new oc.TopExp_Explorer(shape, E.TopAbs_EDGE, E.TopAbs_SHAPE); ex.More(); ex.Next()) {
    const c = new oc.BRepAdaptor_Curve(oc.TopoDS.Edge(ex.Current()));
    const t0 = c.FirstParameter(), t1 = c.LastParameter(), ty = c.GetType();
    const n = ty === T.GeomAbs_Line ? 1 : ty === T.GeomAbs_Circle ? Math.max(8, Math.ceil(((t1 - t0) / (2 * Math.PI)) * 64)) : 48;
    const pts: P2[] = [];
    for (let i = 0; i <= n; i++) {
      const p = c.Value(t0 + ((t1 - t0) * i) / n);
      const q: Vec3 = [p.X(), p.Y(), p.Z()];
      pts.push([r4(vdot(q, x)), r4(vdot(q, y))]);
    }
    out.push(pts);
  }
  return out;
}

const has = (oc: O, s: O, what: O) => new oc.TopExp_Explorer(s, what, oc.TopAbs_ShapeEnum.TopAbs_SHAPE).More() as boolean;

/**
 * The shape's own flat faces that lie in the cut's plane, in one compound; undefined when it has none. The plane touches
 * the part there and goes through nothing (material on one side only): a pocket's floor at the cut's depth, the face a
 * section runs along.
 */
function facesInPlane(oc: O, shape: O, c: HlrCut): O {
  const E = oc.TopAbs_ShapeEnum, n = vunit(c.normal);
  const b = new oc.TopoDS_Builder(), all = new oc.TopoDS_Compound();
  let some = false;
  for (const ex = new oc.TopExp_Explorer(shape, E.TopAbs_FACE, E.TopAbs_SHAPE); ex.More(); ex.Next()) {
    const ad = new oc.BRepAdaptor_Surface(oc.TopoDS.Face(ex.Current()), true);
    if (ad.GetType() !== oc.GeomAbs_SurfaceType.GeomAbs_Plane) continue;
    const pl = ad.Plane(), d = pl.Axis().Direction(), p = pl.Location();
    if (Math.abs(vdot([d.X(), d.Y(), d.Z()], n)) < 1 - 1e-9 || Math.abs(vdot([p.X() - c.origin[0], p.Y() - c.origin[1], p.Z() - c.origin[2]], n)) > 1e-5) continue;
    if (!some) b.MakeCompound(all);
    some = true;
    b.Add(all, ex.Current());
  }
  return some ? all : undefined;
}

/** The shapes with a view's cuts taken away, and the material each cut goes through. */
function cutShapes(oc: O, shapes: O[], v: HlrViewSpec): { shapes: O[]; faces: HlrCutFace[] } {
  const E = oc.TopAbs_ShapeEnum;
  const range = () => new oc.Message_ProgressRange();
  const kept: O[] = [];
  const found: { cut: number; shape: number; face: O }[] = [];
  shapes.forEach((s0, shape) => {
    let s = s0;
    const mine: { cut: number; shape: number; face: O }[] = [];
    v.cuts!.forEach((c, cut) => {
      if (!has(oc, s, E.TopAbs_FACE)) return;
      const t = cutTool(oc, s, c, v);
      const com = new oc.BRepAlgoAPI_Common(t.face, s, range());
      const rest = new oc.BRepAlgoAPI_Cut(s, t.prism, range());
      if (!com.IsDone() || !rest.IsDone()) throw new Error("the section couldn't be cut (OCCT's boolean failed)");
      // A later cut over an earlier one takes its face away too.
      for (const m of mine) m.face = new oc.BRepAlgoAPI_Cut(m.face, t.prism, range()).Shape();
      const touched = facesInPlane(oc, s0, c); // the part's own faces, not those an earlier cut at this depth made
      mine.push({ cut, shape, face: touched ? new oc.BRepAlgoAPI_Cut(com.Shape(), touched, range()).Shape() : com.Shape() });
      s = rest.Shape();
    });
    found.push(...mine);
    if (has(oc, s, E.TopAbs_FACE)) kept.push(s);
  });
  const faces: HlrCutFace[] = [];
  for (const f of found) {
    if (!has(oc, f.face, E.TopAbs_FACE)) continue;
    const g = new oc.GProp_GProps();
    oc.BRepGProp.SurfaceProperties(f.face, g, false, false);
    faces.push({ cut: f.cut, shape: f.shape, area: r4(g.Mass()), edges: faceEdges(oc, f.face, v) });
  }
  return { shapes: kept, faces };
}

/** The `hlr` message: each view of the shapes (one compound, so they hide each other). */
export function hlr(oc: O, shapes: O[], p: HlrParams): HlrResult {
  const t0 = performance.now();
  const together = (list: O[]): O => {
    if (list.length === 1) return list[0];
    const b = new oc.TopoDS_Builder();
    const c = new oc.TopoDS_Compound();
    b.MakeCompound(c);
    for (const s of list) b.Add(c, s);
    return c;
  };
  const whole = together(shapes);
  const views: HlrView[] = [];
  for (const v of p.views) {
    const cut = v.cuts?.length ? cutShapes(oc, shapes, v) : undefined;
    if (cut && !cut.shapes.length) { // the cut took everything away
      views.push({ id: v.id, lines: [], box: [[0, 0], [0, 0]], faces: cut.faces });
      continue;
    }
    const shape = cut ? together(cut.shapes) : whole;
    const algo = new oc.HLRBRep_Algo();
    algo.Add(shape, 0);
    const ax = new oc.gp_Ax2(new oc.gp_Pnt(0, 0, 0), new oc.gp_Dir(v.dir[0], v.dir[1], v.dir[2]), new oc.gp_Dir(v.xDir[0], v.xDir[1], v.xDir[2]));
    algo.Projector(new oc.HLRAlgo_Projector(ax));
    algo.Update();
    algo.Hide();
    const h = new oc.HLRBRep_HLRToShape(algo);
    const lines: HlrLine[] = [];
    linesOf(oc, h.VCompound(), "sharp", true, lines);
    if (p.smooth !== false) linesOf(oc, h.Rg1LineVCompound(), "smooth", true, lines);
    linesOf(oc, h.OutLineVCompound(), "outline", true, lines);
    if (p.hidden) {
      linesOf(oc, h.HCompound(), "sharp", false, lines);
      if (p.smooth !== false) linesOf(oc, h.Rg1LineHCompound(), "smooth", false, lines);
      linesOf(oc, h.OutLineHCompound(), "outline", false, lines);
    }
    const kept = dropCovered(lines);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const l of kept) for (const [x, y] of l.pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    views.push({ id: v.id, lines: kept, box: kept.length ? [[x0, y0], [x1, y1]] : [[0, 0], [0, 0]], ...(cut ? { faces: cut.faces } : {}) });
    h.delete?.();
    algo.delete?.();
  }
  return { views, ms: Math.round((performance.now() - t0) * 10) / 10 };
}
