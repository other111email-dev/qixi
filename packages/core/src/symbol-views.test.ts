import { describe, expect, it } from "vitest";
import { computeNetlist, sheetInstances } from "./connectivity.ts";
import { Engine, type Host } from "./engine.ts";
import { type LibSymbol, type Project, SCHEMA_VERSION } from "./model.ts";
import type { Actor } from "./provenance.ts";
import { adaptSymbolViews, SCHEMATIC_FIELD, symbolViews } from "./symbol-views.ts";

const ben: Actor = { kind: "human", id: "Ben" };
const host = (): Host => {
  let t = 0, n = 0;
  return { now: () => `2026-11-21T12:00:${String(t++ % 60).padStart(2, "0")}Z`, newId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}` };
};
const pin = (number: string, name: string, x: number, y: number, angle: number, length: number, type: LibSymbol["pins"][number]["type"] = "passive") =>
  ({ number, name, type, at: { x, y }, angle, length, hidden: false, nameSize: 1.27, numberSize: 1.27, unit: 0, bodyStyle: 0 });
const R: LibSymbol = {
  libId: "Device:R", fields: { Reference: "R", Value: "R" }, power: "none", unitCount: 1, pinNames: { offset: 0, hidden: false }, pinNumbersHidden: false,
  pins: [pin("1", "~", 0, 3.81, 270, 1.27), pin("2", "~", 0, -3.81, 90, 1.27)],
  graphics: [{ kind: "rect", a: { x: -1, y: 2.54 }, b: { x: 1, y: -2.54 }, unit: 0, bodyStyle: 0, width: 0.254, fill: "none" }],
};
/** A body 10.16 mm square; IN on its left edge, MID dead centre (a dot), OUT outside it, touching nothing. */
const BLK: LibSymbol = {
  libId: "Zhinu_Datasheet:Blk", fields: { Reference: "X", Value: "Blk" }, power: "none", unitCount: 1, pinNames: { offset: 0.508, hidden: false }, pinNumbersHidden: false,
  pins: [pin("1", "IN", -7.62, 0, 0, 2.54, "input"), pin("2", "MID", 0, 0, 0, 0), pin("3", "OUT", 10.16, 2.54, 180, 0, "output")],
  graphics: [{ kind: "rect", a: { x: -5.08, y: 5.08 }, b: { x: 5.08, y: -5.08 }, unit: 0, bodyStyle: 0, width: 0.254, fill: "background" }],
};

function design() {
  const p: Project = {
    schemaVersion: SCHEMA_VERSION, name: "t", rootFile: "root.kicad_sch", warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
    sheets: { "root.kicad_sch": { file: "root.kicad_sch", uuid: "root", libSymbols: {}, symbols: [], wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 } } },
  };
  const e = new Engine(p, host());
  const root = "root.kicad_sch";
  const place = (sheet: string, lib: LibSymbol, x: number, y: number, reference: string) =>
    e.dispatch(ben, { type: "symbol.place", args: { sheet, libSymbol: lib, at: { x, y }, reference } }).created[0]!;
  // Block X1 at (101.6, 101.6): IN at (93.98, 101.6), MID at (101.6, 101.6), OUT at (111.76, 99.06).
  const x1 = place(root, BLK, 101.6, 101.6, "X1");
  const r1 = place(root, R, 76.2, 101.6, "R1"); // pin 2 at (76.2, 105.41)
  const r2 = place(root, R, 101.6, 127, "R2"); // pin 1 at (101.6, 123.19)
  const r3 = place(root, R, 127, 99.06, "R3"); // pin 1 at (127, 95.25)
  e.dispatch(ben, [
    { type: "wire.add", args: { sheet: root, a: { x: 76.2, y: 105.41 }, b: { x: 93.98, y: 105.41 } } },
    { type: "wire.add", args: { sheet: root, a: { x: 93.98, y: 105.41 }, b: { x: 93.98, y: 101.6 } } },
    { type: "wire.add", args: { sheet: root, a: { x: 101.6, y: 101.6 }, b: { x: 101.6, y: 123.19 } } },
    { type: "wire.add", args: { sheet: root, a: { x: 111.76, y: 99.06 }, b: { x: 127, y: 99.06 } } },
    { type: "wire.add", args: { sheet: root, a: { x: 127, y: 99.06 }, b: { x: 127, y: 95.25 } } },
  ]);
  e.dispatch(ben, { type: "symbol.linkSchematic", args: { uuid: x1, file: "Blk.kicad_sch" } });
  // Inside: one resistor per label, its pin 1 on the label.
  const child = e.state.sheets["Blk.kicad_sch"]!;
  const at = (t: string) => child.labels.find((l) => l.text === t)!.at;
  for (const [t, ref] of [["IN", "R10"], ["MID", "R11"], ["OUT", "R12"]] as const) place("Blk.kicad_sch", R, at(t).x, at(t).y + 3.81, ref);
  return { e, x1, r1, r2, r3 };
}
const byNode = (p: Project) => Object.fromEntries(computeNetlist(p).nets.flatMap((n) => n.nodes.map((x) => [`${x.ref}.${x.pin}`, n.name] as const)));
const partition = (p: Project) => computeNetlist(p).nets.map((n) => n.nodes.map((x) => `${x.ref}.${x.pin}`).sort().join(" ")).sort();

describe("symbols with a schematic behind them (D0166)", () => {
  it("makes the sheet with a hierarchical label per pin, and it is a sub-sheet at <parent>/<symbol>", () => {
    const { e, x1 } = design();
    const child = e.state.sheets["Blk.kicad_sch"]!;
    expect(child.labels.map((l) => [l.kind, l.text, l.shape])).toEqual([["hierarchical", "IN", "input"], ["hierarchical", "MID", "passive"], ["hierarchical", "OUT", "output"]]);
    expect(sheetInstances(e.state).map((i) => i.path)).toEqual(["/root", `/root/${x1}`]);
    const sym = e.state.sheets["root.kicad_sch"]!.symbols.find((s) => s.uuid === x1)!;
    expect(sym.fields[SCHEMATIC_FIELD]).toBe("Blk.kicad_sch");
    expect([sym.inBom, sym.onBoard]).toEqual([false, false]);
  });

  it("each pin, on the edge, in the middle or outside the body, joins its label inside; the symbol is not a netlist part", () => {
    const { e } = design();
    const nets = byNode(e.state);
    expect(nets["R1.2"]).toBe("/X1/IN");
    expect(nets["R10.1"]).toBe("/X1/IN");
    expect(nets["R2.1"]).toBe("/X1/MID");
    expect(nets["R11.1"]).toBe("/X1/MID");
    expect(nets["R3.1"]).toBe("/X1/OUT");
    expect(nets["R12.1"]).toBe("/X1/OUT");
    expect(Object.keys(nets).some((k) => k.startsWith("X1."))).toBe(false);
  });

  it("unlinking makes it a plain part again", () => {
    const { e, x1 } = design();
    e.dispatch(ben, { type: "symbol.unlinkSchematic", args: { uuid: x1 } });
    const nets = byNode(e.state);
    expect(nets["X1.2"]).toBeDefined();
    expect(nets["R1.2"]).toBe(nets["X1.1"]);
    expect(sheetInstances(e.state)).toHaveLength(1);
  });

  it("refuses a sheet that would contain itself", () => {
    const { e } = design();
    const inner = e.dispatch(ben, { type: "symbol.place", args: { sheet: "Blk.kicad_sch", libSymbol: BLK, at: { x: 200, y: 150 }, reference: "X2" } }).created[0]!;
    expect(() => e.dispatch(ben, { type: "symbol.linkSchematic", args: { uuid: inner, file: "Blk.kicad_sch" } })).toThrow(/own sheet/);
    expect(() => e.dispatch(ben, { type: "symbol.linkSchematic", args: { uuid: inner, file: "root.kicad_sch" } })).toThrow(/contains this symbol/);
  });

  it("used twice: each copy is its own sub-sheet with its own designators", () => {
    const { e } = design();
    const x2 = e.dispatch(ben, { type: "symbol.place", args: { sheet: "root.kicad_sch", libSymbol: BLK, at: { x: 200, y: 150 }, reference: "X2" } }).created[0]!;
    e.dispatch(ben, { type: "symbol.linkSchematic", args: { uuid: x2, file: "Blk.kicad_sch" } });
    const refs = e.state.sheets["Blk.kicad_sch"]!.symbols.map((s) => s.annotations.map((a) => a.reference).join("/"));
    expect(refs).toEqual(["R10/R4", "R11/R5", "R12/R6"]);
    expect(byNode(e.state)["R4.1"]).toBe("/X2/IN");
  });

  it("KiCad export as a sheet box: same nets and names; the middle pin goes to the edge with a wire; the report names it", () => {
    const { e } = design();
    const { project, changes } = adaptSymbolViews(e.state, "sheet");
    expect(symbolViews(project.sheets["root.kicad_sch"]!, project)).toEqual([]);
    const box = project.sheets["root.kicad_sch"]!.sheets[0]!;
    expect(box.name).toBe("X1");
    expect(box.pins.map((p) => p.name)).toEqual(["IN", "MID", "OUT"]);
    // Every pin on an edge of the box.
    for (const q of box.pins) expect([box.at.x, box.at.x + box.size.x].some((x) => Math.abs(q.at.x - x) < 1e-6) || [box.at.y, box.at.y + box.size.y].some((y) => Math.abs(q.at.y - y) < 1e-6)).toBe(true);
    expect(byNode(project)).toEqual(byNode(e.state));
    expect(changes).toHaveLength(1);
    expect(changes[0]!.message).toMatch(/^X1 \(Zhinu_Datasheet:Blk\) became a KiCad sheet box/);
    expect(changes[0]!.message).toMatch(/MID moved from inside the body/);
    // The design itself is unchanged.
    expect(e.state.sheets["root.kicad_sch"]!.sheets).toEqual([]);
  });

  it("KiCad export flattened: the same connections, contents on the parent, no sub-sheet left", () => {
    const { e } = design();
    const { project, changes } = adaptSymbolViews(e.state, "flatten");
    expect(Object.keys(project.sheets)).toEqual(["root.kicad_sch"]);
    expect(partition(project)).toEqual(partition(e.state));
    expect(changes[0]).toMatchObject({ reference: "X1", how: "flatten" });
    expect(byNode(project)["R10.1"]).toBe("/X1_IN");
  });
});
