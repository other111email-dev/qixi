/** The maker's pads in a library cell (D0556): plain numbers → the footprint a part is placed with, or KiCad's and why. */
import { describe, expect, it } from "vitest";
import { Engine } from "./engine.ts";
import { genericLibrary } from "./generic-library.ts";
import { standAlike } from "./footprint-compare.ts";
import { footprintLandInput, footprintSource } from "./cell-output.ts";
import { LibraryCell, placeCell } from "./library.ts";
import { makerFootprint, type MakerResult } from "./maker-footprint.ts";
import { type Project, SCHEMA_VERSION } from "./model.ts";
import { loadProject, saveProject } from "./storage.ts";

const SHEET = "t.kicad_sch";
const empty = (): Project => ({
  schemaVersion: SCHEMA_VERSION, name: "t", rootFile: SHEET, warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
  sheets: { [SHEET]: { file: SHEET, uuid: "s", libSymbols: {}, symbols: [], wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], notes: [], paper: { x: 297, y: 210 }, busAliases: {} } },
});
const D = genericLibrary().cells["D"]!, IC = genericLibrary().cells["R"]!;
const KICAD = "Diode_SMD:D_SMF";
const good = { page: 3, land: { G: 2, Y: 1.2, X: 1.2 }, body: { L: 2.8, W: 1.8, over: [3.5, 4] } };
/** A made-up diode with the maker's pads (test data). */
const cell = (maker: unknown, over: Partial<LibraryCell> = {}) => LibraryCell.parse({
  ...D, name: "TD1", role: "family", revision: 2, revisions: [], parameters: { package: { type: "choice", choices: ["SOD-123FL"], default: "SOD-123FL" } },
  views: { footprint: { byPackage: { "SOD-123FL": { footprint: KICAD } }, generator: { id: "zhinu.ipc7351b", version: 1, settings: { packages: { "SOD-123FL": { maker } } } } } }, ...over,
});
const make = (maker: unknown, c = cell(maker)) => makerFootprint("fam", c, "SOD-123FL");
const ok = (r: MakerResult) => { if (!r.asked || r.why !== undefined) throw new Error(r.asked ? r.why : "not asked"); return r; };
const why = (maker: unknown) => { const r = make(maker); return r.asked ? r.why : "not asked"; };
const box = (r: MakerResult) => ok(r).footprint.pads.map(({ number, x, y, w, h }) => [number, x, y, w, h]);

describe("the maker's pads (D0556)", () => {
  it("two pads from gap, length and width, exactly the maker's numbers", () => {
    const r = ok(make(good));
    expect(box(r)).toEqual([["1", -1.6, 0, 1.2, 1.2], ["2", 1.6, 0, 1.2, 1.2]]);
    expect(r.footprint.pads.every((p) => p.shape === "rect")).toBe(true);
    expect(r.footprint.from).toEqual({ library: "fam", cell: "TD1", package: "SOD-123FL", revision: 2, page: 3, kicad: KICAD });
    expect(r.libId).toMatch(/^Qixi_Parts:TD1_SOD-123FL_[0-9a-f]{8}$/);
    expect(r.notes).toEqual([]);
  });

  it("the same pads however the maker says them; a range is its middle", () => {
    for (const land of [{ G: 2, Z: 4.4, X: 1.2 }, { Z: 4.4, Y: 1.2, X: 1.2 }, { C: 3.2, Y: 1.2, X: 1.2 }, { C: 3.2, G: 2, X: 1.2 }, { C: 3.2, Z: 4.4, X: 1.2 }, { G: [1.9, 2.1], Y: [1.1, 1.3], X: [1, 1.4], Z: 4.4, C: 3.2 }]) expect(box(make({ ...good, land }))).toEqual(box(make(good)));
  });

  it("the name says the numbers: the same pads are the same footprint, others have another name", () => {
    expect(ok(make(good)).libId).toBe(ok(make(good, cell(good, { revision: 7 }))).libId);
    expect(ok(make({ ...good, land: { ...good.land, G: 2.1 } })).libId).not.toBe(ok(make(good)).libId);
  });

  it("anything missing or odd keeps KiCad's, and says what", () => {
    expect(why({ ...good, land: { Y: 1.2, X: 1.2 } })).toMatch(/needs two of gap/);
    expect(why({ ...good, land: { G: 2, Y: 1.2 } })).toMatch(/pad width \(X\) is missing/);
    expect(why({ ...good, land: { ...good.land, Z: 4.6 } })).toMatch(/don't agree: the length over both pads \(Z\) is 4.6 mm, but 4.4 mm/);
    expect(why({ ...good, page: undefined })).toMatch(/can't be read: page/);
    expect(why({ ...good, body: { L: 2.8 } })).toMatch(/body/);
    expect(why({ ...good, drill: 1 })).toMatch(/can't be read/);
    expect(why({ page: 3, body: good.body, pads: [{ number: "1", x: -1.6, y: 0, w: 1.2, h: 1.2 }] })).toBe("no pad for pin 2");
    expect(why({ page: 3, body: good.body, pads: [{ number: "1", x: -0.5, y: 0, w: 1, h: 1 }, { number: "2", x: 0.5, y: 0, w: 1, h: 1 }] })).toBe("pads 1 and 2 are 0 mm apart");
    expect(why({ ...good, pads: [{ number: "1", x: 0, y: 0, w: 1, h: 1 }] })).toMatch(/given twice/);
  });

  it("silkscreen by rule: the body's outline, 0.2 mm clear of the pads, and a bar at the cathode", () => {
    const silk = (r: MakerResult) => ok(r).footprint.lines.filter((l) => l.layer === "F.SilkS");
    const lines = silk(make(good)), pads = ok(make(good)).footprint.pads;
    // Body 2.8 × 1.8: top and bottom run the whole way at 0.11 mm out; each side is cut around its pad.
    expect(lines.filter((l) => l.a.y === l.b.y).map((l) => [Math.abs(l.a.y), Math.abs(l.b.x - l.a.x)])).toEqual([[1.01, 3.02], [1.01, 3.02]]);
    const bar = lines.at(-1)!;
    expect([bar.a, bar.b]).toEqual([{ x: -2.46, y: -0.6 }, { x: -2.46, y: 0.6 }]); // pad 1 (K) ends at -2.2
    const clear = (l: (typeof lines)[number], p: (typeof pads)[number]) => Math.hypot(
      Math.max(0, Math.min(l.a.x, l.b.x) - p.x - p.w / 2, p.x - p.w / 2 - Math.max(l.a.x, l.b.x)),
      Math.max(0, Math.min(l.a.y, l.b.y) - p.y - p.h / 2, p.y - p.h / 2 - Math.max(l.a.y, l.b.y)),
    ) - l.width / 2;
    for (const l of lines) for (const p of pads) expect(clear(l, p)).toBeGreaterThan(0.2 - 1e-6);
    // The mark follows the pad asked for; a part with nothing to mark has none.
    expect(silk(make({ ...good, mark: "2" })).at(-1)!.a.x).toBe(2.46);
    const r = cell(good, { symbol: IC.symbol });
    expect(silk(make(good, r))).toHaveLength(lines.length - 1);
    expect(ok(make(good, r)).footprint.polys.filter((p) => p.layer === "F.SilkS")).toEqual([]);
  });

  it("more pads: a triangle at pad 1, pointing at it from outside", () => {
    const pads = [{ number: "1", x: -1, y: -0.95, w: 0.8, h: 0.6 }, { number: "2", x: -1, y: 0.95, w: 0.8, h: 0.6 }, { number: "3", x: 1, y: 0, w: 0.8, h: 0.6 }];
    const tri = ok(make({ page: 1, body: { L: 1.3, W: 2.9 }, pads })).footprint.polys.find((p) => p.layer === "F.SilkS")!;
    expect(tri.pts).toEqual([{ x: -1.66, y: -0.95 }, { x: -1.96, y: -1.1 }, { x: -1.96, y: -0.8 }]);
  });

  it("leads longer than the pads are said, not hidden", () => {
    expect(ok(make({ ...good, body: { ...good.body, over: [3.5, 4.6] } })).notes).toEqual(["The longest part (4.6 mm) ends past the maker's pads (4.4 mm over them)"]);
  });

  it("rows of leads, an empty place, and an exposed pad, numbered anticlockwise from the top left", () => {
    const pins = (n: number) => LibraryCell.parse({ ...cell(undefined), symbol: { ...IC.symbol, pins: Array.from({ length: n }, (_, i) => ({ ...IC.symbol.pins[0]!, number: String(i + 1), name: "~" })) } });
    const at = (n: number, maker: unknown) => { const c = pins(n); return makerFootprint("fam", LibraryCell.parse({ ...c, views: cell(maker).views }), "SOD-123FL"); };
    const body = { L: 1.6, W: 2.9, over: 2.8 };
    expect(box(at(5, { page: 1, body, land: { C: 2.6, Y: 1, X: 0.6, P: 0.95 }, leads: { rows: 3, omit: [5] } })).map((p) => p.slice(0, 3))).toEqual([["1", -1.3, -0.95], ["2", -1.3, 0], ["3", -1.3, 0.95], ["4", 1.3, 0.95], ["5", 1.3, -0.95]]);
    const ep = ok(at(5, { page: 1, body: { L: 2, W: 2 }, land: { C: 2, Y: 0.6, X: 0.3, P: 0.65, X2: 0.9, Y2: 1.6 }, leads: { rows: 2, ep: true } }));
    expect(ep.footprint.pads.at(-1)).toMatchObject({ number: "5", x: 0, y: 0, w: 0.9, h: 1.6, heatsink: true, layers: ["F.Cu", "F.Mask"] });
    expect(ep.footprint.paste).toHaveLength(4);
    const no = at(8, { page: 1, body: { L: 4, W: 3 }, land: { C: 4, Y: 0.6, X: 0.3, P: 0.5 }, leads: { rows: 2, cols: 2 } });
    expect(no.asked && no.why).toMatch(/isn't square/);
  });

  it("a thermal pad: paste as the datasheet draws it, never windows of ours; one large opening and a pad without a pin are said", () => {
    const c = LibraryCell.parse({ ...cell(undefined), symbol: { ...IC.symbol, pins: ["1", "2"].map((number) => ({ ...IC.symbol.pins[0]!, number, name: "~" })) } });
    const at = (maker: unknown) => ok(makerFootprint("fam", LibraryCell.parse({ ...c, views: cell(maker).views }), "SOD-123FL"));
    const pads = [{ number: "1", x: -2.7, y: 0, w: 0.6, h: 1.5 }, { number: "2", x: 2.7, y: 0, w: 0.6, h: 1.5 }, { number: "3", x: 0, y: 0, w: 3.4, h: 3.4 }], entry = { page: 4, pads, body: { L: 5, W: 5 } };
    const whole = at(entry);
    expect(whole.footprint.pads[2]!.layers).toContain("F.Paste");
    expect(whole.footprint.paste).toEqual([]);
    expect(whole.notes).toEqual([
      "Pad 3 (3.4 x 3.4 mm) gets one solder paste opening as large as itself: no smaller ones are given for it. Look in the datasheet before you order a stencil",
      "Pad 3 has no pin in the symbol, so nothing connects it: look in the datasheet what it belongs to",
    ]);
    const windows = [{ x: -0.8, y: 0, w: 1.2, h: 2.8 }, { x: 0.8, y: 0, w: 1.2, h: 2.8 }], drawn = at({ ...entry, paste: windows });
    expect(drawn.footprint.pads.map((p) => p.layers.includes("F.Paste"))).toEqual([true, true, false]);
    expect(drawn.footprint.paste.map(({ number, x, w, h, shape, layers }) => ({ number, x, w, h, shape, layers }))).toEqual(windows.map(({ x, w, h }) => ({ number: "", x, w, h, shape: "rect", layers: ["F.Paste"] })));
    expect(drawn.notes).toHaveLength(1);
    expect(drawn.libId).not.toBe(whole.libId);
    const off = makerFootprint("fam", LibraryCell.parse({ ...c, views: cell({ ...entry, paste: [{ x: 1.6, y: 0, w: 1, h: 1 }] }).views }), "SOD-123FL");
    expect(off.asked && off.why).toBe("a paste opening at 1.6, 0 lies on no pad");
    // An exposed pad by its two sizes: our usual four openings, said too.
    const ep = at({ page: 1, body: { L: 2, W: 2 }, land: { C: 2, Y: 0.6, X: 0.3, X2: 0.9, Y2: 1.6 }, leads: { rows: 1, ep: true } });
    expect(ep.notes).toEqual([expect.stringContaining("four solder paste openings by Qixi's rule"), expect.stringMatching(/^Pad 3 has no pin/)]);
    expect(placeCell({ name: "fam" }, LibraryCell.parse({ ...c, views: cell(entry).views })).footprintNotes).toEqual(whole.notes);
  });

  it("slots and holes: a USB-C socket (TYPE-C-31-M-12, Korean Hroparts Elec, drawing A of 2020-12-08)", () => {
    const entry = {"page": 1, "pads": [{"number": "A1", "x": -3.2, "y": -3.675, "w": 0.6, "h": 1.14}, {"number": "B12", "x": -3.2, "y": -3.675, "w": 0.6, "h": 1.14}, {"number": "A4", "x": -2.4, "y": -3.675, "w": 0.6, "h": 1.14}, {"number": "B9", "x": -2.4, "y": -3.675, "w": 0.6, "h": 1.14}, {"number": "B8", "x": -1.75, "y": -3.675, "w": 0.3, "h": 1.14}, {"number": "A5", "x": -1.25, "y": -3.675, "w": 0.3, "h": 1.14}, {"number": "B7", "x": -0.75, "y": -3.675, "w": 0.3, "h": 1.14}, {"number": "A6", "x": -0.25, "y": -3.675, "w": 0.3, "h": 1.14}, {"number": "A7", "x": 0.25, "y": -3.675, "w": 0.3, "h": 1.14}, {"number": "B6", "x": 0.75, "y": -3.675, "w": 0.3, "h": 1.14}, {"number": "A8", "x": 1.25, "y": -3.675, "w": 0.3, "h": 1.14}, {"number": "B5", "x": 1.75, "y": -3.675, "w": 0.3, "h": 1.14}, {"number": "B4", "x": 2.4, "y": -3.675, "w": 0.6, "h": 1.14}, {"number": "A9", "x": 2.4, "y": -3.675, "w": 0.6, "h": 1.14}, {"number": "B1", "x": 3.2, "y": -3.675, "w": 0.6, "h": 1.14}, {"number": "A12", "x": 3.2, "y": -3.675, "w": 0.6, "h": 1.14}, {"number": "S1", "x": -4.325, "y": -3.105, "w": 1.1, "h": 2.2, "slot": {"w": 0.6, "h": 1.7}}, {"number": "S1", "x": 4.325, "y": -3.105, "w": 1.1, "h": 2.2, "slot": {"w": 0.6, "h": 1.7}}, {"number": "S1", "x": -4.325, "y": 1.075, "w": 1.1, "h": 1.9, "slot": {"w": 0.6, "h": 1.4}}, {"number": "S1", "x": 4.325, "y": 1.075, "w": 1.1, "h": 1.9, "slot": {"w": 0.6, "h": 1.4}}], "holes": [{"x": -2.89, "y": -2.605, "d": 0.6}, {"x": 2.89, "y": -2.605, "d": 0.6}], "differs": "0.25 mm of copper around the shell slots (the maker draws 0.15), for JLCPCB's limits", "body": {"L": 8.94, "W": 7.35}};
    const numbers = [...new Set(entry.pads.map((p) => p.number))];
    const at = (maker: unknown) => makerFootprint("fam", LibraryCell.parse({ ...cell(maker), symbol: { ...IC.symbol, pins: numbers.map((number) => ({ ...IC.symbol.pins[0]!, number, name: "~" })) } }), "SOD-123FL");
    const no = (over: object) => { const r = at({ ...entry, ...over }); return r.asked ? r.why : "not asked"; };
    const r = ok(at(entry)), front = r.footprint.pads.filter((p) => p.number === "S1" && p.y > 0);
    expect(front).toEqual([-4.325, 4.325].map((x) => ({ number: "S1", x, y: 1.075, w: 1.1, h: 1.9, shape: "oval", layers: ["*.Cu", "*.Mask"], drill: { w: 0.6, h: 1.4 } })));
    expect(r.footprint.holes).toEqual([{ x: -2.89, y: -2.605, d: 0.6 }, { x: 2.89, y: -2.605, d: 0.6 }]);
    // Said, since it isn't the maker's: in the notes and in the footprint's own description.
    expect(r.notes).toEqual([expect.stringMatching(/^Not as the maker draws it: 0\.25 mm/)]);
    expect(r.footprint.description).toMatch(/but 0\.25 mm of copper/);
    // Silkscreen stays clear of the slots' copper.
    for (const l of r.footprint.lines) for (const p of front) expect(Math.abs(l.a.x - p.x) < p.w / 2 && Math.min(l.a.y, l.b.y) < p.y + p.h / 2 && Math.max(l.a.y, l.b.y) > p.y - p.h / 2).toBe(false);
    // Shared pads don't hide which way round it stands; a mirrored one and one turned by half don't pass.
    const pads = r.footprint.pads, turned = (x: number, y: number) => pads.map((p) => ({ ...p, x: x * p.x, y: y * p.y }));
    expect([standAlike(pads, turned(1, 1.05)), standAlike(pads, turned(-1, 1)), standAlike(pads, turned(-1, -1))]).toEqual([true, false, false]);
    const slot = (w: number, h: number) => entry.pads.map((p) => (p.number === "S1" ? { ...p, slot: { w, h } } : p));
    expect(no({ pads: slot(1.1, 1.4) })).toBe("the hole in pad S1 leaves no copper around it");
    expect(no({ holes: [{ x: -2.89, y: -2.9, d: 0.6 }] })).toMatch(/^the hole at -2\.89, -2\.9 is 0 mm from pad A1$/);
    // Two contacts share a pad only when it is the same pad.
    expect(no({ pads: entry.pads.map((p) => (p.number === "B12" ? { ...p, x: -3.1 } : p)) })).toBe("pads A1 and B12 are 0 mm apart");
  });

  it("placing takes the maker's, or KiCad's when asked for or when the maker's aren't complete", () => {
    const c = cell(good), lib = { name: "fam" };
    const mine = placeCell(lib, c);
    expect(mine.fields["Footprint"]).toBe(ok(make(good)).libId);
    expect(mine.footprint?.pads).toHaveLength(2);
    const theirs = placeCell(lib, c, { footprint: "kicad" });
    expect(theirs.fields["Footprint"]).toBe(KICAD);
    expect(theirs.footprint?.name).toBe(mine.footprint?.name);
    const part = placeCell(lib, cell({ ...good, land: { X: 1 } }));
    expect(part).toMatchObject({ fields: { Footprint: KICAD }, footprintWhy: expect.stringMatching(/needs two of/) });
    expect(part.footprint).toBeUndefined();
  });

  it("a Qixi from before reads past it: no generated footprint, KiCad's name placed", () => {
    const c = cell(good);
    expect(footprintLandInput(c, "SOD-123FL")).toBeUndefined();
    expect(footprintSource(c, "SOD-123FL")).toEqual({ source: "stored", stored: KICAD });
  });

  it("the design keeps the footprint through saving, opening and undoing", () => {
    let n = 0;
    const e = new Engine(empty(), { now: () => new Date(Date.UTC(2026, 0, 1)).toISOString(), newId: () => `u${++n}` });
    const c = cell(good), p = placeCell({ name: "fam" }, c);
    const put = (x: number) => e.dispatch({ kind: "human", id: "Ben" }, { type: "libraries.place", args: { sheet: SHEET, libSymbol: p.symbol, at: { x, y: 50.8 }, fields: p.fields, binding: p.binding, footprint: p.footprint } });
    put(50.8), put(76.2);
    const id = p.fields["Footprint"]!;
    expect(Object.keys(e.state.libraries!.footprints!)).toEqual([id]);
    const files = saveProject(e.state);
    expect(files["schematic.jsonl"]!.split("\n").filter((l) => l.includes('"kind":"footprint"'))).toHaveLength(1);
    const back = loadProject(files).project;
    expect(back.libraries).toEqual(e.state.libraries);
    expect(saveProject(back)["schematic.jsonl"]).toBe(files["schematic.jsonl"]);
    // An undone placing leaves it: the other part, and a redo, still find it.
    e.undo({ kind: "human", id: "Ben" });
    expect(e.state.sheets[SHEET]!.symbols).toHaveLength(1);
    expect(Object.keys(e.state.libraries!.footprints!)).toEqual([id]);
  });
});
