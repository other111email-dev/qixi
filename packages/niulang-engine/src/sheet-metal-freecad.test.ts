/**
 * Batch 21 item G against FreeCAD 1.1.4's SheetMetal add-on (hard rule 5; Niulang D0184–D0186): the same parts built
 * with SheetMetal's own features and unfolded by its unfolder, compared on solid volume and box, and on the flat
 * pattern's size and area.
 *
 * FreeCAD side (headless, App only):
 *   - a base flange is `SheetMetalBaseCmd.SMBaseBend`; BendSide "Outside" puts the material outside an open sketch,
 *     as ours does;
 *   - an edge flange is `SheetMetalCmd.SMBendWall` on the plate's edge, BendType "Material Outside", LengthSpec
 *     "Outer Sharp";
 *   - the flat pattern is `SheetMetalUnfolder.getUnfold` (the classic unfolder, ANSI K-factor), from the base face.
 *
 * The add-on is shaise/FreeCAD_SheetMetal (LGPL-2.1), pinned at c505f5ea60f5e627bc3930ad846f7ba5a1edbb27
 * (2026-11-07). It lives in FreeCAD's user Mod folder (the Flatpak's `~/.var/app/org.freecad.FreeCAD/data/FreeCAD/v1-1/Mod/SheetMetal`),
 * not in this repo, and we only call it here, nothing is copied.
 *
 * Batch 22 item L (Niulang D0207–D0210) adds bend types (BendType Material Inside / Thickness Outside), hems
 * (`SheetMetalHem.SMHem`), a jog (two walls), and cut-outs made after the sheet (Part cuts of FreeCAD's wall; ours are
 * pockets, unfolded from the finished body). Where FreeCAD can't (a flat hem's or a hole-through-a-bend's flat pattern)
 * the solids are compared; where it differs on purpose (its auto-miter) its own numbers are checked against its way.
 *
 * Skips when FreeCAD or the add-on isn't installed.
 */
import { type BuildStep, type Engine, edgeFlange, flatPieces, hem, jog, parseSketch, type SheetModel, type Sketch, type Vec3 } from "@niulang/core";
import { JobRunner } from "@zhinu/server/jobs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freecadAvailable, freecadRun } from "./freecad-oracle.ts";
import { testEngine } from "./test-engine.ts";
import { base, flange, polyline, rect } from "./test-sheet.ts";

/** Does FreeCAD have the SheetMetal add-on? Asked once (one headless FreeCAD start). */
function sheetMetalAvailable(): boolean {
  if (!freecadAvailable()) return false;
  try {
    return freecadRun<{ ok: boolean }>(`import os, json
import SheetMetalCmd, SheetMetalBaseCmd, SheetMetalUnfolder
json.dump({"ok": True}, open(os.environ["NIULANG_ORACLE_OUT"], "w"))
`, 120_000).ok;
  } catch {
    return false;
  }
}

const FC_HEAD = `import os, json, FreeCAD as App, Part
import SheetMetalBaseCmd, SheetMetalCmd, SheetMetalUnfolder, SheetMetalHem
V = App.Vector
doc = App.newDocument("oracle")
def nearest(items, p):
    return 1 + min(range(len(items)), key=lambda i: items[i].CenterOfMass.distanceToPoint(p))
def sketch(name, pts, closed):
    sk = doc.addObject("Sketcher::SketchObject", name)
    n = len(pts) if closed else len(pts) - 1
    for i in range(n): sk.addGeometry(Part.LineSegment(V(*pts[i], 0), V(*pts[(i + 1) % len(pts)], 0)))
    doc.recompute()
    return sk
def base(sk, T, R, length=100):
    b = doc.addObject("Part::FeaturePython", "Base")
    SheetMetalBaseCmd.SMBaseBend(b, sk)
    b.Thickness = T; b.Radius = R; b.Length = length; b.BendSide = "Outside"
    doc.recompute()
    return b
def wall(on, edge_at, R, length, K, gap=0, relief="Rectangle", rw=0, rd=0, bend="Material Outside", spec="Outer Sharp", invert=False, more=()):
    w = doc.addObject("Part::FeaturePython", "Wall")
    SheetMetalCmd.SMBendWall(w, on, ["Edge%d" % nearest(on.Shape.Edges, p) for p in (edge_at, *more)])
    w.radius = R; w.length = length; w.LengthSpec = spec; w.BendType = bend; w.kfactor = K; w.invert = invert
    if gap:
        w.gap1 = gap; w.gap2 = gap; w.reliefType = relief; w.reliefw = rw; w.reliefd = rd
    doc.recompute()
    return w
def hem(on, edge_at, typ, width, opening, K):
    h = doc.addObject("Part::FeaturePython", "Hem")
    SheetMetalHem.SMHem(h, on, ["Edge%d" % nearest(on.Shape.Edges, edge_at)])
    h.HemType = typ; h.width = width; h.IncludeBend = True; h.opening = opening; h.kfactor = K
    doc.recompute()
    return h
def cut(obj, tools):
    tool = tools[0]
    for t in tools[1:]: tool = tool.fuse(t)
    c = doc.addObject("Part::Feature", "Cut"); c.Shape = obj.Shape.cut(tool); doc.recompute()
    return c
def solid(obj):
    s = obj.Shape; bb = s.BoundBox
    json.dump({"volume": s.Volume, "valid": s.isValid(), "bbox": [[bb.XMin, bb.YMin, bb.ZMin], [bb.XMax, bb.YMax, bb.ZMax]]}, open(os.environ["NIULANG_ORACLE_OUT"], "w"))
def done(obj, base_face_at, K, T):
    s = obj.Shape
    # The start face: the largest face through the point (after a cut, faces' centres move), else the nearest one.
    on = [i for i, f in enumerate(s.Faces) if f.distToShape(Part.Vertex(base_face_at))[0] < 1e-6]
    fi = 1 + max(on, key=lambda i: s.Faces[i].Area) if on else nearest(s.Faces, base_face_at)
    flat = SheetMetalUnfolder.getUnfold({1: K}, obj, "Face%d" % fi, "ansi")[0]
    fb = flat.BoundBox
    size = sorted([fb.XLength, fb.YLength, fb.ZLength])
    bb = s.BoundBox
    json.dump({"volume": s.Volume, "valid": s.isValid(), "bbox": [[bb.XMin, bb.YMin, bb.ZMin], [bb.XMax, bb.YMax, bb.ZMax]],
               "flatSize": [size[2], size[1]], "flatThickness": size[0], "flatArea": flat.Volume / T},
              open(os.environ["NIULANG_ORACLE_OUT"], "w"))
`;
type FC = { volume: number; valid: boolean; bbox: number[][]; flatSize?: [number, number]; flatThickness?: number; flatArea?: number };

const plate = () => base("bf", rect("plate", [0, 0], [50, 30]), { thickness: 2, radius: 2, kFactor: 0.4 });
const channel = () => base("ch", polyline("u", [[0, 40], [0, 0], [60, 0], [60, 40]]), { thickness: 2, radius: 1, kFactor: 0.4, length: 30 });
const PLATE_FC = `b = base(sketch("plate", [(0, 0), (50, 0), (50, 30), (0, 30)], True), 2, 2)\n`;
const CHANNEL_FC = `b = base(sketch("u", [(0, 40), (0, 0), (60, 0), (60, 40)], False), 2, 1, 30)\n`;

interface Case {
  name: string;
  ours: () => { steps: BuildStep[]; model: SheetModel; T: number };
  freecad: string;
  /** Where FreeCAD differs on purpose (batch 22 L): what FreeCAD's numbers are instead, from its own way (checked too). */
  differs?: { volume: number; flatArea?: number; why: string };
}
const c45 = Math.SQRT1_2;
const above = { origin: [0, 0, 30] as Vec3, normal: [0, 0, 1] as Vec3, xDir: [1, 0, 0] as Vec3 };
const circle = (id: string, plane: { origin: Vec3; normal: Vec3; xDir: Vec3 }, c: [number, number], r: number) => parseSketch({ id, title: id, plane, elements: [{ id: "c", type: "circle", center: c, radius: r }] });
const pocket = (id: string, sketch: Sketch): BuildStep => ({ id, op: "pocket", sketch, length: 0, type: "through-all" });
const sector = (R: number, T: number, deg: number) => (deg / 360) * Math.PI * ((R + T) ** 2 - R ** 2);

const CASES: Case[] = [
  {
    name: "the L-bracket: a 50 × 30 × 2 plate, a 20 mm flange (outer sharp) up from its x = 50 side, R 2, K 0.4",
    ours: () => {
      const b = plate();
      const f = flange(b.model, "fl", { edge: "ref-bf-side-b", length: 20 });
      return { steps: [b.step, f.step], model: f.model, T: 2 };
    },
    // The plate's top edge at x = 50: the wall rises from the top face (+z), as our "up".
    freecad: `${PLATE_FC}w = wall(b, V(50, 15, 2), 2, 20, 0.4)\ndone(w, V(25, 15, 2), 0.4, 2)\n`,
  },
  {
    name: "the U-channel: an open sketch 40 / 60 / 40 (inside faces), 30 long, T 2, R 1, K 0.4",
    ours: () => {
      const b = channel();
      return { steps: [b.step], model: b.model, T: 2 };
    },
    freecad: `${CHANNEL_FC}done(b, V(30, -1, 15), 0.4, 2)\n`,
  },
  {
    name: "the U-channel with an 8 mm lip (outer sharp) bent inward from its x = 60 free end",
    ours: () => {
      const b = channel();
      const lip = flange(b.model, "lip", { edge: "ref-ch-side-free1", length: 8, up: false });
      return { steps: [b.step, lip.step], model: lip.model, T: 2 };
    },
    // The free end's inner edge (x = 60, y = 40): the lip bends towards the inside of the U.
    freecad: `${CHANNEL_FC}w = wall(b, V(60, 40, 15), 1, 8, 0.4)\ndone(w, V(30, -1, 15), 0.4, 2)\n`,
  },
  {
    name: "the L-bracket's flange 5 mm short of both ends, square reliefs (width T, depth R + T)",
    ours: () => {
      const b = plate();
      const f = flange(b.model, "fl", { edge: "ref-bf-side-b", length: 20, gap1: 5, gap2: 5 });
      return { steps: [b.step, f.step], model: f.model, T: 2 };
    },
    freecad: `${PLATE_FC}w = wall(b, V(50, 15, 2), 2, 20, 0.4, gap=5, relief="Rectangle", rw=2, rd=4)\ndone(w, V(25, 15, 2), 0.4, 2)\n`,
  },
  {
    name: "the same with round reliefs",
    ours: () => {
      const b = plate();
      const f = flange(b.model, "fl", { edge: "ref-bf-side-b", length: 20, gap1: 5, gap2: 5, relief: "round" });
      return { steps: [b.step, f.step], model: f.model, T: 2 };
    },
    freecad: `${PLATE_FC}w = wall(b, V(50, 15, 2), 2, 20, 0.4, gap=5, relief="Round", rw=2, rd=4)\ndone(w, V(25, 15, 2), 0.4, 2)\n`,
  },
  // ── Batch 22 item L (Niulang D0207–D0210) ──
  ...(["inside", "thickness-outside"] as const).map((bendType): Case => ({
    name: `the L-bracket's flange with bend type ${bendType} (FreeCAD's "${bendType === "inside" ? "Material Inside" : "Thickness Outside"}")`,
    ours: () => {
      const b = plate();
      const f = edgeFlange(b.model, { id: "fl", edge: "ref-bf-side-b", length: 20, lengthSpec: "outer", angle: 90, up: true, gap1: 0, gap2: 0, relief: "rect", bendType });
      return { steps: [b.step, { id: "fl", op: "sheet", pieces: f.pieces }], model: f.model, T: 2 };
    },
    freecad: `${PLATE_FC}w = wall(b, V(50, 15, 2), 2, 20, 0.4, bend="${bendType === "inside" ? "Material Inside" : "Thickness Outside"}")\ndone(w, V(25, 15, 2), 0.4, 2)\n`,
  })),
  {
    name: "an open hem (opening 1, width 10 with its bend) on the plate's x = 50 side (FreeCAD's Hem, Open)",
    ours: () => {
      const b = plate();
      const h = hem(b.model, { id: "hm", edge: "ref-bf-side-b", hemType: "open", width: 10, opening: 1, includeBend: true, up: true, gap1: 0, gap2: 0, relief: "rect" });
      return { steps: [b.step, { id: "hm", op: "sheet", pieces: h.pieces }], model: h.model, T: 2 };
    },
    freecad: `${PLATE_FC}h = hem(b, V(50, 15, 2), "Open", 10, 1, 0.4)\ndone(h, V(25, 15, 2), 0.4, 2)\n`,
  },
  {
    name: "a flat hem (no radius): the solid only (FreeCAD's unfolder gives no flat pattern for a 0 mm bend)",
    ours: () => {
      const b = plate();
      const h = hem(b.model, { id: "hm", edge: "ref-bf-side-b", hemType: "flat", width: 10, opening: 1, includeBend: true, up: true, gap1: 0, gap2: 0, relief: "rect" });
      return { steps: [b.step, { id: "hm", op: "sheet", pieces: h.pieces }], model: h.model, T: 2 };
    },
    freecad: `${PLATE_FC}solid(hem(b, V(50, 15, 2), "Flat", 10, 0, 0.4))\n`,
  },
  {
    name: "a jog 10 mm up, 20 mm on (FreeCAD: a 4 mm wall, then a 20 mm wall on its outer tip edge, both straight-part lengths)",
    ours: () => {
      const b = plate();
      const j = jog(b.model, { id: "jg", edge: "ref-bf-side-b", offset: 10, length: 20, angle: 90, up: true, gap1: 0, gap2: 0, relief: "rect" });
      return { steps: [b.step, { id: "jg", op: "sheet", pieces: j.pieces }], model: j.model, T: 2 };
    },
    freecad: `${PLATE_FC}w1 = wall(b, V(50, 15, 2), 2, 4, 0.4, spec="Leg")\nw2 = wall(w1, V(54, 15, 8), 2, 20, 0.4, spec="Leg")\ndone(w2, V(25, 15, 2), 0.4, 2)\n`,
  },
  {
    name: "holes made after the sheet (D0207): Ø8 through the plate, Ø6 through the flange",
    ours: () => {
      const b = plate();
      const f = flange(b.model, "fl", { edge: "ref-bf-side-b", length: 20 });
      return { steps: [b.step, f.step, pocket("h1", circle("h1", above, [20, 15], 4)), pocket("h2", circle("h2", { origin: [60, 0, 0], normal: [1, 0, 0], xDir: [0, 1, 0] }, [25, 12], 3))], model: f.model, T: 2 };
    },
    freecad: `${PLATE_FC}w = wall(b, V(50, 15, 2), 2, 20, 0.4)\nc = cut(w, [Part.makeCylinder(4, 60, V(20, 15, -10)), Part.makeCylinder(3, 40, V(30, 25, 12), V(1, 0, 0))])\ndone(c, V(5, 5, 2), 0.4, 2)\n`,
  },
  {
    name: "a notch across the bend after the sheet (D0207): x 45–60, y 10–20, through all",
    ours: () => {
      const b = plate();
      const f = flange(b.model, "fl", { edge: "ref-bf-side-b", length: 20 });
      const slot = rect("slot", [45, 10], [60, 20]);
      return { steps: [b.step, f.step, pocket("s", { ...slot, plane: above })], model: f.model, T: 2 };
    },
    freecad: `${PLATE_FC}w = wall(b, V(50, 15, 2), 2, 20, 0.4)\nc = cut(w, [Part.makeBox(15, 10, 60, V(45, 10, -10))])\ndone(c, V(5, 5, 2), 0.4, 2)\n`,
  },
  {
    name: "a Ø4 hole drilled through the bend at 45°: the solid only (FreeCAD's unfolder stops: \"Sheet thickness invalid for this face\"; ours unfolds it, sheet-metal-more.test.ts)",
    ours: () => {
      const b = plate();
      const f = flange(b.model, "fl", { edge: "ref-bf-side-b", length: 20 });
      return { steps: [b.step, f.step, pocket("h", circle("dh", { origin: [50 + 10 * c45, 15, 4 - 10 * c45], normal: [c45, 0, -c45], xDir: [0, 1, 0] }, [0, 0], 2))], model: f.model, T: 2 };
    },
    freecad: `${PLATE_FC}import math\nk = math.sqrt(0.5)\nw = wall(b, V(50, 15, 2), 2, 20, 0.4)\nsolid(cut(w, [Part.makeCylinder(2, 30, V(50 + 20 * k, 15, 4 - 20 * k), V(-k, 0, k))]))\n`,
  },
  {
    name: "two flanges meeting at the plate's corner, mitred (D0209); FreeCAD's auto-miter differs on purpose",
    ours: () => {
      const b = plate();
      const g = edgeFlange(b.model, { id: "g", edge: "ref-bf-side-b", length: 20, lengthSpec: "outer", angle: 90, up: true, gap1: 0, gap2: 0, relief: "rect", mitre: true });
      const f = edgeFlange(g.model, { id: "f", edge: "ref-bf-side-c", length: 20, lengthSpec: "outer", angle: 90, up: true, gap1: 0, gap2: 0, relief: "rect", mitre: true });
      return { steps: [b.step, { id: "g", op: "sheet", pieces: g.pieces }, { id: "f", op: "sheet", pieces: f.pieces }], model: f.model, T: 2 };
    },
    // One FreeCAD wall on both top edges (AutoMiter on, minGap 0.2, miter angles 0).
    freecad: `${PLATE_FC}w = wall(b, V(50, 15, 2), 2, 20, 0.4, more=(V(25, 30, 2),))\ndone(w, V(25, 15, 2), 0.4, 2)\n`,
    // FreeCAD (miter angles 0) carries each wall on square-ended to 0.2 mm short of the other's inside face: 2 mm (R + T
    // − T − 0.2 = 1.8 mm) each, the outside corner left open. Ours meets on the 45° plane: 6 − 2·(0.2/√2) mm² more each
    // in section, 3 − 0.2/√2 mm more each on the mid-plane.
    differs: {
      volume: 50 * 30 * 2 + sector(2, 2, 90) * 80 + 16 * 80 * 2 + 2 * 16 * 2 * 1.8,
      flatArea: 1500 + (Math.PI / 2 * 2.8 + 16) * 80 + 2 * 16 * 1.8,
      why: "FreeCAD's auto-miter with miter angles 0 ends each wall square, 0.2 mm short of the other wall's inside face (the outside corner open); ours mitres on the 45° plane",
    },
  },
];

describe.skipIf(!sheetMetalAvailable())("batch 21 item G against FreeCAD 1.1.4's SheetMetal add-on", () => {
  const runner = new JobRunner();
  let e: Engine;
  beforeAll(() => {
    e = testEngine({ runner, name: "engine:sheet-metal-freecad" });
  });
  afterAll(() => e.close());
  for (const c of CASES) {
    it(c.name, async () => {
      const o = c.ours();
      const r = await e.call("build", { steps: o.steps });
      expect(r.steps.map((s) => `${s.feature}:${s.status}${s.error ? ` ${s.error}` : ""}`)).toEqual(o.steps.map((s) => `${s.id}:ok`));
      const p = flatPieces(o.model);
      // As the session unfolds it (D0207): read from the finished body.
      const fp = await e.call("flatPattern", { add: p.add, cut: p.cut, body: r.shape!, sections: p.sections });
      const size = [fp.bbox[1][0] - fp.bbox[0][0], fp.bbox[1][1] - fp.bbox[0][1]].sort((a, b) => b - a);
      const fc = freecadRun<FC>(FC_HEAD + c.freecad);
      console.log(`${c.name}: ours ${r.props!.volume.toFixed(4)} mm³, flat ${size.map((x) => x.toFixed(4)).join(" × ")} ${fp.area.toFixed(4)} mm²; FreeCAD ${fc.volume.toFixed(4)}${fc.flatSize ? `, ${fc.flatSize.map((x) => x.toFixed(4)).join(" × ")} ${fc.flatArea!.toFixed(4)}` : ", no flat pattern"}`);
      expect(fc.valid).toBe(true);
      r.props!.bbox.flat().forEach((v, i) => expect(v).toBeCloseTo(fc.bbox.flat()[i]!, 3));
      if (c.differs) {
        // FreeCAD's numbers are what its own way gives (so the difference is understood), ours aren't checked against them.
        expect(fc.volume, c.differs.why).toBeCloseTo(c.differs.volume, 3);
        if (c.differs.flatArea !== undefined) expect(fc.flatArea, c.differs.why).toBeCloseTo(c.differs.flatArea, 3);
      } else {
        expect(r.props!.volume).toBeCloseTo(fc.volume, 3);
        if (fc.flatSize) {
          expect(fc.flatThickness).toBeCloseTo(o.T, 6);
          expect(size[0]).toBeCloseTo(fc.flatSize[0], 3);
          expect(size[1]).toBeCloseTo(fc.flatSize[1], 3);
          expect(fp.area).toBeCloseTo(fc.flatArea!, 3);
        }
      }
      await e.call("release", { shapes: [r.shape!] });
    }, 300_000);
  }
});
