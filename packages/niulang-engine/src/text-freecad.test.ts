/**
 * Sketch text and ellipses (Niulang D0160, D0162) against FreeCAD 1.1.4 headless (hard rule 5): the bundled font's
 * "Niulang" as FreeCAD's Draft ShapeString (same .ttf, Size 8, ScaleToSize, bottom-left) extruded 1 mm, against our
 * text padded 1 mm; an ellipse padded against FreeCAD's sketch ellipse padded. Skips when FreeCAD isn't installed.
 *
 * FITTED tolerance for text: FreeCAD reads glyphs through FreeType at a fixed character size (FT2FC.cpp), in 26.6
 * fixed point, so its outlines differ from the font's own units by up to ~0.2 %; ours are the font units, exactly.
 * Same font, same letters, same layout: within 0.5 % in volume, the same faces, the same place within 0.1 mm.
 */
import { copyFileSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { editSketch, type Engine, newSketch, parseSketch, profileOf, readFont, rectangleSketch } from "@niulang/core";
import { readFileSync } from "node:fs";
import { JobRunner } from "@zhinu/server/jobs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freecadAvailable, freecadRun } from "./freecad-oracle.ts";
import { testEngine } from "./test-engine.ts";

const FONT = new URL("../../niulang-core/fonts/LiberationSans-Regular.ttf", import.meta.url);

describe.skipIf(!freecadAvailable())("text and ellipses against FreeCAD 1.1.4", () => {
  const runner = new JobRunner();
  let e: Engine;
  beforeAll(() => { e = testEngine({ runner, name: "engine:text-freecad" }); });
  afterAll(() => e.close());

  it("\"Niulang\" in Liberation Sans, 8 mm, engraved 1 mm into a 2 mm plate: as FreeCAD's ShapeString cut from a box", async () => {
    // Letters padded on their own are separate solids (a Niulang body, like a FreeCAD body, is one solid), so the
    // comparison engraves them into a plate, as a name tag would be.
    const font = readFont(new Uint8Array(readFileSync(FONT)));
    const top = { origin: [0, 0, 2] as [number, number, number], normal: [0, 0, 1] as [number, number, number], xDir: [1, 0, 0] as [number, number, number] };
    const sk = editSketch(newSketch({ id: "t", plane: top }), [{ op: "text", text: "Niulang", size: 8, at: [0, 0] }], { font: () => font }).sketch;
    const plate = rectangleSketch({ id: "plate", width: 44, height: 14, at: [-3, -4] });
    const r = await e.call("build", { steps: [{ id: "p", op: "pad", sketch: plate, length: 2 }, { id: "t", op: "pocket", sketch: sk, length: 1 }] });
    expect(r.steps.map((s) => `${s.status} ${s.error ?? ""}`)).toEqual(["ok ", "ok "]);
    // FreeCAD (a flatpak) reads files under the home folder: the font goes next to the oracle's scripts.
    const dir = join(homedir(), ".cache", "niulang", "freecad-oracle", "fonts");
    mkdirSync(dir, { recursive: true });
    const path = join(dir, "LiberationSans-Regular.ttf");
    copyFileSync(FONT, path);
    const fc = freecadRun<{ volume: number; letters: number; faces: number; valid: boolean; bbox: number[] }>(`import os, json, FreeCAD as App, Part, Draft
doc = App.newDocument("t")
ss = Draft.make_shapestring("Niulang", ${JSON.stringify(path)}, 8)
doc.recompute()
s = ss.Shape.copy()
s.translate(App.Vector(0, 0, 2))
box = Part.makeBox(44, 14, 2, App.Vector(-3, -4, 0))
cut = box.cut(s.extrude(App.Vector(0, 0, -1)))
bb = s.BoundBox
json.dump({"volume": cut.Volume, "letters": len(ss.Shape.Faces), "faces": len(cut.Faces), "valid": cut.isValid(), "bbox": [bb.XMin, bb.YMin, bb.XMax, bb.YMax]}, open(os.environ["NIULANG_ORACLE_OUT"], "w"))
`);
    const cutOurs = 44 * 14 * 2 - r.props!.volume, cutFc = 44 * 14 * 2 - fc.volume;
    console.log(`text: engraved ours ${cutOurs.toFixed(4)} mm³ (${profileOf(sk).regions.length} regions, ${r.props!.faces} faces); FreeCAD ${cutFc.toFixed(4)} mm³ (${fc.letters} letter faces, ${fc.faces} faces)`);
    expect(fc.valid).toBe(true);
    expect(r.props!.valid).toBe(true);
    expect(Math.abs(cutOurs - cutFc) / cutFc).toBeLessThan(5e-3);
    expect(profileOf(sk).regions.length).toBe(fc.letters);
    expect(r.props!.faces).toBe(fc.faces);
    // Placed the same: the ink's box (ours from the outline's ends and control points, a hair outside the curves).
    const pts = sk.elements.flatMap((x) => (x.type === "line" ? [x.from, x.to] : x.type === "spline" ? [x.from, x.to, ...x.poles] : []));
    const ours = [Math.min(...pts.map((q) => q[0])), Math.min(...pts.map((q) => q[1])), Math.max(...pts.map((q) => q[0])), Math.max(...pts.map((q) => q[1]))];
    ours.forEach((v, i) => expect(Math.abs(v - fc.bbox[i]!)).toBeLessThan(0.1));
    await e.call("release", { shapes: [r.shape!] });
  }, 300_000);

  it("\"牛郎织女\" in the bundled CJK font (Droid Sans Fallback): the same outlines as FreeCAD's makeWireString, up to scale", () => {
    // Batch 22 item J (Niulang D0200). FreeCAD scales ShapeString by its own rule (FreeType's character size; with
    // ScaleToSize, the height of "M", which this font hasn't got: FreeType hands it the empty box glyph). Ours: the
    // CJK font's em is Liberation Sans's (sketch-text.ts). So the comparison is up to scale: the same letter faces,
    // the same shape (area over width², width over height) and the same layout (advances).
    const FONT_CJK = new URL("../../niulang-core/fonts/DroidSansFallbackFull.ttf", import.meta.url);
    const font = readFont(new Uint8Array(readFileSync(FONT_CJK)));
    const sk = editSketch(newSketch({ id: "t" }), [{ op: "text", text: "牛郎织女", size: 10, at: [0, 0], font: "Droid Sans Fallback" }], { font: () => font }).sketch;
    const prof = profileOf(sk);
    const pts = sk.elements.flatMap((x) => (x.type === "line" ? [x.from, x.to] : x.type === "spline" ? [x.from, x.to] : []));
    const w = Math.max(...pts.map((q) => q[0])) - Math.min(...pts.map((q) => q[0]));
    const h = Math.max(...pts.map((q) => q[1])) - Math.min(...pts.map((q) => q[1]));
    const dir = join(homedir(), ".cache", "niulang", "freecad-oracle", "fonts");
    mkdirSync(dir, { recursive: true });
    const path = join(dir, "DroidSansFallbackFull.ttf");
    copyFileSync(FONT_CJK, path);
    const fc = freecadRun<{ area: number; faces: number; bbox: number[] }>(`import os, json, FreeCAD as App, Part
chars = Part.makeWireString("牛郎织女", ${JSON.stringify(path)}, 10, 0)
faces = []
for ws in chars:
    if ws: faces += Part.makeFace(ws, "Part::FaceMakerBullseye").Faces
c = Part.Compound(faces)
bb = c.BoundBox
json.dump({"area": sum(f.Area for f in faces), "faces": len(faces), "bbox": [bb.XMin, bb.YMin, bb.XMax, bb.YMax]}, open(os.environ["NIULANG_ORACLE_OUT"], "w"))
`);
    const fw = fc.bbox[2]! - fc.bbox[0]!, fh = fc.bbox[3]! - fc.bbox[1]!;
    console.log(`CJK text: ours ${prof.regions.length} regions, area ${prof.area.toFixed(3)} mm², ${w.toFixed(3)} × ${h.toFixed(3)} mm; FreeCAD ${fc.faces} faces, area ${fc.area.toFixed(3)}, ${fw.toFixed(3)} × ${fh.toFixed(3)} (scale ${(w / fw).toFixed(5)})`);
    expect(prof.regions.length).toBe(fc.faces);
    expect(Math.abs(w / h - fw / fh) / (fw / fh)).toBeLessThan(5e-3);
    expect(Math.abs(prof.area / (w * w) - fc.area / (fw * fw)) / (fc.area / (fw * fw))).toBeLessThan(5e-3);
  }, 300_000);

  it("an ellipse turned 30°, padded 3 mm: as FreeCAD's sketch ellipse padded", async () => {
    const sk = parseSketch({ id: "el", elements: [{ id: "e1", type: "ellipse", center: [2, 1], major: 10, minor: 4, angle: 30 }] });
    const r = await e.call("build", { steps: [{ id: "p", op: "pad", sketch: sk, length: 3 }] });
    expect(`${r.steps[0]!.status} ${r.steps[0]!.error ?? ""}`).toBe("ok ");
    const a = (30 * Math.PI) / 180;
    const fc = freecadRun<{ volume: number; area: number; faces: number; bbox: number[] }>(`import os, json, FreeCAD as App, Part, Sketcher
V = App.Vector
doc = App.newDocument("t")
body = doc.addObject("PartDesign::Body", "Body")
s = body.newObject("Sketcher::SketchObject", "S")
s.addGeometry(Part.Ellipse(V(${2 + 10 * Math.cos(a)}, ${1 + 10 * Math.sin(a)}, 0), V(${2 - 4 * Math.sin(a)}, ${1 + 4 * Math.cos(a)}, 0), V(2, 1, 0)), False)
p = body.newObject("PartDesign::Pad", "Pad"); p.Profile = s; p.Length = 3; p.Refine = False
doc.recompute()
sh = body.Shape
bb = sh.BoundBox
json.dump({"volume": sh.Volume, "area": sh.Area, "faces": len(sh.Faces), "bbox": [bb.XMin, bb.YMin, bb.ZMin, bb.XMax, bb.YMax, bb.ZMax]}, open(os.environ["NIULANG_ORACLE_OUT"], "w"))
`);
    expect(r.props!.volume).toBeCloseTo(Math.PI * 40 * 3, 6);
    expect(r.props!.volume).toBeCloseTo(fc.volume, 4);
    expect(r.props!.area).toBeCloseTo(fc.area, 4);
    expect(r.props!.faces).toBe(fc.faces);
    r.props!.bbox.flat().forEach((v, i) => expect(v).toBeCloseTo(fc.bbox[i]!, 3));
    await e.call("release", { shapes: [r.shape!] });
  }, 300_000);
});
