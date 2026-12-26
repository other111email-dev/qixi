/** Another cell's layout placed as one block (D0541): everything that reads copper sees what is in it. */
import { describe, expect, it } from "vitest";
import { writeFabFiles } from "../fab/write.ts";
import { ratsnest } from "./autoplace.ts";
import { BOARD_NETS, boardWithFilter, filterLayout } from "./block-fixtures.ts";
import { blockCells, blockCopy, blockFits, blockProblems, expandBlocks } from "./blocks.ts";
import { boardFromLayout } from "./board-view.ts";
import { validateLayout } from "./commands.ts";
import { collectDrcItems, runDrc } from "./drc.ts";
import { instanceXform } from "./geometry.ts";
import { ensureLayoutIds, layoutFromLines, layoutToLines } from "./layout-jsonl.ts";
import { lvsPcb } from "./lvs.ts";
import { type Layout, migrateLayout } from "./model.ts";
import { applyPlaceOps, type PlaceOp } from "./placement.ts";
import { fillZones } from "./pour.ts";
import { pointInPolys } from "./poly.ts";
import { autoroute } from "./route.ts";
import { resolveRules } from "./rules.ts";
import { writeDsn } from "./specctra.ts";
import { JLC_4LAYER } from "./tech.ts";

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
  it("can't be flipped yet, and says so", () => {
    expect(() => op(boardWithFilter(), { op: "flip", names: ["A1"] })).toThrow(/other side|flip/i);
  });
});

describe("what isn't possible yet is refused in words", () => {
  it("one level, a board's layout, the same technology, not empty", () => {
    expect(() => blockCopy(boardWithFilter(), "amp")).toThrow(/one level only/);
    const empty = filterLayout();
    empty.cells = empty.cells.map((c) => (c.name === "board" ? { ...c, shapes: c.shapes.slice(0, 1), instances: [], vias: [], zones: [] } : c));
    expect(() => blockCopy(empty, "filter")).toThrow(/empty/);
    expect(blockFits(JLC_4LAYER, filterLayout().technology, "filter")).toMatch(/2 copper layers and this board has 4/);
    const twice = boardWithFilter(), outer = topOf(twice).instances.find((i) => i.name === "A1")!;
    topOf(twice).instances = topOf(twice).instances.map((i) => (i === outer ? { ...i, mirror: true } : i));
    expect(blockProblems(twice)[0]).toMatch(/not flipped/);
    expect(() => boardFromLayout({ ...twice })).toThrow(/not flipped/);
  });
  it("another layer count under a block, and Specctra", () => {
    const db = boardWithFilter();
    expect(() => op(db, { op: "command", command: { op: "set_technology", technology: JLC_4LAYER } })).toThrow(/A1/);
    expect(() => writeDsn(db, resolveRules(db))).toThrow(/A1/);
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
  it("a version 8 layout reads unchanged but for its version; the copy says what it was made of", () => {
    const v9 = filterLayout();
    expect(migrateLayout({ ...clone(v9), layoutSchemaVersion: 8 })).toEqual(migrateLayout(clone(v9)));
    expect(migrateLayout(clone(boardWithFilter())).cells.find((c) => c.name === "board")!.instances.at(-1)!.block!.name).toBe("filter");
    const a = blockCopy(v9, "filter"), moved = clone(v9);
    expect(blockCopy(clone(v9), "filter").hash).toBe(a.hash);
    topOf(moved).instances[0]!.at.x += 1000;
    expect(blockCopy(moved, "filter").hash).not.toBe(a.hash);
    // The same copy twice adds nothing.
    expect(blockCells(boardWithFilter(), a).add).toEqual([]);
  });
});
