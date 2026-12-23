/**
 * Drawings against FreeCAD 1.1.4's TechDraw (batch 22 item J, Niulang D0199; hard rule 5): the same part, as our
 * STEP, drawn by TechDraw's own `DrawViewPart` headless (freecadcmd: no GUI, the HLR runs synchronously) in the
 * same four views (Direction / XDirection from our VIEW_DIRS, scale 1, HardHidden and SmoothVisible on), against
 * our engine's `hlr` and @niulang/core's dimension drawing. Per view compared:
 *  - the view's extent (width × height),
 *  - visible lines: total length, the circles (radius, and centre from the view's corner),
 *  - hidden lines: total length, after dropping TechDraw's hidden lines that lie under visible ones (we drop
 *    those, D0174; TechDraw keeps both and draws the visible one on top),
 *  - dimensions: a width as TechDraw's DistanceX between the view's outermost vertices, and a hole's Ø as its
 *    Diameter dimension, against `drawDimension` on the same geometry.
 * Sections, details and a broken-out section (Niulang 0245) in a test of their own: TechDraw's DrawViewSection and
 * DrawViewDetail on the same part and planes, and for the broken-out section (TechDraw has none) FreeCAD's own cut
 * of the same prism drawn as a plain view; the cut material against Part's common of the shape and the plane.
 * The differences found are printed (and listed in docs/batch-22-reports/b22-drawings-cjk.md). Skips without FreeCAD.
 *
 * FITTED tolerances: our arcs and curves are polylines (64 segments a circle, 48 a curve), so lengths agree to
 * 0.2 %, not exactly; positions to 1e-3 mm.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { type AnchorGeom, drawDimension, type Engine, type HlrView, layout, parseSketch, rectangleSketch, resolveViews, VIEW_DIRS, type ViewKind, withDetails } from "@niulang/core";
import { JobRunner } from "@zhinu/server/jobs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freecadAvailable, freecadRun } from "./freecad-oracle.ts";
import { testEngine } from "./test-engine.ts";

type P = [number, number];
interface TdEdge { kind: "line" | "circle" | "other"; len: number; a: P; b: P; mid: P; pts: P[]; c?: P; r?: number; full?: boolean }
interface TdView { vis: TdEdge[]; hid: TdEdge[]; verts: P[]; dims: Record<string, number | string> }

const KINDS: ViewKind[] = ["front", "top", "right", "iso"];

/** The FreeCAD side: read the STEP, one DrawViewPart per view, edges and two dimensions out as JSON. */
const techdraw = (stepPath: string, tplPath: string, dimsWanted: Record<string, { width?: boolean; diameterR?: number }>) => `import os, json, math, FreeCAD as App, Part, TechDraw
V = App.Vector
doc = App.newDocument("td")
f = doc.addObject("Part::Feature", "P"); f.Shape = Part.read(${JSON.stringify(stepPath)})
page = doc.addObject("TechDraw::DrawPage", "Page")
tp = doc.addObject("TechDraw::DrawSVGTemplate", "Template"); tp.Template = ${JSON.stringify(tplPath)}; page.Template = tp
dirs = json.loads(${JSON.stringify(JSON.stringify(Object.fromEntries(KINDS.map((k) => [k, { dir: VIEW_DIRS[k].dir, x: VIEW_DIRS[k].xDir }]))))})
want = json.loads(${JSON.stringify(JSON.stringify(dimsWanted))})
def pt(v): return [round(v.x, 6), round(v.y, 6)]
def edge(e):
    c = e.Curve
    a, b = e.Vertexes[0].Point, e.Vertexes[-1].Point
    m = e.valueAt((e.FirstParameter + e.LastParameter) / 2)
    o = {"kind": "other", "len": e.Length, "a": pt(a), "b": pt(b), "mid": pt(m), "pts": [pt(q) for q in e.discretize(Number=97)]}
    n = c.__class__.__name__
    if n in ("Line", "LineSegment"): o["kind"] = "line"
    elif n == "Circle":
        o["kind"] = "circle"; o["c"] = pt(c.Center); o["r"] = c.Radius; o["full"] = e.isClosed()
    return o
out = {}
for k, d in dirs.items():
    v = doc.addObject("TechDraw::DrawViewPart", "View_" + k); page.addView(v)
    v.Source = [f]; v.Direction = V(*d["dir"]); v.XDirection = V(*d["x"]); v.Scale = 1
    v.HardHidden = True; v.SmoothVisible = True; v.SmoothHidden = True
    doc.recompute()
    vis = v.getVisibleEdges(); hid = v.getHiddenEdges(); verts = v.getVisibleVertexes()
    r = {"vis": [edge(e) for e in vis], "hid": [edge(e) for e in hid], "verts": [pt(p) for p in verts], "dims": {}}
    w = want.get(k, {})
    if w.get("width") and verts:
        xs = [p.x for p in verts]
        i, j = xs.index(min(xs)), xs.index(max(xs))
        dm = doc.addObject("TechDraw::DrawViewDimension", "W_" + k); dm.Type = "DistanceX"; page.addView(dm)
        dm.References2D = [(v, "Vertex%d" % i), (v, "Vertex%d" % j)]
        doc.recompute(); r["dims"]["width"] = dm.getRawValue()
    if w.get("diameterR"):
        idx = [n for n, e in enumerate(vis) if e.Curve.__class__.__name__ == "Circle" and abs(e.Curve.Radius - w["diameterR"]) < 1e-6]
        if idx:
            dm = doc.addObject("TechDraw::DrawViewDimension", "D_" + k); dm.Type = "Diameter"; page.addView(dm)
            dm.References2D = [(v, "Edge%d" % idx[0])]
            doc.recompute(); r["dims"]["diameter"] = dm.getRawValue()
        else: r["dims"]["diameter"] = "no circle of that radius"
    out[k] = r
json.dump(out, open(os.environ["NIULANG_ORACLE_OUT"], "w"))
`;

const len = (pts: P[]) => pts.slice(1).reduce((s, p, i) => s + Math.hypot(p[0] - pts[i]![0], p[1] - pts[i]![1]), 0);
const bboxOf = (ps: P[]): [P, P] => [[Math.min(...ps.map((p) => p[0])), Math.min(...ps.map((p) => p[1]))], [Math.max(...ps.map((p) => p[0])), Math.max(...ps.map((p) => p[1]))]];

/** One drawn edge, either side: its points, and the circle it is on when it is one. */
interface Ink { pts: P[]; circle?: { c: P; r: number } }

/**
 * The length drawn dashed: hidden edges, less what lies under a visible edge, coincident hidden edges counted once.
 * TechDraw keeps hidden edges under visible ones and may draw two hidden edges on top of each other; we drop the
 * hidden edges a visible one covers (D0174) and keep partial overlaps. Measured the same way on both sides, the
 * two say how much ink is dashed on the sheet. Straight edges by intervals on their carrier line; circles and arcs
 * are under a visible circle of the same centre and radius; other curves by their samples.
 */
function dashedInk(vis: Ink[], hid: Ink[]): number {
  const straight = (e: Ink): [P, P] | undefined => {
    const a = e.pts[0]!, b = e.pts[e.pts.length - 1]!;
    if (e.circle) return undefined;
    let far = b, d = 0;
    for (const p of e.pts) { const x = Math.hypot(p[0] - a[0], p[1] - a[1]); if (x > d) { d = x; far = p; } }
    if (d < 1e-9) return undefined;
    return e.pts.every((p) => Math.abs((p[0] - a[0]) * (far[1] - a[1]) - (p[1] - a[1]) * (far[0] - a[0])) / d < 1e-4) ? [a, far] : undefined;
  };
  // A carrier line: direction angle in [0, π) and signed offset; intervals along it.
  const carrier = ([a, b]: [P, P]) => {
    let ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
    if (ang < 0) ang += Math.PI;
    if (ang >= Math.PI - 1e-9) ang -= Math.PI;
    const u: P = [Math.cos(ang), Math.sin(ang)];
    const off = -a[0] * u[1] + a[1] * u[0];
    const t1 = a[0] * u[0] + a[1] * u[1], t2 = b[0] * u[0] + b[1] * u[1];
    return { ang, off, iv: [Math.min(t1, t2), Math.max(t1, t2)] as P };
  };
  const same = (x: { ang: number; off: number }, y: { ang: number; off: number }) => Math.abs(x.ang - y.ang) < 1e-6 && Math.abs(x.off - y.off) < 1e-4;
  const union = (ivs: P[]): P[] => {
    const s = [...ivs].sort((p, q) => p[0] - q[0]);
    const out: P[] = [];
    for (const iv of s) { const last = out[out.length - 1]; if (last && iv[0] <= last[1] + 1e-6) last[1] = Math.max(last[1], iv[1]); else out.push([...iv] as P); }
    return out;
  };
  const visLines = vis.map(straight).filter((x): x is [P, P] => !!x).map(carrier);
  const groups: { ang: number; off: number; ivs: P[] }[] = [];
  let curves = 0;
  const visCircles = vis.filter((e) => e.circle).map((e) => e.circle!);
  const visPts = vis.filter((e) => !straight(e)).flatMap((e) => e.pts);
  for (const e of hid) {
    const s = straight(e);
    if (s) {
      const c = carrier(s);
      const g = groups.find((x) => same(x, c));
      if (g) g.ivs.push(c.iv); else groups.push({ ang: c.ang, off: c.off, ivs: [c.iv] });
      continue;
    }
    if (e.circle && visCircles.some((v) => Math.hypot(v.c[0] - e.circle!.c[0], v.c[1] - e.circle!.c[1]) < 1e-4 && Math.abs(v.r - e.circle!.r) < 1e-4)) continue;
    if (!e.circle && e.pts.every((p) => visPts.some((q) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 2e-2))) continue;
    curves += len(e.pts);
  }
  let total = curves;
  for (const g of groups) {
    const cover = union(visLines.filter((v) => same(v, g)).map((v) => v.iv));
    for (const [t0, t1] of union(g.ivs)) {
      let L = t1 - t0;
      for (const [c0, c1] of cover) L -= Math.max(0, Math.min(t1, c1) - Math.max(t0, c0));
      total += Math.max(0, L);
    }
  }
  return total;
}

/** Our view in the same terms as TechDraw's. */
function ours(v: HlrView) {
  const vis = v.lines.filter((l) => l.visible), hid = v.lines.filter((l) => !l.visible);
  const box = bboxOf(vis.flatMap((l) => l.pts));
  const ink = (l: (typeof v.lines)[number]): Ink => ({ pts: l.pts, ...(l.circle ? { circle: { c: l.circle.c, r: l.circle.r } } : {}) });
  return {
    box,
    visLen: vis.reduce((s, l) => s + len(l.pts), 0),
    hidLen: hid.reduce((s, l) => s + len(l.pts), 0),
    dashed: dashedInk(vis.map(ink), hid.map(ink)),
    circles: vis.filter((l) => l.circle).map((l) => ({ r: l.circle!.r, c: [l.circle!.c[0] - box[0][0], l.circle!.c[1] - box[0][1]] as P, full: !!l.circle!.full })),
  };
}

/** TechDraw's view in our terms: its y is the page's (down), so it is flipped to ours (up) first. */
function theirs(t: TdView) {
  const fy = (p: P): P => [p[0], -p[1]];
  const ink = (e: TdEdge): Ink => ({ pts: e.kind === "line" ? [fy(e.a), fy(e.b)] : e.pts.map(fy), ...(e.kind === "circle" ? { circle: { c: fy(e.c!), r: e.r! } } : {}) });
  const vis = t.vis.map(ink), hid = t.hid.map(ink);
  const box = bboxOf(vis.flatMap((e) => e.pts));
  return {
    box,
    visLen: t.vis.reduce((s, e) => s + e.len, 0),
    hidLen: t.hid.reduce((s, e) => s + e.len, 0),
    dashed: dashedInk(vis, hid),
    circles: t.vis.filter((e) => e.kind === "circle").map((e) => ({ r: e.r!, c: [fy(e.c!)[0] - box[0][0], fy(e.c!)[1] - box[0][1]] as P, full: !!e.full })),
  };
}

describe.skipIf(!freecadAvailable())("drawings against FreeCAD 1.1.4 TechDraw", () => {
  const runner = new JobRunner();
  let e: Engine;
  beforeAll(() => { e = testEngine({ runner, name: "engine:drawing-techdraw" }); });
  afterAll(() => e.close());

  const plate = () => {
    const top = { origin: [0, 0, 10] as [number, number, number], normal: [0, 0, 1] as [number, number, number], xDir: [1, 0, 0] as [number, number, number] };
    return [
      { id: "p", op: "pad" as const, sketch: rectangleSketch({ id: "plate", width: 40, height: 30, at: [0, 0] }), length: 10 },
      { id: "h", op: "pocket" as const, sketch: parseSketch({ id: "hole", plane: top, elements: [{ id: "o", type: "circle", center: [10, 15], radius: 4 }] }), length: 0, type: "through-all" as const },
      { id: "b", op: "pad" as const, sketch: parseSketch({ id: "boss", plane: top, elements: [{ id: "o", type: "circle", center: [28, 15], radius: 6 }] }), length: 6 },
    ];
  };

  const CASES: { name: string; shape: () => Promise<string>; dims: Record<string, { width?: boolean; diameterR?: number }>; hole?: { at: [number, number, number]; r: number } }[] = [
    {
      name: "a 40 × 30 × 10 plate with a Ø8 hole through and a Ø12 boss",
      shape: async () => {
        const r = await e.call("build", { steps: plate() });
        expect(r.steps.map((s) => s.status)).toEqual(["ok", "ok", "ok"]);
        return r.shape!;
      },
      dims: { front: { width: true }, top: { width: true, diameterR: 4 }, right: { width: true } },
      hole: { at: [10, 15, 10], r: 4 },
    },
    {
      name: "Ben's cube pyramid (an imported STEP, fixtures/niulang/cube-pyramid-line)",
      shape: async () => (await e.call("load", { step: readFileSync(new URL("../../../fixtures/niulang/cube-pyramid-line/cube-pyramid-body.step", import.meta.url), "utf8") })).shape,
      dims: { front: { width: true }, top: { width: true }, right: { width: true } },
    },
  ];

  for (const c of CASES) {
    it(c.name, async () => {
      const shape = await c.shape();
      const step = (await e.call("exportStep", { shape })).step;
      const views = (await e.call("hlr", { shapes: [shape], views: KINDS.map((k) => ({ id: k, dir: VIEW_DIRS[k].dir, xDir: VIEW_DIRS[k].xDir })), hidden: true })).views;
      const dir = join(homedir(), ".cache", "niulang", "freecad-oracle", "techdraw");
      mkdirSync(dir, { recursive: true });
      const stepPath = join(dir, "part.step"), tplPath = join(dir, "template.svg");
      writeFileSync(stepPath, step);
      // TechDraw wants a template on the page; a blank A4 one is enough headless.
      writeFileSync(tplPath, `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="297mm" height="210mm" viewBox="0 0 297 210"></svg>\n`);
      // The script is kept beside the part, to run by hand when FreeCAD says no.
      const script = techdraw(stepPath, tplPath, c.dims);
      writeFileSync(join(dir, "techdraw.py"), script);
      const td = freecadRun<Record<string, TdView>>(script, 240_000);
      const diffs: string[] = [];
      for (const k of KINDS) {
        const o = ours(views.find((v) => v.id === k)!), t = theirs(td[k]!);
        const ow = o.box[1][0] - o.box[0][0], oh = o.box[1][1] - o.box[0][1], tw = t.box[1][0] - t.box[0][0], th = t.box[1][1] - t.box[0][1];
        console.log(`${c.name} · ${k}: extent ours ${ow.toFixed(4)} × ${oh.toFixed(4)}, TechDraw ${tw.toFixed(4)} × ${th.toFixed(4)}; visible ours ${o.visLen.toFixed(3)} TechDraw ${t.visLen.toFixed(3)}; hidden edges ours ${o.hidLen.toFixed(3)} TechDraw ${t.hidLen.toFixed(3)}, dashed ink ours ${o.dashed.toFixed(3)} TechDraw ${t.dashed.toFixed(3)}; circles ours ${o.circles.length} TechDraw ${t.circles.length}`);
        if (process.env.TD_DEBUG) {
          const v = views.find((x) => x.id === k)!;
          console.log("OURS hidden", JSON.stringify(v.lines.filter((l) => !l.visible).map((l) => [l.kind, l.pts.length > 2 ? `${l.pts.length}pts len ${len(l.pts).toFixed(3)}` : l.pts])));
          console.log("OURS visible", JSON.stringify(v.lines.filter((l) => l.visible).map((l) => [l.kind, l.pts.length > 2 ? `${l.pts.length}pts len ${len(l.pts).toFixed(3)}` : l.pts])));
          console.log("TD hidden", JSON.stringify(td[k]!.hid.map((x) => [x.kind, x.a, x.b, +x.len.toFixed(3)])));
          console.log("TD visible", JSON.stringify(td[k]!.vis.map((x) => [x.kind, x.a, x.b, +x.len.toFixed(3)])));
        }
        // Curves are sampled on both sides (an ellipse in the isometric): its extremes agree to the samples' sag.
        const tol = k === "iso" ? 0.05 : 1e-3;
        expect(Math.abs(ow - tw)).toBeLessThan(tol);
        expect(Math.abs(oh - th)).toBeLessThan(tol);
        expect(Math.abs(o.visLen - t.visLen) / t.visLen).toBeLessThan(2e-3);
        if (Math.abs(o.hidLen - t.hidLen) > 1e-3) diffs.push(`${k}: hidden edges ours ${o.hidLen.toFixed(3)} mm, TechDraw ${t.hidLen.toFixed(3)} mm (TechDraw keeps the ones under visible lines)`);
        if (t.dashed > 0 || o.dashed > 0) {
          const rel = Math.abs(o.dashed - t.dashed) / Math.max(t.dashed, o.dashed);
          expect(rel).toBeLessThan(2e-3);
        }
        // The same circles at the same places (from the view's corner: TechDraw centres the view, we don't).
        const key = (x: { r: number; c: P }) => `${x.r.toFixed(3)}@${x.c[0].toFixed(3)},${x.c[1].toFixed(3)}`;
        expect(o.circles.map(key).sort()).toEqual(t.circles.map(key).sort());
        // Dimensions: ours by drawDimension on the same geometry.
        const w = c.dims[k];
        if (w) {
          const L = layout({ sheet: "A4", projection: "third", views: [{ id: k, kind: k }] }, { [k]: views.find((v) => v.id === k)!.box });
          const pv = L.views[0]!;
          if (w.width) {
            // The view's outermost points, back in 3D on the view plane (x along xDir).
            const X = VIEW_DIRS[k].xDir;
            const at = (x: number): AnchorGeom => ({ kind: "point", at: [X[0] * x, X[1] * x, X[2] * x], name: `x=${x}` });
            const geo: Record<string, AnchorGeom> = { left: at(o.box[0][0]), right: at(o.box[1][0]) };
            const rr = drawDimension({ id: "w", type: "linear", view: k, a: { ref: "left" }, b: { ref: "right" }, orient: "horizontal" }, pv, L.scale, (a) => geo[(a as { ref: string }).ref]!, 0);
            console.log(`  ${k} width: ours ${rr.answer.text}, TechDraw ${td[k]!.dims.width}`);
            expect(rr.answer.state).toBe("ok");
            expect(rr.answer.value!).toBeCloseTo(Number(td[k]!.dims.width), 4);
          }
          if (w.diameterR && c.hole) {
            const g: AnchorGeom = { kind: "axis", origin: c.hole.at, dir: [0, 0, 1], radius: c.hole.r, name: "hole" };
            const rr = drawDimension({ id: "d", type: "diameter", view: k, a: { ref: "hole" } }, pv, L.scale, () => g, 0);
            console.log(`  ${k} hole: ours ${rr.answer.text}, TechDraw Ø${td[k]!.dims.diameter}`);
            expect(rr.answer.value!).toBeCloseTo(Number(td[k]!.dims.diameter), 6);
          }
        }
      }
      if (diffs.length) console.log(`differences: ${diffs.join("; ")}`);
      await e.call("release", { shapes: [shape] });
    }, 400_000);
  }

  it("a section, a detail and a broken-out section (Niulang 0245)", async () => {
    const shape = (await e.call("build", { steps: plate() })).shape!;
    const step = (await e.call("exportStep", { shape })).step;
    const dir = join(homedir(), ".cache", "niulang", "freecad-oracle", "techdraw");
    mkdirSync(dir, { recursive: true });
    const stepPath = join(dir, "cuts.step"), tplPath = join(dir, "template.svg");
    writeFileSync(stepPath, step);
    writeFileSync(tplPath, `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="297mm" height="210mm" viewBox="0 0 297 210"></svg>\n`);
    // Our side: made as the drawing makes them, from refs, through @niulang/core.
    const hole: AnchorGeom = { kind: "axis", origin: [10, 15, 5], dir: [0, 0, 1], radius: 4, name: "Hole" };
    const boss: AnchorGeom = { kind: "axis", origin: [28, 15, 13], dir: [0, 0, 1], radius: 6, name: "Boss" };
    const inside: P[] = [[20, 2], [36, 2], [36, 12], [20, 12]];
    const R = resolveViews({ views: [
      { id: "top", kind: "top" },
      { id: "front", kind: "front", breakouts: [{ id: "b1", outline: inside, to: { ref: "boss" } }] },
      { id: "level", kind: "section", of: "top", letter: "A", section: { through: { ref: "hole" }, line: "horizontal" } },
      { id: "upright", kind: "section", of: "top", letter: "B", section: { through: { ref: "hole" } } },
      { id: "both", kind: "section", of: "top", letter: "C", section: { through: { ref: "hole" }, to: { point: [28, 5, 0] } } },
      { id: "det", kind: "detail", of: "top", letter: "D", detail: { around: { point: [14, 15, 0] }, radius: 3 } },
    ] }, (a) => ("point" in a ? { kind: "point", at: a.point, name: "p" } : a.ref === "hole" ? hole : boss));
    const ids = ["top", "front", "level", "upright", "both"];
    const got = (await e.call("hlr", { shapes: [shape], views: ids.map((id) => ({ id, ...R[id]!.frame, cuts: R[id]!.cuts })), hidden: false })).views;
    const views = withDetails(R, Object.fromEntries(got.map((v) => [v.id, v])));

    const sections = ["level", "upright", "both"].map((id) => ({ id, n: R[id]!.frame.dir, x: R[id]!.frame.xDir, o: R[id]!.cuts[0]!.origin }));
    const script = `import os, json, FreeCAD as App, Part, TechDraw
V = App.Vector
doc = App.newDocument("td")
f = doc.addObject("Part::Feature", "P"); f.Shape = Part.read(${JSON.stringify(stepPath)})
page = doc.addObject("TechDraw::DrawPage", "Page")
tp = doc.addObject("TechDraw::DrawSVGTemplate", "Template"); tp.Template = ${JSON.stringify(tplPath)}; page.Template = tp
def pt(v): return [round(v.x, 6), round(v.y, 6)]
def edges(v):
    out = []
    for e in v.getVisibleEdges():
        o = {"kind": "other", "len": e.Length, "a": pt(e.Vertexes[0].Point), "b": pt(e.Vertexes[-1].Point), "mid": pt(e.valueAt((e.FirstParameter + e.LastParameter) / 2)), "pts": [pt(q) for q in e.discretize(Number=97)]}
        n = e.Curve.__class__.__name__
        if n in ("Line", "LineSegment"): o["kind"] = "line"
        elif n == "Circle": o["kind"] = "circle"; o["c"] = pt(e.Curve.Center); o["r"] = e.Curve.Radius; o["full"] = e.isClosed()
        out.append(o)
    return {"vis": out, "hid": [], "verts": [], "dims": {}}
def view(t, name, src, d, x):
    v = doc.addObject(t, name); page.addView(v); v.Source = [src]; v.Direction = V(*d); v.XDirection = V(*x); v.Scale = 1; v.SmoothVisible = True
    return v
out, area = {}, {}
base = view("TechDraw::DrawViewPart", "Top", f, (0, 0, 1), (1, 0, 0)); doc.recompute(); out["top"] = edges(base)
for s in json.loads(${JSON.stringify(JSON.stringify(sections))}):
    v = view("TechDraw::DrawViewSection", "S_" + s["id"], f, s["n"], s["x"]); v.BaseView = base
    v.SectionNormal = V(*s["n"]); v.SectionOrigin = V(*s["o"]); v.SectionSymbol = "A"; doc.recompute(); out[s["id"]] = edges(v)
    n = V(*s["n"]); c = f.Shape.BoundBox.Center; pl = Part.makePlane(200, 200, V(0, 0, 0), n)
    pl.translate(c - n * ((c - V(*s["o"])).dot(n)) - pl.CenterOfMass); area[s["id"]] = f.Shape.common(pl).Area
det = view("TechDraw::DrawViewDetail", "Det", f, (0, 0, 1), (1, 0, 0)); det.BaseView = base; det.Radius = 3
c = f.Shape.BoundBox.Center; det.AnchorPoint = V(14 - c.x, 15 - c.y, 0); doc.recompute(); out["det"] = edges(det)
q = json.loads(${JSON.stringify(JSON.stringify(inside))}); p = [V(a, -50, b) for a, b in q]; p.append(p[0])
tool = Part.Face(Part.makePolygon(p)).extrude(V(0, 65, 0))
g = doc.addObject("Part::Feature", "G"); g.Shape = f.Shape.cut(tool)
bv = view("TechDraw::DrawViewPart", "Out2", g, (0, -1, 0), (1, 0, 0)); doc.recompute(); out["front"] = edges(bv)
floor = Part.Face(Part.makePolygon([V(a.x, 15, a.z) for a in p])); area["front"] = f.Shape.common(floor).Area
json.dump({"views": out, "area": area}, open(os.environ["NIULANG_ORACLE_OUT"], "w"))
os.sys.stdout.flush(); os._exit(0)
`;
    writeFileSync(join(dir, "cuts.py"), script);
    const td = freecadRun<{ views: Record<string, TdView>; area: Record<string, number> }>(script, 240_000);
    for (const id of ["level", "upright", "both", "front"]) {
      const o = ours(views[id]!), t = theirs(td.views[id]!);
      const size = (b: [P, P]) => [b[1][0] - b[0][0], b[1][1] - b[0][1]] as P;
      const [ow, oh] = size(o.box), [tw, th] = size(t.box);
      const mine = views[id]!.faces!.reduce((s, f) => s + f.area, 0);
      console.log(`cuts · ${id}: extent ours ${ow.toFixed(4)} × ${oh.toFixed(4)}, TechDraw ${tw.toFixed(4)} × ${th.toFixed(4)}; visible ours ${o.visLen.toFixed(3)} TechDraw ${t.visLen.toFixed(3)}; cut material ours ${mine.toFixed(4)} FreeCAD ${td.area[id]!.toFixed(4)} mm²`);
      expect(Math.abs(ow - tw)).toBeLessThan(1e-3);
      expect(Math.abs(oh - th)).toBeLessThan(1e-3);
      expect(Math.abs(o.visLen - t.visLen) / t.visLen).toBeLessThan(2e-3);
      expect(mine).toBeCloseTo(td.area[id]!, 3);
    }
    // The detail: the hole's rim inside the circle. TechDraw cuts with a slightly larger tool and shows its rim too, so
    // the arc is compared by its circle, and its length to within what that larger tool shows.
    const arc = views.det!.lines.filter((l) => l.circle && Math.abs(l.circle.r - 4) < 1e-6);
    const arcs = td.views.det!.vis.filter((x) => x.kind === "circle" && Math.abs(x.r! - 4) < 1e-6);
    const ol = arc.reduce((s, l) => s + len(l.pts), 0), tl = arcs.reduce((s, x) => s + x.len, 0);
    console.log(`cuts · detail: the hole's arc ours ${ol.toFixed(3)}, TechDraw ${tl.toFixed(3)}; TechDraw's edges ${td.views.det!.vis.map((x) => `${x.kind} ${x.r?.toFixed(3) ?? ""} ${x.len.toFixed(3)}`).join("; ")}`);
    expect(ol).toBeCloseTo(4 * 4 * Math.asin(3 / 8), 1);
    expect(Math.abs(ol - tl) / tl).toBeLessThan(0.03);
    await e.call("release", { shapes: [shape] });
  }, 400_000);
});
