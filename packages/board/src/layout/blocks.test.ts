/** Another cell's layout placed as one block (D0541): everything that reads copper sees what is in it. */
import { describe, expect, it, vi } from "vitest";
import { writeFabFiles } from "../fab/write.ts";
import { ratsnest } from "./autoplace.ts";
import { AMP_NETS, BOARD_NETS, boardWithAmp, boardWithFilter, filterLayout } from "./block-fixtures.ts";
import { blockCells, blockCopy, blockFits, blockProblems, blocksIn, expandBlocks } from "./blocks.ts";
import { boardFromLayout } from "./board-view.ts";
import { validateLayout } from "./commands.ts";
import { collectDrcItems, runDrc } from "./drc.ts";
import { flipOriginals, flippedCell, oldFlippedCell } from "./flip.ts";
import { instanceXform } from "./geometry.ts";
import { ensureLayoutIds, layoutFromLines, layoutToLines } from "./layout-jsonl.ts";
import { lvsPcb } from "./lvs.ts";
import { type Cell, type Layout, migrateLayout } from "./model.ts";
import { readOldLayout } from "./old-layout.ts";
import { applyPlaceOps, type PlaceOp } from "./placement.ts";
import { fillZones } from "./pour.ts";
import { pointInPolys } from "./poly.ts";
import { autoroute } from "./route.ts";
import { resolveRules } from "./rules.ts";
import { writeDsn } from "./specctra.ts";
import { JLC_4LAYER } from "./tech.ts";

// Pours are filled and routes found in these: seconds each on a busy computer.
vi.setConfig({ testTimeout: 60_000 });

const mm = (v: number) => Math.round(v * 1e6);
const P = (x: number, y: number) => ({ x: mm(x), y: mm(y) });
const prov = { by: "test", origin: "human" as const, at: "2026-12-25T00:00:00Z" };
const topOf = (db: Layout) => db.cells.find((c) => c.name === db.top)!;
const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
/** Errors but the connections still to make: the fixture is not routed. */
const errors = (db: Layout) => runDrc(db, resolveRules(db)).findings.filter((f) => f.severity === "error" && f.check !== "unconnected_items").map((f) => `${f.check}: ${f.message}`);
const op = (db: Layout, ...ops: PlaceOp[]) => applyPlaceOps(db, ops, prov).db;
const track = (net: string, layer: string, ...points: { x: number; y: number }[]): PlaceOp => ({ op: "add_shape", shape: { layer, net, purpose: "track", geom: { type: "path", points, width: mm(0.25), ends: "round" } } });

describe("a cell's layout as a block", () => {
  it("is taken apart into its parts, tracks, vias and pours at its place, on the parent's nets and nets of its own", () => {
    const db = boardWithFilter(), top = topOf(expandBlocks(db));
    expect(validateLayout(db)).toEqual([]);
    expect(top.instances.map((i) => i.name)).toEqual(["J1", "R1", "A1/R1", "A1/R2"]);
    expect(top.instances.find((i) => i.name === "A1/R1")!.pcb!.nets).toEqual(["VIN", "A1/SENSE"]);
    // The filter's middle (10, 5) lies at (30, 20): R1 at (5, 5) comes to (25, 20).
    expect(top.instances.find((i) => i.name === "A1/R1")!.at).toEqual(P(25, 20));
    expect(top.vias!.map((v) => v.net)).toEqual(["A1/SENSE", "A1/SENSE", "GND"]);
    expect(top.zones).toHaveLength(2);
    expect(top.shapes.filter((s) => s.layer === "Edge.Cuts")).toHaveLength(1);
    expect(top.instances.find((i) => i.name === "A1/R1")!.pcb!.labels[0]!.geom).toMatchObject({ text: "A1/R1" });
    expect(expandBlocks(filterLayout())).toEqual(filterLayout());
  });

  it("turns as one", () => {
    const db = op(boardWithFilter(), { op: "rotate", names: ["A1"], by: 90 });
    const top = topOf(expandBlocks(db)), r1 = top.instances.find((i) => i.name === "A1/R1")!;
    // Counter-clockwise on a board with y down: 5 mm left of the middle comes to 5 mm below it.
    expect([r1.at, r1.rotation]).toEqual([P(30, 25), 90]);
    // The tracks still end on its pads.
    expect(errors(fillZones(db, resolveRules(db)).db)).toEqual([]);
  });

  it("gives an inner net another name when the board has one called that", () => {
    const db = boardWithFilter();
    topOf(db).shapes.push({ id: "x", layer: "F.Cu", net: "A1/SENSE", purpose: "track", geom: { type: "path", points: [P(2, 2), P(4, 2)], width: mm(0.25), ends: "round" } });
    expect(topOf(expandBlocks({ ...db })).vias!.map((v) => v.net)).toEqual(["A1/SENSE~2", "A1/SENSE~2", "GND"]);
  });
});

describe("what reads the copper", () => {
  it("the design check finds a short with a block's track, via and pour, and none on a good board", () => {
    const db = boardWithFilter();
    expect(errors(db)).toEqual([]);
    expect(errors(op(db, track("VIN", "B.Cu", P(30, 18), P(30, 22)))).join("\n")).toMatch(/A1\/SENSE/);
    expect(errors(op(db, track("VIN", "F.Cu", P(28, 18), P(28, 22)))).join("\n")).toMatch(/A1\/SENSE/);
    expect(errors(op(boardWithFilter({ pour: false }), track("VIN", "B.Cu", P(22, 16.5), P(38, 16.5)))).join("\n")).toMatch(/GND/);
  });

  it("the board's pour keeps clear of the block's tracks, and joins its ground", () => {
    const db = boardWithFilter(), rules = resolveRules(db);
    const fill = topOf(db).zones![0]!.fills.map((f) => f.points);
    expect(pointInPolys(fill, P(30, 20), false)).toBe(false); // on A1/SENSE's bottom track
    expect(pointInPolys(fill, P(30, 30), false)).toBe(true);
    // Its own ground isn't cut out: the block's pour and the board's are one.
    expect(pointInPolys(fill, P(30, 17), false)).toBe(true);
    // Another net's pour stays clear of the block's pour.
    const other = clone(db);
    topOf(other).zones![0]!.net = "VIN";
    const cut = topOf(fillZones(other, rules).db).zones![0]!.fills.map((f) => f.points);
    expect(pointInPolys(cut, P(30, 17), false)).toBe(false);
    expect(errors(fillZones(other, rules).db).filter((e) => /short|spacing/i.test(e))).toEqual([]);
    // The block's own pour is as it was filled.
    expect(topOf(fillZones(db, rules).db).zones).toHaveLength(1);
  });

  it("the ratsnest and the autorouter go to the pads inside", async () => {
    const db = boardWithFilter();
    const lines = ratsnest(db);
    expect(lines.length).toBeGreaterThan(0);
    expect(new Set(lines.map((l) => l.net))).toEqual(new Set(["VIN"].concat(lines.some((l) => l.net === "GND") ? ["GND"] : [])));
    const r = await autoroute(db, resolveRules(db));
    expect(r.unrouted, r.text).toBe(0);
    const after = op(db, ...r.ops);
    const done = fillZones(after, resolveRules(after)).db;
    expect(ratsnest(done)).toEqual([]);
    expect(errors(done)).toEqual([]);
  });

  it("the schematic comparison goes through the part's pins", () => {
    const wrong = (db: Layout, nets = BOARD_NETS) => lvsPcb(db, nets, { schematicParts: ["J1", "R1", "A1"] }).findings.filter((f) => !/open|unconnected|not connected|pieces/i.test(`${f.check} ${f.message}`)).map((f) => f.message);
    expect(wrong(boardWithFilter())).toEqual([]);
    // Pin 2 on another net than the schematic says.
    expect(wrong(boardWithFilter({ nets: { "/IN": "VIN", GND: "VIN" } })).length).toBeGreaterThan(0);
    // No such pin inside.
    expect(wrong(boardWithFilter(), BOARD_NETS.map((n) => ({ ...n, nodes: n.nodes.map((x) => (x.ref === "A1" && x.pin === "2" ? { ...x, pin: "3" } : x)) }))).length).toBeGreaterThan(0);
  });

  describe("no pin of a block is passed over (review)", () => {
    const missing = (db: Layout, nets: typeof BOARD_NETS) => lvsPcb(db, nets, { schematicParts: ["J1", "R1", "A1"] }).findings.filter((f) => /\bA1\b(?!\/)/.test(f.message)).map((f) => f.message);
    const withPin = (net: string, pin: string) => BOARD_NETS.map((n) => (n.name === net ? { ...n, nodes: [...n.nodes, { ref: "A1", pin }] } : n));
    const onSame = (): Layout => {
      const db = clone(boardWithFilter());
      topOf(db).instances.find((i) => i.name === "A1")!.block!.pins["3"] = "/IN";
      return db;
    };
    it("a connected pin with nothing behind it shows as missing; an unconnected one doesn't", () => {
      expect(missing(boardWithFilter(), BOARD_NETS)).toEqual([]);
      expect(missing(boardWithFilter(), withPin("VIN", "9")).join()).toMatch(/A1/);
      expect(missing(boardWithFilter(), [...BOARD_NETS, { name: "unconnected-(A1-NC-Pad9)", nodes: [{ ref: "A1", pin: "9" }] }])).toEqual([]);
    });
    it("two pins on one inside net and on two nets here is reported, in either order", () => {
      const nets = withPin("GND", "3");
      expect(missing(onSame(), withPin("VIN", "3"))).toEqual([]);
      expect(missing(onSame(), nets).join()).toMatch(/A1/);
      expect(missing(onSame(), [...nets].reverse()).join()).toMatch(/A1/);
    });
    it("an unconnected pin first in the list doesn't take the net from the connected one", () => {
      const nc = { name: "unconnected-(A1-Pad3)", nodes: [{ ref: "A1", pin: "3" }] };
      const all = (nets: typeof BOARD_NETS) => lvsPcb(onSame(), nets, { schematicParts: ["J1", "R1", "A1"] }).findings.map((f) => f.message).sort();
      expect(all([nc, ...BOARD_NETS])).toEqual(all(BOARD_NETS));
      expect(all([...BOARD_NETS, nc])).toEqual(all(BOARD_NETS));
    });
  });

  it("an array inside a turned block turns with it", () => {
    const child = filterLayout(), r1 = topOf(child).instances.find((i) => i.name === "R1")!;
    r1.array = { cols: 2, rows: 2, col: { x: mm(1), y: 0 }, row: { x: 0, y: mm(3) } };
    const got = topOf(expandBlocks(boardWithFilter({ child, rotation: 90, pour: false }))).instances.find((i) => i.name === "A1/R1")!.array!;
    const flat = topOf(expandBlocks(boardWithFilter({ child, rotation: 0, pour: false }))).instances.find((i) => i.name === "A1/R1")!.array!;
    expect([flat.col, flat.row]).toEqual([{ x: mm(1), y: 0 }, { x: 0, y: mm(3) }]);
    // As the block's own places turn: a point 1 mm to the right goes where the layout's turn takes it.
    const t = instanceXform({ at: { x: 0, y: 0 }, rotation: 90, mirror: false, mag: 1 } as never);
    expect([got.col, got.row]).toEqual([t({ x: mm(1), y: 0 }), t({ x: 0, y: mm(3) })]);
  });

  it("the board view, the Gerbers and the drill file have it", () => {
    const db = boardWithFilter(), b = boardFromLayout(db);
    expect(b.footprints.map((f) => f.refdes)).toEqual(["J1", "R1", "A1/R1", "A1/R2"]);
    expect(b.vias).toHaveLength(3);
    // The same files as of the board drawn flat.
    const files = (d: Layout) => writeFabFiles(d, { name: "x", date: "2026-12-25T00:00:00Z" }).files.map((f) => [f.name, f.text]);
    expect(files(db)).toEqual(files(expandBlocks(db)));
    expect(files(db).find(([n]) => /B_Cu/.test(n!))![1]).toContain("A1/SENSE");
  });
});

describe("moving", () => {
  it("moves as one, and nothing inside moves alone", () => {
    const db = op(boardWithFilter(), { op: "move", names: ["A1"], by: P(3, -4) });
    expect(topOf(expandBlocks(db)).instances.find((i) => i.name === "A1/R1")!.at).toEqual(P(28, 16));
    expect(() => op(db, { op: "move", names: ["A1/R1"], by: P(1, 0) })).toThrow(/A1/);
  });
  it("flips to the other side as one, and back to where it was", () => {
    const db = boardWithFilter(), there = op(db, { op: "flip", names: ["A1"] });
    const a1 = topOf(there).instances.find((i) => i.name === "A1")!;
    expect([a1.mirror, a1.at, a1.rotation]).toEqual([true, P(30, 20), 0]);
    const top = topOf(expandBlocks(there)), r1 = top.instances.find((i) => i.name === "A1/R1")!;
    expect([r1.pcb!.side, r1.at, r1.cell]).toEqual(["bottom", P(25, 20), "R0603~flip"]);
    expect(top.shapes.find((s) => s.id!.endsWith("/in"))!.layer).toBe("B.Cu");
    expect(top.zones!.find((z) => z.id!.endsWith("/gnd"))!.layers).toEqual(["F.Cu"]);
    // A through via stays one.
    expect(top.vias!.map((v) => [v.from, v.to])).toEqual([["F.Cu", "B.Cu"], ["F.Cu", "B.Cu"], ["F.Cu", "B.Cu"]]);
    expect(errors(fillZones(there, resolveRules(there)).db)).toEqual([]);
    expect(expandBlocks(op(there, { op: "flip", names: ["A1"] })).cells).toEqual(expandBlocks(db).cells);
    // Turned and flipped with another part, about their middle.
    const both = op(boardWithFilter({ rotation: 30 }), { op: "flip", names: ["A1", "R1"] });
    expect(topOf(both).instances.find((i) => i.name === "A1")).toMatchObject({ rotation: -30, mirror: true });
    expect(() => op(db, { op: "mirror", names: ["A1"] })).toThrow(/flip/);
  });
});

describe("what isn't possible yet is refused in words", () => {
  it("a board's layout, the same technology, not empty", () => {
    const empty = filterLayout();
    empty.cells = empty.cells.map((c) => (c.name === "board" ? { ...c, shapes: c.shapes.slice(0, 1), instances: [], vias: [], zones: [] } : c));
    expect(() => blockCopy(empty, "filter")).toThrow(/empty/);
    expect(blockFits(JLC_4LAYER, filterLayout().technology, "filter")).toMatch(/2 copper layers and this board has 4/);
    // A cell inside itself, a scaled one.
    const loop = clone(boardWithAmp()), amp = loop.cells.find((c) => c.name.startsWith("amp@"))!, a1 = amp.instances.find((i) => i.block)!;
    a1.cell = amp.name;
    expect(blockProblems(loop).join()).toMatch(/inside itself/);
    expect(() => boardFromLayout(loop)).toThrow(/inside itself/);
    const big = clone(boardWithFilter());
    topOf(big).instances.at(-1)!.mag = 2;
    expect(blockProblems(big)[0]).toMatch(/not scaled/);
  });
  it("another layer count under a block, and Specctra", () => {
    const db = boardWithFilter();
    expect(() => op(db, { op: "command", command: { op: "set_technology", technology: JLC_4LAYER } })).toThrow(/A1/);
    expect(() => writeDsn(db, resolveRules(db))).toThrow(/A1/);
  });
});

describe("a cell's layout inside one that is inside another", () => {
  const wrong = (db: Layout) => lvsPcb(db, AMP_NETS, { schematicParts: ["J1", "U1"] }).findings.filter((f) => !/open|unconnected|not connected|pieces/i.test(`${f.check} ${f.message}`)).map((f) => f.message);
  for (const [what, opts] of Object.entries({
    "both on top": {}, "the inner one on the bottom": { inner: { mirror: true } }, "the outer one on the bottom, turned": { mirror: true, rotation: 180 }, "both flipped: the inner one is on top again": { mirror: true, rotation: 180, inner: { mirror: true, rotation: 90 } },
  } as Record<string, Parameters<typeof boardWithAmp>[0]>)) it(what, () => {
    const db = boardWithAmp(opts), top = topOf(expandBlocks(db));
    expect(validateLayout(db)).toEqual([]);
    expect(top.instances.map((i) => i.name)).toEqual(["J1", "U1/J1", "U1/R1", "U1/A1/R1", "U1/A1/R2"]);
    expect(top.instances.find((i) => i.name === "U1/A1/R1")!.pcb!.nets).toEqual(["V5", "U1/A1/SENSE"]);
    expect(top.instances.find((i) => i.name === "U1/A1/R1")!.pcb!.side).toBe(!!opts!.mirror !== !!opts!.inner?.mirror ? "bottom" : "top");
    expect(errors(db)).toEqual([]);
    expect(wrong(db)).toEqual([]);
    // Everything is where the layout's own places take it.
    const outer = topOf(db).instances.at(-1)!, amp = db.cells.find((c) => c.name === outer.cell)!, a1 = amp.instances.at(-1)!, r1 = db.cells.find((c) => c.name === a1.cell)!.instances[0]!;
    const want = instanceXform(outer)(instanceXform(a1)(r1.at)), got = top.instances.find((i) => i.name === "U1/A1/R1")!.at;
    expect(Math.hypot(want.x - got.x, want.y - got.y)).toBeLessThan(3);
    // A track across the innermost net is a short.
    const v = top.vias!.find((x) => x.net === "U1/A1/SENSE")!.at;
    expect(errors(op(db, { op: "add_shape", shape: { layer: "F.Cu", net: "V5", purpose: "track", geom: { type: "path", points: [{ x: v.x, y: v.y - mm(1) }, { x: v.x, y: v.y + mm(1) }], width: mm(0.25), ends: "round" } } })).join("\n")).toMatch(/U1\/A1\/SENSE/);
    expect(boardFromLayout(db).footprints).toHaveLength(5);
  });

  it("is hashed with what is inside, copied whole, and not twice", () => {
    const amp = boardWithFilter(), a = blockCopy(amp, "amp"), child = filterLayout();
    topOf(child).instances[0]!.at.x += 1000;
    expect(blockCopy(boardWithFilter({ child }), "amp").hash).not.toBe(a.hash);
    expect([a.parts, a.nets]).toEqual([4, ["A1/SENSE", "GND", "VIN"]]);
    expect(blocksIn(a.cells, a.cell).map((b) => [b.at, b.block.name])).toEqual([["A1", "filter"]]);
    expect(blockCells(boardWithAmp(), a).add).toEqual([]);
    // The filter is on the board already: one copy for both.
    expect(blockCells(boardWithFilter(), a).add.map((c) => c.name.replace(/@.*/, ""))).toEqual(["amp"]);
  });

  it("is flipped with what is inside, as often as one likes: the copies stay as they are", () => {
    const db = boardWithAmp({ pour: false }), once = op(db, { op: "flip", names: ["U1"] }), twice = op(once, { op: "flip", names: ["U1"] });
    const sides = (d: Layout) => topOf(expandBlocks(d)).instances.map((i) => [i.name, i.pcb!.side]);
    expect(sides(once)).toEqual(sides(db).map(([n, side]) => [n, n === "J1" ? side : side === "top" ? "bottom" : "top"]));
    expect(once.cells.filter((c) => c.name !== once.top)).toEqual(db.cells.filter((c) => c.name !== db.top));
    expect(topOf(expandBlocks(twice))).toEqual(topOf(expandBlocks(db)));
    // Copied from the other side into a third board, both levels come along and lie as they did.
    const copy = blockCopy(once, "rack");
    expect([copy.parts, copy.cells.map((c) => c.name.replace(/@.*/, "")).filter((n) => /filter|amp/.test(n))]).toEqual([5, ["filter", "amp"]]);
    expect(copy.cell.instances.find((i) => i.name === "U1")!.mirror).toBe(true);
  });

  it("a part inside that was flipped wrong before layout schema 10 is corrected and named by its place", () => {
    const child = filterLayout(), x = child.cells.find((c) => c.name === "R0603")!;
    x.pads![0]!.details = { offset: { x: 0, y: mm(0.2) } };
    const flipped = op(child, { op: "flip", names: ["R2"] }), right = clone(flipped.cells.find((c) => c.name === "R0603~flip")!);
    const stale = clone(boardWithFilter({ child: flipped, pour: false })), at = stale.cells.findIndex((c) => /~flip/.test(c.name));
    const from = stale.cells.find((c) => c.name !== "R0603" && /^R0603@/.test(c.name))!;
    // The board has another R0603, so the filter's came along under a name of its own, as did its flip.
    expect(from.pads![0]!.details).toEqual(x.pads![0]!.details);
    stale.cells[at] = oldFlippedCell(stale.technology, from, stale.cells[at]!.name);
    const r = readOldLayout({ ...stale, layoutSchemaVersion: 9 });
    expect(r.said).toEqual([expect.stringMatching(/^Corrected A1\/R2: /)]);
    expect([r.copper, r.db.cells[at]!.pads]).toEqual([true, right.pads]);
    expect(topOf(expandBlocks(r.db)).instances.find((i) => i.name === "A1/R2")!.pcb!.side).toBe("bottom");
    // A layout of now is taken at its word.
    expect(readOldLayout(stale).said).toEqual([]);
  });

  it("a flipped footprint that has a cell's name of its own is compared with its library's", () => {
    const db = clone(op(filterLayout(), { op: "flip", names: ["R2"] })), at = db.cells.findIndex((c) => c.name === "R0603~flip");
    const library = { ...clone(db.cells.find((c) => c.name === "R0603")!), name: "R:0603" };
    library.pads![0]!.details = { offset: { x: 0, y: mm(0.2) } };
    db.cells.flatMap((c) => c.instances).find((i) => i.name === "R2")!.cell = "filter-0603";
    const read = (cell: Cell, originals: Cell[]) => {
      const old = clone(db);
      old.cells[at] = { ...clone(cell), name: "filter-0603", libId: "R:0603" };
      expect(flipOriginals(old)).toEqual(["R:0603"]);
      const r = readOldLayout({ ...old, layoutSchemaVersion: 9 }, originals);
      return { ...r, cell: r.db.cells[at]! };
    };
    const right = flippedCell(db.technology, library, ""), wrong = oldFlippedCell(db.technology, library, "");
    const fixed = read(wrong, [library]);
    expect([fixed.said, fixed.copper]).toEqual([[expect.stringMatching(/^Corrected R2: /)], true]);
    expect(fixed.cell).toMatchObject({ name: "filter-0603", libId: "R:0603", pads: right.pads });
    // Right already, as a board read from KiCad has it.
    expect(read(right, [library]).said).toEqual([]);
    // A right one a person changed since: what it may be, never that it is wrong.
    expect(read({ ...right, pads: right.pads!.map((p) => ({ ...p, size: { w: 1, h: 2 } })) }, [library]).said).toEqual([expect.stringMatching(/^Compare the pads of R2 with the datasheet: .*nothing was changed/)]);
    // No library here, or changed since: only said.
    for (const r of [read(wrong, []), read({ ...wrong, pads: wrong.pads!.map((p) => ({ ...p, size: { w: 1, h: 2 } })) }, [library])]) {
      expect(r.said[0]).not.toMatch(/delete|place it again/);
      expect([r.said, r.copper]).toEqual([[expect.stringMatching(/^Compare the pads of R2 with the datasheet: this part may have been flipped /)], false]);
    }
  });

  it("not fitted at any level leaves out what is inside", () => {
    const db = clone(boardWithAmp({ pour: false })), amp = db.cells.find((c) => c.name.startsWith("amp@"))!;
    amp.instances.at(-1)!.block!.dnp = true;
    expect(Object.fromEntries(topOf(expandBlocks(db)).instances.map((i) => [i.name, i.pcb!.dnp]))).toEqual({ J1: false, "U1/J1": false, "U1/R1": false, "U1/A1/R1": true, "U1/A1/R2": true });
  });

  it("is kept in layout.jsonl and reads back the same", () => {
    const db = ensureLayoutIds(boardWithAmp({ mirror: true, inner: { mirror: true } }));
    const l = JSON.parse(JSON.stringify(layoutToLines(db, { keepInFile: (c) => /@/.test(c.name) }))) as ReturnType<typeof layoutToLines>;
    const back = layoutFromLines(l.header as never, l.objects, { technology: l.technology, cells: l.subcells, fills: l.fills });
    expect(topOf(expandBlocks(back))).toEqual(topOf(expandBlocks(db)));
  });
});

describe("kept", () => {
  it("in layout.jsonl with its pour's copper, and reads back the same", () => {
    const db = ensureLayoutIds(boardWithFilter());
    const l = layoutToLines(db, { keepInFile: (c) => /@/.test(c.name) });
    const text = JSON.parse(JSON.stringify(l)) as typeof l;
    const back = layoutFromLines(text.header as never, text.objects, { technology: text.technology, cells: text.subcells, fills: text.fills });
    expect(topOf(expandBlocks(back))).toEqual(topOf(expandBlocks(db)));
  });
  it("a version 8 or 9 layout reads unchanged but for its version; the copy says what it was made of", () => {
    const v9 = filterLayout();
    expect(migrateLayout({ ...clone(v9), layoutSchemaVersion: 8 })).toEqual(migrateLayout(clone(v9)));
    expect(migrateLayout({ ...clone(boardWithFilter()), layoutSchemaVersion: 9 })).toEqual(migrateLayout(clone(boardWithFilter())));
    expect(migrateLayout(clone(boardWithFilter())).cells.find((c) => c.name === "board")!.instances.at(-1)!.block!.name).toBe("filter");
    const a = blockCopy(v9, "filter"), moved = clone(v9);
    expect(blockCopy(clone(v9), "filter").hash).toBe(a.hash);
    topOf(moved).instances[0]!.at.x += 1000;
    expect(blockCopy(moved, "filter").hash).not.toBe(a.hash);
    // The same copy twice adds nothing.
    expect(blockCells(boardWithFilter(), a).add).toEqual([]);
  });
});
