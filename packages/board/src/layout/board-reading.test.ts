/** Can a person read the board? (D0596): names by their own part, free places that solve it, rows almost in line. */
import { describe, expect, it } from "vitest";
import { describeReading, reviewReading } from "./board-reading.ts";
import { runDrc } from "./drc.ts";
import { type Cell, type Instance, LAYOUT_SCHEMA_VERSION, type Layout, type LayoutShape, topCell } from "./model.ts";
import { applyCommands, applyPlaceOps, boxGeom } from "./placement.ts";
import { resolveRules } from "./rules.ts";
import { JLC_2LAYER } from "./tech.ts";

const prov = { by: "claude-opus-5-6", origin: "ai" as const, at: "2027-01-01T00:00:00Z" };
const mm = (v: number) => Math.round(v * 1e6);
type Text = Extract<LayoutShape["geom"], { type: "text" }>;
const text = (s: string, x: number, y: number, extra: Partial<Text> = {}, layer = "F.SilkS"): LayoutShape => ({ layer, purpose: "label", geom: { type: "text", at: { x: mm(x), y: mm(y) }, text: s, size: mm(1), width: mm(1), thickness: mm(0.15), rotation: 0, mirrored: false, ...extra } });
const line = (...pts: [number, number][]): LayoutShape => ({ layer: "F.SilkS", purpose: "drawing", geom: { type: "path", points: pts.map(([x, y]) => ({ x: mm(x), y: mm(y) })), width: mm(0.12), ends: "round" } });

const pad = (n: string, x: number, w: number, h: number, shape: "roundrect" | "circle" = "roundrect") => ({ number: n, kind: "smd" as const, shape, at: { x: mm(x), y: 0 }, rotation: 0, size: { w: mm(w), h: mm(h) }, layers: ["F.Cu"], otherLayers: ["F.Mask"] });
const fab = (w: number, h: number): LayoutShape => ({ layer: "F.Fab", purpose: "drawing", geom: { ...boxGeom({ x: mm(-w / 2), y: mm(-h / 2) }, { x: mm(w / 2), y: mm(h / 2) }), filled: false } });
const CELLS: Cell[] = [
  { name: "R_0603", shapes: [fab(1.6, 0.825), line([-0.24, -0.52], [0.24, -0.52]), line([-0.24, 0.52], [0.24, 0.52])], instances: [], pads: [pad("1", -0.825, 0.8, 0.95), pad("2", 0.825, 0.8, 0.95)] },
  { name: "TestPoint_D1.0", shapes: [{ layer: "F.SilkS", purpose: "drawing", geom: { type: "circle", center: { x: 0, y: 0 }, radius: mm(0.7), width: mm(0.12), filled: false } }], instances: [], pads: [pad("1", 0, 1, 1, "circle")] },
  { name: "SOIC", shapes: [fab(4, 5)], instances: [], pads: [pad("1", -2.5, 1.5, 4), pad("2", 2.5, 1.5, 4)] },
];
const part = (name: string, cell: string, x: number, y: number, labels: LayoutShape[], more: Partial<Instance> = {}, pcb: Partial<NonNullable<Instance["pcb"]>> = {}): Instance => ({
  name, cell, at: { x: mm(x), y: mm(y) }, rotation: 0, mirror: false, mag: 1, ...more,
  pcb: { side: "top", value: "", nets: cell === "TestPoint_D1.0" ? ["N1"] : ["N1", "GND"], labels, models: [], dnp: false, testPoint: false, ...pcb },
});
const board = (instances: Instance[], more: Partial<Cell> = {}): Layout => ({
  layoutSchemaVersion: LAYOUT_SCHEMA_VERSION, technology: JLC_2LAYER, top: "board", source: { format: "zhinu", files: [] }, warnings: [],
  cells: [{ name: "board", shapes: [{ id: "s1", layer: "Edge.Cuts", purpose: "outline", geom: { ...boxGeom({ x: 0, y: 0 }, { x: mm(50), y: mm(40) }), filled: false } }], instances, vias: [], zones: [], ...more }, ...CELLS],
});
const ids = (db: Layout) => reviewReading(db).findings.map((f) => f.id);
const label = (db: Layout, n: string) => topCell(db).instances.find((i) => i.name === n)!.pcb!.labels[0]!.geom as Text;

/** R1 and TP26 as they stood on the USB signal generator's first layout (2027-01-01): which is which? */
const SIGNAL_GENERATOR = () => board([part("R1", "R_0603", 11.6, 21.2, [text("R1", 8.955, 20.4)]), part("TP26", "TestPoint_D1.0", 11.6, 24.2, [text("TP26", 10.3, 22.45)])]);

describe("names on the silkscreen (D0596)", () => {
  it("R1 read as TP26: the finding has the parts and the distances, and its place solves it in one undo step", () => {
    const db = SIGNAL_GENERATOR(), r = reviewReading(db);
    expect(r.findings).toHaveLength(1);
    const f = r.findings[0]!;
    expect(f).toMatchObject({ id: "wrong_part:TP26", severity: "warn", parts: ["TP26", "R1"], side: "top", fix: { part: "TP26", index: 0 } });
    expect(f.text).toMatch(/^TP26's name reads as R1's: it is 0(\.\d)? mm from R1 and 0\.\d mm from TP26; R1's own name is 0\.\d mm away$/);
    expect(describeReading(r)).toMatch(/Free place: move_text TP26 to x [\d.]+, y [\d.]+, rotation (0|90)[\s\S]*"parts": \["TP26"\], "only_unclear": true/);

    // By hand, at the place it gives.
    const byHand = applyPlaceOps(db, [{ op: "move_label", name: "TP26", which: "reference", at: { x: f.fix!.to.x, y: f.fix!.to.y }, rotation: f.fix!.to.rotation }], prov);
    expect(ids(byHand.db)).toEqual([]);
    // All at once, and back.
    const all = applyPlaceOps(db, [{ op: "place_labels", names: ["R1", "TP26"], only: "unclear" }], prov);
    expect(all.text[0]).toMatch(/^Names moved to where they read: TP26 \(/);
    expect(label(all.db, "TP26")).toEqual(label(byHand.db, "TP26"));
    expect(label(all.db, "R1")).toEqual(label(db, "R1"));
    expect(topCell(applyCommands(all.db, all.inverse, prov).db).instances).toEqual(topCell(db).instances);
    // The place is clear for the design check too: nothing it didn't say before (the test point's own ring is near its pad).
    const silk = (d: Layout) => runDrc(d, resolveRules(d)).findings.filter((x) => x.check.startsWith("silk")).map((x) => x.message);
    expect(silk(all.db).filter((m) => !silk(db).includes(m))).toEqual([]);
  });

  it("a name right by its own part is fine, between two parts only when it is plainly nearer its own", () => {
    expect(ids(board([part("R1", "R_0603", 10, 10, [text("R1", 10, 8.6)]), part("R2", "R_0603", 10, 14, [text("R2", 10, 12.6)])]))).toEqual([]);
    // R2's name in the gap, nearer R1.
    expect(ids(board([part("R1", "R_0603", 10, 10, [text("R1", 10, 8.4)]), part("R2", "R_0603", 10, 13, [text("R2", 10, 11.3)])]))).toEqual(["wrong_part:R2"]);
  });

  it("a small part's name beside a much larger named one isn't taken for the large one's", () => {
    expect(ids(board([part("U1", "SOIC", 10, 10, [text("U1", 10, 6)]), part("C1", "R_0603", 15.6, 10, [text("C1", 13.9, 10, { rotation: 90, size: mm(0.8), width: mm(0.8) })], { rotation: 90 })]))).toEqual([]);
  });

  it("a part whose name is far off while another's stands by it", () => {
    const r = reviewReading(board([part("R1", "R_0603", 10, 10, [text("R1", 20, 20)]), part("R2", "R_0603", 10, 13.4, [text("R2", 10, 11.8)])]));
    expect(r.findings.map((f) => f.id)).toEqual(["far_name:R1"]);
    expect(r.findings[0]!.text).toMatch(/^R1's name is 1\d(\.\d)? mm from it, and R2's is 0\.\d mm from it$/);
  });

  it("under another part, under its own body, over a covered via's hole, off the board; not what the design check says", () => {
    const u = part("U1", "SOIC", 20, 20, [text("U1", 20, 16)]);
    expect(reviewReading(board([u, part("R1", "R_0603", 20, 25, [text("R1", 20, 20)])])).findings).toMatchObject([{ id: "under_part:R1", severity: "warn", parts: ["R1", "U1"] }]);
    expect(reviewReading(board([part("U1", "SOIC", 20, 20, [text("U1", 20, 20)])])).findings).toMatchObject([{ id: "under_part:U1", severity: "hint" }]);
    const via = (tented: ("top" | "bottom")[]) => ({ at: { x: mm(10), y: mm(8.1) }, net: "GND", diameter: mm(0.6), drill: mm(0.3), from: "F.Cu", to: "B.Cu", tented });
    const r1 = part("R1", "R_0603", 10, 10, [text("R1", 10, 8.6)]);
    expect(reviewReading(board([r1], { vias: [via(["top", "bottom"])] })).findings).toMatchObject([{ id: "on_hole:R1", severity: "hint" }]);
    // Bare copper round the hole: silk_over_copper says that.
    const bare = board([r1], { vias: [via([])] });
    expect(ids(bare)).toEqual([]);
    expect(runDrc(bare, resolveRules(bare)).findings.some((x) => x.check === "silk_over_copper")).toBe(true);
    const edge = reviewReading(board([part("R1", "R_0603", 2, 10, [text("R1", 0, 10)])]));
    expect(edge.findings).toMatchObject([{ id: "off_board:R1", severity: "warn" }]);
    expect(edge.findings[0]!.fix!.to.x).toBeGreaterThan(mm(0.5));
  });

  it("more than two directions, and fitted parts with no name; a name drawn on the board counts", () => {
    const turned = (n: string, x: number, rotation: number) => part(n, "R_0603", x, 10, [text(n, x, 7.5, { rotation })]);
    // KiCad draws 180 as 0 and 270 as 90: two directions.
    expect(ids(board([turned("R1", 10, 0), turned("R2", 20, 180), turned("R3", 30, 90), turned("R4", 40, 270)]))).toEqual([]);
    const many = reviewReading(board([turned("R1", 10, 0), turned("R2", 20, 45), turned("R3", 30, 90)])).findings;
    expect(many).toMatchObject([{ id: "directions:top", severity: "hint", parts: ["R2"] }]);

    const bare = board([part("R1", "R_0603", 10, 10, []), part("R2", "R_0603", 20, 10, [], {}, { dnp: true }), part("R3", "R_0603", 30, 10, [], {}, { excludeFromBom: true })]);
    expect(reviewReading(bare).findings).toMatchObject([{ id: "no_name:top", parts: ["R1"] }]);
    topCell(bare).shapes.push(text("R1", 10, 8.6));
    expect(ids(bare)).toEqual([]);
    // A pin's name by a part is not a part's name.
    topCell(bare).shapes.push(text("GND", 10, 11.4));
    expect(ids(bare)).toEqual([]);
  });

  it("a misleading name that is a drawn text: says its id and how to move it, not that there is no place", () => {
    const db = board([part("R1", "R_0603", 10, 10, [text("R1", 10, 8.6)]), part("TP1", "TestPoint_D1.0", 10, 13.5, [])]);
    topCell(db).shapes.push({ ...text("TP1", 10, 11.3), id: "s9" });
    const r = reviewReading(db);
    expect(r.findings).toMatchObject([{ id: "wrong_part:TP1", drawnId: "s9" }]);
    expect(describeReading(r)).toMatch(/It is a text drawn on the board \(s9\), not the part's own name: place_parts moves it \(edit_drawn\)/);
  });

  it("bare vias are named, to be asked; covered ones and stitching vias aren't", () => {
    const via = (tented: ("top" | "bottom")[], stitch?: string) => ({ at: { x: mm(30), y: mm(30) }, net: null, diameter: mm(0.6), drill: mm(0.3), from: "F.Cu", to: "B.Cu", tented, ...(stitch ? { stitch } : {}) });
    const read = (vias: ReturnType<typeof via>[]) => reviewReading(board([part("R1", "R_0603", 10, 10, [text("R1", 10, 8.6)])], { vias }));
    const r = read([via([]), via([]), via(["top", "bottom"])]);
    expect(r).toMatchObject({ findings: [], bareVias: { bare: 2, of: 3 } });
    expect(describeReading(r)).toMatch(/every one by its own part\.\nMost vias are bare: 2 of 3 [\s\S]*ask the person, and change none by yourself/);
    expect(describeReading(read([via([]), via(["top", "bottom"])]))).toMatch(/Some vias are bare: 1 of 2 have no solder mask over them\. It may be meant/);
    for (const vias of [[], [via(["top", "bottom"])], [via(["bottom"])], [via([], "fence")]]) expect(read(vias)).not.toHaveProperty("bareVias");
  });

  it("no free place: says to make room", () => {
    const db = SIGNAL_GENERATOR();
    topCell(db).shapes.push({ id: "art", layer: "F.SilkS", purpose: "drawing", geom: { ...boxGeom({ x: mm(5), y: mm(25.2) }, { x: mm(20), y: mm(30) }), filled: true } });
    for (const [x, y] of [[8, 24], [15, 24], [15, 21], [8, 22], [15, 22.5], [11.6, 18.6]] as const) topCell(db).shapes.push(text("GND+5V", x, y, {}, "F.SilkS"));
    const r = reviewReading(db), f = r.findings.find((x) => x.id === "wrong_part:TP26")!;
    expect(f.fix).toBeUndefined();
    expect(describeReading(r)).toMatch(/No free place within 2 mm of TP26: make room/);
  });
});

describe("rows (D0596), hints only", () => {
  const row = (xs: number[], ys = xs.map(() => 10)) => board(xs.map((x, k) => part(`R${k + 1}`, "R_0603", x, ys[k]!, [text(`R${k + 1}`, x, ys[k]! - 1.4)])));
  it("almost in line, almost evenly spaced; clearly apart is meant", () => {
    expect(ids(row([10, 14, 18]))).toEqual([]);
    expect(reviewReading(row([10, 14, 18], [10, 10.127, 10.127])).findings).toMatchObject([{ id: "off_line:R1-R2", severity: "hint", parts: ["R1", "R2"], text: expect.stringMatching(/0\.127 mm out of line: align them \(to centre-y\)/) }]);
    expect(ids(row([10, 14, 18], [10, 10.6, 10]))).toEqual([]);
    expect(reviewReading(row([10, 14, 18.13])).findings).toMatchObject([{ id: "uneven_row:R1", severity: "hint", parts: ["R1", "R2", "R3"], text: expect.stringMatching(/4, 4\.13 mm apart: distribute them along x/) }]);
    expect(ids(row([10, 14, 19]))).toEqual([]);
    // The fix it names.
    const even = applyPlaceOps(row([10, 14, 18.13]), [{ op: "distribute", names: ["R1", "R2", "R3"], axis: "x" }], prov);
    expect(ids(even.db)).toEqual([]);
  });
});
