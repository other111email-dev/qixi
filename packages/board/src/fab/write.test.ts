/**
 * Zhinü's own fab writers (D0275), portable checks: what `writeFabFiles` writes, Zhinü's own fab readers
 * read back as the same board (pads, nets, positions, holes, slots), with the X2 attributes a fab or a
 * viewer needs. The kicad-cli and KLayout oracles are in tests/kicad-oracle/fab-writer.test.ts.
 */
import { describe, expect, it } from "vitest";
import { BOARD_SCHEMA_VERSION, type Board, type Footprint, type Pad } from "../model.ts";
import { layoutFromBoard } from "../layout/board-view.ts";
import { gf180DemoLayout } from "../layout/sample-cells.ts";
import { compareBoards } from "./compare.ts";
import { compareGerberImages } from "./compare-images.ts";
import { parseExcellon } from "./excellon.ts";
import { parseGerber } from "./gerber.ts";
import { importFabPackage } from "./import.ts";
import { writeFabFiles } from "./write.ts";
import { strokeFontCovers } from "../stroke-font.ts";

const pad = (p: Partial<Pad> & Pick<Pad, "number" | "at">): Pad => ({ net: null, kind: "smd", shape: "rect", rotation: 0, size: { w: 1, h: 0.6 }, layers: ["F.Cu"], otherLayers: ["F.Mask", "F.Paste"], ...p });
const fp = (f: Partial<Footprint> & Pick<Footprint, "refdes" | "at" | "pads">): Footprint => ({ id: f.refdes, value: "", rotation: 0, side: "top", graphics: [], models: [], dnp: false, testPoint: false, ...f });

/** Every pad shape and angle the writer has a branch for, a via, a track, an arc, a zone, an outline. */
const board: Board = {
  boardSchemaVersion: BOARD_SCHEMA_VERSION,
  source: { format: "other", files: ["test"] },
  outline: [
    { type: "segment", a: { x: 0, y: 0 }, b: { x: 40, y: 0 }, width: 0.1 },
    { type: "segment", a: { x: 40, y: 0 }, b: { x: 40, y: 30 }, width: 0.1 },
    { type: "arc", start: { x: 40, y: 30 }, mid: { x: 20, y: 36 }, end: { x: 0, y: 30 }, width: 0.1 },
    { type: "segment", a: { x: 0, y: 30 }, b: { x: 0, y: 0 }, width: 0.1 },
  ],
  thickness: 1.6,
  layers: [
    { id: "F.Cu", name: "F.Cu", kind: "copper", side: "top", order: 0 },
    { id: "B.Cu", name: "B.Cu", kind: "copper", side: "bottom", order: 2 },
    { id: "F.Mask", name: "F.Mask", kind: "soldermask", side: "top", order: -1 },
    { id: "B.Mask", name: "B.Mask", kind: "soldermask", side: "bottom", order: 3 },
    { id: "F.Paste", name: "F.Paste", kind: "paste", side: "top", order: -2 },
    { id: "F.SilkS", name: "F.Silkscreen", kind: "silkscreen", side: "top", order: -3 },
    { id: "Edge.Cuts", name: "Edge.Cuts", kind: "edge", order: 10 },
  ],
  footprints: [
    fp({ refdes: "R1", at: { x: 10, y: 10 }, pads: [pad({ number: "1", at: { x: 9, y: 10 }, net: "VCC" }), pad({ number: "2", at: { x: 11, y: 10 }, net: "OUT", rotation: 90 })] }),
    fp({ refdes: "U1", at: { x: 20, y: 10 }, rotation: 30, pads: [
      pad({ number: "1", at: { x: 19, y: 10 }, net: "OUT", shape: "roundrect", rotation: 30, details: { roundRatio: 0.25 } }),
      pad({ number: "2", at: { x: 21, y: 10 }, net: "GND", shape: "oval", rotation: 30, size: { w: 1.5, h: 0.6 } }),
      pad({ number: "3", at: { x: 20, y: 12 }, net: "GND", shape: "rect", rotation: 30 }),
    ] }),
    fp({ refdes: "J1", at: { x: 30, y: 10 }, pads: [
      pad({ number: "1", at: { x: 30, y: 10 }, net: "VCC", kind: "tht", shape: "circle", size: { w: 1.7, h: 1.7 }, drill: { w: 1, h: 1 }, layers: ["F.Cu", "B.Cu"], otherLayers: ["F.Mask", "B.Mask"] }),
      pad({ number: "2", at: { x: 30, y: 13 }, net: "GND", kind: "tht", shape: "oval", size: { w: 1.7, h: 2.6 }, drill: { w: 0.8, h: 1.8 }, layers: ["F.Cu", "B.Cu"], otherLayers: ["F.Mask", "B.Mask"] }),
      pad({ number: "", at: { x: 34, y: 10 }, kind: "npth", shape: "circle", size: { w: 2, h: 2 }, drill: { w: 2, h: 2 }, layers: ["F.Cu", "B.Cu"], otherLayers: ["F.Mask", "B.Mask"] }),
    ], graphics: [{ layer: "F.SilkS", shape: { type: "circle", center: { x: 30, y: 10 }, radius: 2, width: 0.12, filled: false } }, { layer: "F.SilkS", shape: { type: "text", at: { x: 30, y: 7 }, text: "J1", size: 1, rotation: 0, mirrored: false } }] }),
  ],
  tracks: [
    { layer: "F.Cu", net: "OUT", width: 0.25, a: { x: 11, y: 10 }, b: { x: 19, y: 10 } },
    { layer: "B.Cu", net: "VCC", width: 0.4, a: { x: 30, y: 10 }, mid: { x: 20, y: 16 }, b: { x: 9, y: 14 } },
  ],
  vias: [{ at: { x: 9, y: 14 }, net: "VCC", diameter: 0.6, drill: 0.3, from: "F.Cu", to: "B.Cu", tented: ["top"] }],
  zones: [{ layer: "B.Cu", net: "GND", polygons: [[{ x: 1, y: 20 }, { x: 39, y: 20 }, { x: 39, y: 28 }, { x: 1, y: 28 }]] }],
  graphics: [],
  warnings: [],
};

describe("writeFabFiles (D0275)", () => {
  const db = layoutFromBoard(board);
  const out = writeFabFiles(db, { name: "t" });
  const file = (n: string) => out.files.find((f) => f.name === n)!;

  it("writes one Gerber per fab layer with KiCad's names and X2 file functions, and PTH / NPTH drill files", () => {
    expect(out.technology).toBe("pcb");
    expect(out.files.map((f) => f.name)).toEqual(["t-F_Cu.gtl", "t-B_Cu.gbl", "t-F_Mask.gts", "t-B_Mask.gbs", "t-F_Paste.gtp", "t-F_Silkscreen.gto", "t-Edge_Cuts.gm1", "t-PTH.drl", "t-NPTH.drl"]);
    expect(file("t-F_Cu.gtl").text).toMatch(/%TF\.FileFunction,Copper,L1,Top\*%/);
    expect(file("t-B_Cu.gbl").text).toMatch(/%TF\.FileFunction,Copper,L2,Bot\*%/);
    expect(file("t-F_Mask.gts").text).toMatch(/%TF\.FileFunction,Soldermask,Top\*%\n%TF\.FilePolarity,Negative\*%/);
    expect(file("t-Edge_Cuts.gm1").text).toMatch(/%TF\.FileFunction,Profile,NP\*%/);
    expect(file("t-PTH.drl").text).toMatch(/; #@! TF\.FileFunction,Plated,1,2,PTH/);
    // The text is drawn in the stroke font (D0417): no warning, counted in the summary.
    expect(out.warnings.join("\n")).not.toMatch(/not written/);
    expect(out.text).toMatch(/F\.SilkS \(Legend,Top\): 0 flashes, \d+ draws, 0 regions, 1 text\b/);
  });

  it("draws a text as strokes of its pen width, where KiCad would (D0417)", () => {
    const silk = parseGerber(file("t-F_Silkscreen.gto").text!);
    // The circle is two arcs of 0.12; the text "J1" (size 1, no thickness): pen 1 / 8 = 0.125.
    const strokes = silk.objects.filter((o) => o.kind === "draw" && Math.abs(o.aperture.params[0]! - 0.125) < 1e-9) as { a: { x: number; y: number }; b: { x: number; y: number } }[];
    expect(strokes.length).toBeGreaterThan(5);
    const xs = strokes.flatMap((d) => [d.a.x, d.b.x]), ys = strokes.flatMap((d) => [d.a.y, d.b.y]);
    // Centred on (30, 7): the cap top about 0.5 mm above, the baseline 0.4 mm below (font.cpp getLinePositions).
    // The glyph cells are centred; the inks of J and 1 sit a little left in theirs.
    expect(Math.abs((Math.min(...xs) + Math.max(...xs)) / 2 - 30)).toBeLessThan(0.15);
    expect(Math.min(...ys)).toBeCloseTo(7 - 0.537, 1);
    expect(Math.max(...ys)).toBeCloseTo(7 + 0.462, 1);
    // Silk only: no copper or mask carries it.
    expect(parseGerber(file("t-F_Cu.gtl").text!).objects.some((o) => o.kind === "draw" && Math.abs(o.aperture.params[0]! - 0.125) < 1e-9)).toBe(false);
  });

  it("silk texts are drawn at least the given minimum wide; a knockout text is its box with the strokes cleared (D0417, D0418)", () => {
    const kb: Board = { ...board, footprints: [], tracks: [], vias: [], zones: [], graphics: [
      { layer: "F.SilkS", shape: { type: "text", at: { x: 5, y: 5 }, text: "R1", size: 0.8, rotation: 0, mirrored: false, thickness: 0.1 } },
      { layer: "F.SilkS", shape: { type: "text", at: { x: 15, y: 5 }, text: "KO", size: 1, rotation: 0, mirrored: false, thickness: 0.15, knockout: true } },
    ] };
    const res = writeFabFiles(layoutFromBoard(kb), { name: "k", layers: ["F.SilkS"], silkMinPen: 0.15 });
    const g = parseGerber(res.files[0]!.text!);
    const draws = g.objects.filter((o) => o.kind === "draw");
    expect(draws.every((d) => d.aperture.params[0]! >= 0.15 - 1e-9)).toBe(true);
    // The knockout: one dark region around "KO", then its strokes clear.
    const regions = g.objects.filter((o) => o.kind === "region");
    expect(regions).toHaveLength(1);
    expect(regions[0]!.dark).toBe(true);
    const clear = draws.filter((d) => !d.dark);
    expect(clear.length).toBeGreaterThan(3);
    for (const d of clear) for (const p of [d.a, d.b]) expect(Math.abs(p.x - 15)).toBeLessThan(1.5);
    // Knockout texts go first, and the polarity is back to dark after.
    const t = res.files[0]!.text!;
    expect(t.indexOf("%LPC*%")).toBeLessThan(t.lastIndexOf("%LPD*%"));
    expect(draws.filter((d) => d.dark).some((d) => Math.abs(d.a.x - 5) < 1)).toBe(true);
  });

  it("a character the stroke font lacks is said (it prints as ?); Greek mu and the Ohm sign draw as µ and Ω (review b22-review-zhinu)", () => {
    const tb: Board = { ...board, footprints: [], tracks: [], vias: [], zones: [], graphics: [
      { layer: "F.SilkS", shape: { type: "text", at: { x: 5, y: 5 }, text: "织女 4.7\u03bcF 10\u2126", size: 1, rotation: 0, mirrored: false } },
      { layer: "F.Fab", shape: { type: "text", at: { x: 5, y: 9 }, text: "牛", size: 1, rotation: 0, mirrored: false } },
    ] };
    const res = writeFabFiles(layoutFromBoard(tb), { name: "u", layers: ["F.SilkS"] });
    expect(res.warnings.filter((w) => /isn't in Zhinü's stroke font/.test(w))).toEqual([
      expect.stringMatching(/"织" \(U\+7EC7\).*F\.SilkS/),
      expect.stringMatching(/"女" \(U\+5973\)/),
    ]);
    expect(strokeFontCovers("\u03bc") && strokeFontCovers("\u2126")).toBe(true);
  });

  it("says when a pad or a via has a size per layer: the files have the top layer's everywhere", () => {
    const b = JSON.parse(JSON.stringify(board)) as typeof board, layers = [{ layer: "B.Cu", size: { w: 1, h: 1 } }];
    b.footprints[2]!.pads[0]!.details = { stack: { mode: "front_inner_back", layers } } as never;
    b.vias[0]!.details = { stack: { mode: "front_inner_back", layers: [{ layer: "B.Cu", size: 0.9 }] } };
    const said = writeFabFiles(layoutFromBoard(b), { name: "t" }).warnings.filter((w) => /per layer/.test(w));
    expect(said).toEqual([expect.stringMatching(/^pads .*top layer/), expect.stringMatching(/^vias .*top layer/)]);
    expect(out.warnings.filter((w) => /per layer/.test(w))).toEqual([]);
  });

  it("reads back with Zhinü's own reader: no warnings, pads with their functions, nets and pins", () => {
    for (const f of out.files.filter((x) => x.kind === "gerber")) expect(parseGerber(f.text!, f.name).warnings, f.name).toEqual([]);
    const top = parseGerber(file("t-F_Cu.gtl").text!);
    const r1 = top.objects.find((o) => o.kind === "flash" && o.attrs[".P"]?.join(",") === "R1,1")!;
    expect(r1.attrs[".N"]).toEqual(["VCC"]);
    expect(r1.kind === "flash" && r1.aperture.attrs[".AperFunction"]).toEqual(["SMDPad", "CuDef"]);
    // NPTH pad with the hole as big as the pad: no copper (KiCad's SetSkipPlotNPTH_Pads).
    expect(top.objects.some((o) => o.kind === "flash" && Math.abs(o.at.x - 34) < 1e-9)).toBe(false);
    // The tented via has no top mask opening; the bottom has one.
    const via = (t: string) => parseGerber(file(t).text!).objects.some((o) => o.kind === "flash" && Math.abs(o.at.x - 9) < 1e-9 && Math.abs(o.at.y - 14) < 1e-9);
    expect([via("t-F_Mask.gts"), via("t-B_Mask.gbs")]).toEqual([false, true]);
  });

  it("is the same board again through Zhinü's fab-package importer (pads, positions, nets)", () => {
    const back = importFabPackage(out.files.map((f) => ({ name: f.name, data: f.text! })));
    const c = compareBoards(board, back, { tolerance: 1e-6 });
    expect([c.missing, c.extra, c.moved, c.netDiffers]).toEqual([[], [], [], []]);
    expect(c.matched).toBe(7); // the NPTH has no number
  });

  it("drills holes and routes slots along the pad's long side", () => {
    const pth = parseExcellon(file("t-PTH.drl").text!, "t-PTH.drl");
    expect(pth.warnings).toEqual([]);
    // Round holes first, by diameter, then slots (EXCELLON_WRITER::createDrillFile).
    expect(pth.hits.map((h) => [h.at, h.end, h.diameter, h.function?.join(",")])).toEqual([
      [{ x: 9, y: 14 }, undefined, 0.3, "Plated,PTH,ViaDrill"],
      [{ x: 30, y: 10 }, undefined, 1, "Plated,PTH,ComponentDrill"],
      [{ x: 30, y: 12.5 }, { x: 30, y: 13.5 }, 0.8, "Plated,PTH,ComponentDrill"],
    ]);
    const npth = parseExcellon(file("t-NPTH.drl").text!, "t-NPTH.drl");
    expect(npth.hits.map((h) => [h.at, h.diameter, h.plated])).toEqual([[{ x: 34, y: 10 }, 2, false]]);
  });

  it("is deterministic without a date, and writes the same image as before for the same database", () => {
    const again = writeFabFiles(layoutFromBoard(board), { name: "t" });
    expect(again.files.map((f) => f.text)).toEqual(out.files.map((f) => f.text));
    const c = compareGerberImages(parseGerber(file("t-B_Cu.gbl").text!), parseGerber(again.files[1]!.text!));
    expect(c.onlyReference.length + c.onlyCandidate.length).toBe(0);
  });

  it("an IC cell writes GDS through the same call (layer roles, D0236 §2)", () => {
    const ic = writeFabFiles(gf180DemoLayout());
    expect(ic.technology).toBe("ic");
    expect(ic.files.map((f) => [f.kind, f.name.endsWith(".gds")])).toEqual([["gds", true]]);
    expect(ic.files[0]!.bytes!.length).toBeGreaterThan(100);
  });

  it("only the layers asked for, by id, user name or KiCad's long name", () => {
    const some = writeFabFiles(db, { name: "t", layers: ["F.Cu", "F.Silkscreen", "Edge.Cuts"] });
    expect(some.files.filter((f) => f.kind === "gerber").map((f) => f.what)).toEqual(["F.Cu", "F.SilkS", "Edge.Cuts"]);
  });
});
