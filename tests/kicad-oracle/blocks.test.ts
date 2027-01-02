/**
 * A board with another cell's layout in it as a block (D0541) against kicad-cli: the `.kicad_pcb` Zhinü writes of it is
 * checked and plotted by KiCad, and Zhinü's own answers must be the same.
 *
 * - The design check: no errors on the good board, and a short with a track inside the block found by both.
 * - The same with the block on the other side of the board, and with a block inside a block (batch 49 item 6).
 * - The Gerbers and drill files: every flash, draw, region and hole has a partner within 1 µm (silkscreen texts apart:
 *   the stroke fonts differ, D0417).
 *
 * Skips without kicad-cli.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyPlaceOps, JLC_4LAYER, type Layout, resolveRules, runDrc } from "@zhinu/board";
import { compareDrills, compareGerberImages, parseExcellon, parseGerber, writeFabFiles } from "@zhinu/board/fab";
import { boardWithAmp, boardWithFilter, filterLayout } from "@zhinu/board/testing";
import { writeKicadPcb } from "@zhinu/kicad-io";
import { describe, expect, it } from "vitest";
import { hasKicadCli, kicadCliSync } from "./kicad-cli.ts";

const mm = (v: number) => Math.round(v * 1e6);
const tmp = mkdtempSync(join(tmpdir(), "zhinu-blocks-oracle-"));
type KDrc = { violations: { type: string; severity: string; description: string }[]; unconnected_items: unknown[] };
function written(name: string, db: Layout) {
  const dir = mkdtempSync(join(tmp, `${name}-`)), pcb = join(dir, `${name}.kicad_pcb`);
  const w = writeKicadPcb(db, { title: name });
  expect(w.warnings.filter((x) => /A1|U1/.test(x))).toEqual([]);
  writeFileSync(pcb, w.text);
  return { dir, pcb };
}
function kicadDrc(name: string, db: Layout): KDrc {
  const { dir, pcb } = written(name, db);
  kicadCliSync(["pcb", "drc", "--format", "json", "--severity-all", "-o", join(dir, "drc.json"), pcb]);
  return JSON.parse(readFileSync(join(dir, "drc.json"), "utf8")) as KDrc;
}
const kErrors = (k: KDrc) => k.violations.filter((v) => v.severity === "error").map((v) => `${v.type}: ${v.description}`);
/** Errors but the connections still to make: the fixture is not routed, and those are compared by count. */
const errors = (db: Layout) => runDrc(db, resolveRules(db)).findings.filter((f) => f.severity === "error" && f.check !== "unconnected_items").map((f) => `${f.check}: ${f.message}`);

/** KiCad's own flip, item by item about one centre, as PCB_GROUP::Flip: what is A1's in the board without the block flipped. */
const FLIP_PY = `
import sys, pcbnew
b = pcbnew.LoadBoard(sys.argv[1])
c = pcbnew.VECTOR2I(int(sys.argv[3]), int(sys.argv[4]))
edge = pcbnew.Edge_Cuts
for i in list(b.GetFootprints()) + list(b.GetTracks()) + list(b.Zones()) + list(b.GetDrawings()):
    if isinstance(i, pcbnew.FOOTPRINT) and not i.GetReference().startswith("A1/"): continue
    if i.GetLayer() == edge: continue
    i.Flip(c, pcbnew.FLIP_DIRECTION_TOP_BOTTOM)
pcbnew.SaveBoard(sys.argv[2], b)
`;
const hasPcbnew = (() => {
  try {
    execFileSync("/usr/bin/python3", ["-c", "import pcbnew; pcbnew.FLIP_DIRECTION_TOP_BOTTOM"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

describe.skipIf(!hasKicadCli || !hasPcbnew)("a block on the other side vs KiCad's own flip (batch 49 item 6)", () => {
  /** The filter with what a flip can get wrong: a pad off its hole's centre with cut corners, an arc, turned texts with a justification. */
  const child = (): Layout => {
    const db = structuredClone(filterLayout()), top = db.cells.find((c) => c.name === db.top)!, pad = db.cells.find((c) => c.name === "R0603")!.pads![0]!;
    pad.shape = "roundrect";
    pad.details = { roundRatio: 0.1, chamfer: { ratio: 0.3, corners: ["top_left"] }, offset: { x: mm(-0.1), y: mm(0.15) } };
    top.shapes.push(
      { id: "arc", layer: "F.Cu", net: "/IN", purpose: "track", geom: { type: "arc", start: { x: mm(2), y: mm(5) }, mid: { x: mm(2.6), y: mm(3.6) }, end: { x: mm(4), y: mm(3) }, width: mm(0.25) } },
      { id: "t1", layer: "F.SilkS", purpose: "drawing", geom: { type: "text", at: { x: mm(9), y: mm(2) }, text: "FLIP", size: mm(1), rotation: 20, mirrored: false, thickness: mm(0.15), justify: ["left", "bottom"] } },
      { id: "t2", layer: "B.Cu", purpose: "drawing", geom: { type: "text", at: { x: mm(3), y: mm(8) }, text: "R", size: mm(1), rotation: 0, mirrored: true, thickness: mm(0.2) } },
      { id: "l", layer: "F.SilkS", purpose: "drawing", geom: { type: "path", points: [{ x: mm(6), y: mm(8) }, { x: mm(9), y: mm(9) }], width: mm(0.15), ends: "round" } },
    );
    const label = top.instances[1]!.pcb!.labels[0]!;
    if (label.geom.type === "text") label.geom = { ...label.geom, rotation: 90, thickness: mm(0.15), justify: ["left"] };
    return db;
  };
  it("is where KiCad puts it, copper, mask, paste, silkscreen and texts alike", () => {
    const opts = { child: child(), rotation: 30, pour: false };
    const from = written("flip-from", boardWithFilter(opts));
    const back = applyPlaceOps(boardWithFilter(opts), [{ op: "flip", names: ["A1"] }], { by: "blocks-oracle", origin: "ai", at: "2026-12-26T00:00:00Z" }).db;
    const ours = written("flip-ours", back), theirs = mkdtempSync(join(tmp, "flip-theirs-")), theirPcb = join(theirs, "flip-ours.kicad_pcb");
    writeFileSync(join(theirs, "flip.py"), FLIP_PY);
    execFileSync("/usr/bin/python3", [join(theirs, "flip.py"), from.pcb, theirPcb, String(mm(30)), String(mm(20))], { stdio: "pipe" });
    const plots = [ours.pcb, theirPcb].map((pcb, k) => {
      const out = mkdtempSync(join(tmp, `flip-plot-${k}-`));
      kicadCliSync(["pcb", "export", "gerbers", "-o", `${out}/`, pcb]);
      return new Map(readdirSync(out).filter((n) => !/job$/.test(n)).map((n) => [n, readFileSync(join(out, n), "utf8")]));
    });
    let same = 0;
    for (const [name, text] of plots[1]!) {
      const c = compareGerberImages(parseGerber(text, name), parseGerber(plots[0]!.get(name)!, name));
      expect([name, c.onlyReference.map((o) => o.text), c.onlyCandidate.map((o) => o.text)]).toEqual([name, [], []]);
      same += c.matched;
    }
    console.log(`flip oracle: ${same} objects on ${plots[1]!.size} layers where KiCad's flip puts them`);
    expect(same).toBeGreaterThan(40);
  }, 120_000);
});

/** What is A1's on a board as pcbnew reads it (flipped by KiCad first when asked): the inner copper, vias, texts and spokes. */
const DUMP_PY = `
import sys, json, pcbnew
f, flip = sys.argv[1], sys.argv[2] == "flip"
b = pcbnew.LoadBoard(f)
if flip:
    c = pcbnew.VECTOR2I(int(sys.argv[3]), int(sys.argv[4]))
    for i in list(b.GetFootprints()) + list(b.GetTracks()):
        if isinstance(i, pcbnew.FOOTPRINT) and not i.GetReference().startswith("A1/"): continue
        i.Flip(c, pcbnew.FLIP_DIRECTION_TOP_BOTTOM)
    pcbnew.SaveBoard(f + ".flipped.kicad_pcb", b)
    b = pcbnew.LoadBoard(f + ".flipped.kicad_pcb")
n = b.GetLayerName
cu = list(b.GetEnabledLayers().CuStack())
out = {"tracks": [], "vias": {}, "text": None, "spokes": []}
for t in b.GetTracks():
    if isinstance(t, pcbnew.PCB_VIA):
        out["vias"]["%d %d" % (t.GetStart().x, t.GetStart().y)] = {"ends": sorted([n(t.TopLayer()), n(t.BottomLayer())]), "sizes": [t.GetWidth(x) for x in cu]}
    elif n(t.GetLayer()).startswith("In"): out["tracks"].append([n(t.GetLayer()), t.GetStart().y])
for fp in b.GetFootprints():
    if fp.GetReference() != "A1/R1": continue
    t = fp.Reference(); box = t.GetBoundingBox()
    out["text"] = {"at": [t.GetTextPos().x, t.GetTextPos().y], "drawn": t.GetDrawRotation().AsDegrees(), "mirrored": t.IsMirrored(), "right": box.Centre().x > t.GetTextPos().x}
    out["spokes"] = [p.GetThermalSpokeAngleDegrees() for p in fp.Pads()]
out["tracks"].sort()
print("DUMP" + json.dumps(out))
`;
describe.skipIf(!hasPcbnew)("what KiCad's own flip leaves as it was, and ours mirrors (batch 49 item 6)", () => {
  interface Dump { tracks: [string, number][]; vias: Record<string, { ends: string[]; sizes: number[] }>; text: { at: number[]; drawn: number; mirrored: boolean; right: boolean }; spokes: number[] }
  /** Four layers: a track on each inner one, a blind via, a via with a size per layer, a text to the right of its anchor, spokes at 30°. */
  const board = (): Layout => {
    const db = structuredClone(boardWithFilter({ pour: false })), c = db.cells.find((x) => x.name.startsWith("filter@"))!, P = (x: number, y: number) => ({ x: mm(x), y: mm(y) });
    db.technology = JLC_4LAYER;
    for (const x of db.cells) for (const p of x.pads ?? []) if (p.kind === "tht") p.layers = ["F.Cu", "In1.Cu", "In2.Cu", "B.Cu"];
    c.zones = [];
    const line = (id: string, layer: string, net: string, y: number) => ({ id, layer, net, purpose: "track" as const, geom: { type: "path" as const, points: [P(-5, y), P(5, y)], width: mm(0.3), ends: "round" as const } });
    c.shapes.push(line("i1", "In1.Cu", "/SENSE", 2), line("i2", "In2.Cu", "GND", 3));
    c.vias!.push(
      { id: "blind", at: P(0, 2), net: "/SENSE", diameter: mm(0.6), drill: mm(0.3), from: "F.Cu", to: "In1.Cu", tented: [] },
      { id: "sizes", at: P(3, 3), net: "GND", diameter: mm(0.8), drill: mm(0.3), from: "F.Cu", to: "B.Cu", tented: [], details: { stack: { mode: "custom", layers: [{ layer: "In1.Cu", size: mm(0.5) }, { layer: "In2.Cu", size: mm(0.6) }, { layer: "B.Cu", size: mm(1) }] } } },
    );
    const label = c.instances[0]!.pcb!.labels[0]!;
    if (label.geom.type === "text") label.geom = { ...label.geom, thickness: mm(0.15), justify: ["left"] };
    db.cells.find((x) => x.name === "R0603")!.pads![0]!.details = { thermalAngle: 30 };
    return db;
  };
  const dump = (pcb: string, flip = false): Dump => {
    const py = join(tmp, "dump.py");
    writeFileSync(py, DUMP_PY);
    const out = execFileSync("/usr/bin/python3", [py, pcb, flip ? "flip" : "read", String(mm(30)), String(mm(20))], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    return JSON.parse(out.split("\n").find((l) => l.startsWith("DUMP"))!.slice(4)) as Dump;
  };
  it("inner layers, a via's sizes, a text's side of its anchor and the spokes", () => {
    const db = board(), from = written("four-from", db), was = dump(from.pcb), theirs = dump(from.pcb, true);
    const ours = dump(written("four-ours", applyPlaceOps(db, [{ op: "flip", names: ["A1"] }], { by: "blocks-oracle", origin: "ai", at: "2026-12-26T00:00:00Z" }).db).pcb);
    const y = (v: number) => mm(20 - v), blind = `${mm(30)} ${y(2)}`, sizes = `${mm(33)} ${y(3)}`;
    // As read: the track nearest the parts is on In1, the via reaches it, the text lies to the right.
    expect([was.tracks, was.text.right, was.spokes[0]]).toEqual([[["In1.Cu", mm(22)], ["In2.Cu", mm(23)]], true, 30]);
    expect(was.vias[`${mm(30)} ${mm(22)}`]!.ends).toEqual(["F.Cu", "In1.Cu"]);
    // Both put everything in the same places.
    expect(Object.keys(ours.vias).sort()).toEqual(Object.keys(theirs.vias).sort());
    expect([ours.text.at, ours.text.drawn, ours.text.mirrored]).toEqual([theirs.text.at, theirs.text.drawn, theirs.text.mirrored]);
    // Ours: the mirror image.
    expect(ours.tracks).toEqual([["In1.Cu", y(3)], ["In2.Cu", y(2)]]);
    expect(ours.vias[blind]!.ends).toEqual(["B.Cu", "In2.Cu"]);
    expect(ours.vias[sizes]!.sizes).toEqual([1, 0.6, 0.5, 0.8].map(mm));
    expect([ours.text.right, ours.spokes[0]]).toEqual([true, -30]);
    // KiCad: these stay as they were.
    expect(theirs.tracks).toEqual([["In1.Cu", y(2)], ["In2.Cu", y(3)]]);
    expect(theirs.vias[blind]!.ends).toEqual(["B.Cu", "In1.Cu"]);
    expect(theirs.vias[sizes]!.sizes).toEqual([0.8, 0.5, 0.6, 1].map(mm));
    expect([theirs.text.right, theirs.spokes[0]]).toEqual([false, 30]);
  }, 120_000);
});

describe.skipIf(!hasKicadCli)("a cell's layout as a block vs kicad-cli (D0541)", () => {
  const boards: Record<string, { make: () => Layout; holes: number }> = {
    // Three vias inside, the header's two pads.
    ...Object.fromEntries([0, 90, 30].map((rotation) => [`turned by ${rotation}°`, { make: () => boardWithFilter({ rotation }), holes: 5 }])),
    "on the other side, turned by 30°": { make: () => boardWithFilter({ rotation: 30, mirror: true }), holes: 5 },
    // Two headers, the three vias.
    "inside a block, both on top": { make: () => boardWithAmp(), holes: 7 },
    "inside a block, on its bottom": { make: () => boardWithAmp({ inner: { mirror: true, rotation: 90 } }), holes: 7 },
    "inside a block that is on the other side": { make: () => boardWithAmp({ mirror: true, rotation: 180 }), holes: 7 },
  };
  for (const [what, b] of Object.entries(boards)) {
    const slug = what.replace(/\W+/g, "-");
    it(`${what}: KiCad finds no errors either, and plots the same copper and holes`, () => {
      const db = b.make();
      expect(errors(db)).toEqual([]);
      const k = kicadDrc(slug, db);
      expect(kErrors(k)).toEqual([]);
      expect(runDrc(db, resolveRules(db)).counts.unconnected_items ?? 0).toBe(k.unconnected_items.length);
      const { dir, pcb } = written(`plot-${slug}`, db);
      kicadCliSync(["pcb", "export", "gerbers", "-o", `${dir}/`, pcb]);
      kicadCliSync(["pcb", "export", "drill", "-o", `${dir}/`, "--excellon-separate-th", "--excellon-oval-format", "alternate", pcb]);
      const kicad = readdirSync(dir).filter((n) => /\.(g..|gbr|drl)$/i.test(n)).map((n) => ({ name: n, text: readFileSync(join(dir, n), "utf8") }));
      const fn = (t: string) => /TF\.FileFunction,([^*\n]*)/.exec(t)?.[1];
      let compared = 0, holes = 0;
      for (const f of writeFabFiles(db, { name: "zhinu" }).files) {
        const other = kicad.find((x) => fn(x.text) === fn(f.text!));
        if (!other) continue;
        if (f.kind === "gerber" && !/Silk/.test(f.what)) {
          const c = compareGerberImages(parseGerber(other.text, other.name), parseGerber(f.text!, f.name));
          expect([f.what, c.onlyReference.map((o) => o.text), c.onlyCandidate.map((o) => o.text)]).toEqual([f.what, [], []]);
          compared += c.matched;
        } else if (/\.drl$/.test(f.name)) {
          const c = compareDrills([parseExcellon(other.text, other.name)], [parseExcellon(f.text!, f.name)]);
          expect([c.onlyReference, c.onlyCandidate]).toEqual([[], []]);
          holes += c.matched;
        }
      }
      console.log(`blocks oracle, ${what}: ${compared} Gerber objects and ${holes} holes the same; KiCad ${JSON.stringify(k.violations.map((v) => v.type))}, ${k.unconnected_items.length} unconnected`);
      expect(compared).toBeGreaterThan(20);
      expect(holes).toBe(b.holes);
    }, 120_000);
  }

  it("a track across the block's inner net: a short for both", () => {
    // From J1's pad: KiCad gives a track without a pad the net of what it touches (CN_CONNECTIVITY_ALGO::propagateConnections).
    const db = applyPlaceOps(boardWithFilter({ pour: false }), [{ op: "add_shape", shape: { layer: "F.Cu", net: "VIN", purpose: "track", geom: { type: "path", points: [{ x: mm(5), y: mm(18.73) }, { x: mm(27), y: mm(18.73) }, { x: mm(27), y: mm(22) }], width: mm(0.25), ends: "round" } } }], { by: "blocks-oracle", origin: "ai", at: "2026-12-25T00:00:00Z" }).db;
    expect(errors(db).join("\n")).toMatch(/A1\/SENSE/);
    expect(kErrors(kicadDrc("short", db)).join("\n")).toMatch(/short|clearance|crossing/i);
  }, 120_000);
});
