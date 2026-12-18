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
 */
import type { HlrLine, HlrParams, HlrResult, HlrView } from "@niulang/core";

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

/** The `hlr` message: each view of the shapes (one compound, so they hide each other). */
export function hlr(oc: O, shapes: O[], p: HlrParams): HlrResult {
  const t0 = performance.now();
  let shape = shapes[0];
  if (shapes.length > 1) {
    const b = new oc.BRep_Builder();
    shape = new oc.TopoDS_Compound();
    b.MakeCompound(shape);
    for (const s of shapes) b.Add(shape, s);
  }
  const views: HlrView[] = [];
  for (const v of p.views) {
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
    views.push({ id: v.id, lines: kept, box: kept.length ? [[x0, y0], [x1, y1]] : [[0, 0], [0, 0]] });
    h.delete?.();
    algo.delete?.();
  }
  return { views, ms: Math.round((performance.now() - t0) * 10) / 10 };
}
