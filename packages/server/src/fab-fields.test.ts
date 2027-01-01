/** Dry run 2 (D0409): the JLC BOM takes each part's LCSC number from the schematic, bound after the board was made. */
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { JLC_2LAYER, LAYOUT_SCHEMA_VERSION, type Layout, boardFromLayout } from "@zhinu/board";
import { jlcAssembly, jlcReportText } from "@zhinu/board/fab";
import { boardWithFilter } from "@zhinu/board/testing";
import { expect, it } from "vitest";
import { jlcFolder, withSchematicFields, writeJlcFabPackage } from "./fab-package.ts";

it("schematic fields (LCSC, MPN) go onto the footprints for the BOM; the board's own fields and the layout stay", () => {
  const db: Layout = {
    layoutSchemaVersion: LAYOUT_SCHEMA_VERSION, technology: JLC_2LAYER, top: "board", source: { format: "zhinu", files: [] }, warnings: [],
    cells: [
      { name: "R_0603", shapes: [], instances: [], pads: [{ number: "1", kind: "smd", shape: "rect", at: { x: -800_000, y: 0 }, rotation: 0, size: { w: 800_000, h: 900_000 }, layers: ["F.Cu"], otherLayers: [] }] },
      { name: "board", shapes: [], vias: [], instances: [{ name: "R1", cell: "R_0603", at: { x: 5e6, y: 5e6 }, rotation: 0, mirror: false, mag: 1, pcb: { side: "top", value: "1k", nets: ["A"], labels: [], models: [], dnp: false, testPoint: false, fields: { Footprint: "Resistor_SMD:R_0603_1608Metric" } } }] },
    ],
  };
  const project = { sheets: { s: { symbols: [{ fields: { Reference: "R1", Value: "1k", LCSC: "C21190", MPN: "0603WAF1001T5E", Description: "generic words", "Sim.Device": "R" }, annotations: [{ reference: "R1" }] }] } } };
  expect(jlcAssembly(boardFromLayout(db)).noLcsc).toEqual(["R1"]);
  const withFields = withSchematicFields(db, project);
  expect(jlcAssembly(boardFromLayout(withFields)).bom[0]).toMatchObject({ lcsc: "C21190" });
  const fields = withFields.cells[1]!.instances[0]!.pcb!.fields!;
  expect(fields).toMatchObject({ LCSC: "C21190", MPN: "0603WAF1001T5E", Footprint: "Resistor_SMD:R_0603_1608Metric" });
  expect(fields["Description"]).toBeUndefined();
  expect(fields["Sim.Device"]).toBeUndefined();
  expect(db.cells[1]!.instances[0]!.pcb!.fields).toEqual({ Footprint: "Resistor_SMD:R_0603_1608Metric" });
});

it("a config's dropped parts (\"none\") aren't fitted on the JLC board (review of g10)", () => {
  const inst = (name: string) => ({ name, cell: "R_0603", at: { x: 5e6, y: 5e6 }, rotation: 0, mirror: false, mag: 1, pcb: { side: "top" as const, value: "1k", nets: ["A"], labels: [], models: [], dnp: false, testPoint: false, fields: {} } });
  const db: Layout = {
    layoutSchemaVersion: LAYOUT_SCHEMA_VERSION, technology: JLC_2LAYER, top: "board", source: { format: "zhinu", files: [] }, warnings: [],
    cells: [
      { name: "R_0603", shapes: [], instances: [], pads: [{ number: "1", kind: "smd", shape: "rect", at: { x: -800_000, y: 0 }, rotation: 0, size: { w: 800_000, h: 900_000 }, layers: ["F.Cu"], otherLayers: [] }] },
      { name: "board", shapes: [], vias: [], instances: [inst("R1"), inst("R2"), inst("MH1")] },
    ],
  };
  // R2 is gone from the config's schematic (replaced by none); MH1 is board-only (never on it), so not dropped.
  const project = { sheets: { s: { symbols: [{ fields: { Reference: "R1", Value: "1k", LCSC: "C21190" }, annotations: [{ reference: "R1" }] }] } } };
  const dnp = (l: Layout) => Object.fromEntries(l.cells[1]!.instances.map((i) => [i.name, i.pcb!.dnp]));
  expect(dnp(withSchematicFields(db, project, { dropped: new Set(["R2"]) }))).toEqual({ R1: false, R2: true, MH1: false });
  expect(dnp(withSchematicFields(db, project))).toEqual({ R1: false, R2: false, MH1: false });
  // The schematic's mark decides, as KiCad's Update PCB sets and clears it: marked, and cleared on a board that had it.
  const marked = { sheets: { s: { symbols: [{ ...project.sheets.s.symbols[0]!, dnp: true }] } } };
  const was = withSchematicFields(db, marked);
  expect(dnp(was)).toEqual({ R1: true, R2: false, MH1: false });
  expect(dnp(withSchematicFields(was, project))).toEqual({ R1: false, R2: false, MH1: false });
});

it("each config's JLC package has its own folder, so Export BOM… for every Build config keeps them all (review of g10)", () => {
  expect(jlcFolder()).toBe("jlc");
  expect(new Set(["WS-A", "WS-B", "low cost/2"].map(jlcFolder))).toEqual(new Set(["jlc-WS-A", "jlc-WS-B", "jlc-low_cost_2"]));
});

it("a cell's layout placed as a block that isn't fitted: the JLC package orders and places none of its parts (D0541)", async () => {
  const db = boardWithFilter({ pour: false });
  const a1 = (dnp: boolean) => ({ sheets: { s: { symbols: [{ fields: { Reference: "A1", Design: "filter" }, annotations: [{ reference: "A1" }], dnp }] } } });
  const lists = async (layout: Layout) => {
    const r = await writeJlcFabPackage("board.json", { outDir: mkdtempSync(join(tmpdir(), "zhinu-jlc-")), layout });
    return [r.bom, r.cpl].map((f) => ["A1/R1", "A1/R2", "J1", "R1"].filter((n) => new RegExp(`(^|[",\\s])${n}($|[",\\s])`, "m").test(readFileSync(f, "utf8"))));
  };
  const fitted = ["A1/R1", "A1/R2", "J1", "R1"], without = ["J1", "R1"];
  expect(await lists(withSchematicFields(db, a1(false)))).toEqual([fitted, fitted]);
  // Marked not fitted, and taken out by the config ("none").
  expect(await lists(withSchematicFields(db, a1(true)))).toEqual([without, without]);
  expect(await lists(withSchematicFields(db, { sheets: {} }, { dropped: new Set(["A1"]) }))).toEqual([without, without]);
});

it("the rule for \"do not populate\" is one place: out of the parts list and the placement file alike, and named (batch 49 item 10)", () => {
  const board = boardFromLayout(boardWithFilter({ pour: false }));
  const refs = (a: ReturnType<typeof jlcAssembly>) => [a.bom.flatMap((l) => l.designators).sort(), a.cpl.map((r) => r.designator).sort()];
  const all = jlcAssembly(board);
  expect(all.unfitted).toEqual([]);
  // Marks the board doesn't have itself (a KiCad board): a part, and a cell with everything in it.
  const some = jlcAssembly(board, { fittings: new Map([["R1", "marked"], ["A1", "marked"], ["A1/R1", "fitted"]]) });
  expect(some.unfitted).toEqual(["A1/R1", "A1/R2", "R1"]);
  expect(refs(some)).toEqual([["J1"], ["J1"]]);
  expect(jlcReportText(some)).toContain('Marked "do not populate", so neither ordered nor placed: A1/R1, A1/R2, R1');
  // Asked for all the same.
  expect(refs(jlcAssembly(board, { excludeDnp: false, fittings: new Map([["R1", "marked"]]) }))).toEqual(refs(all));
  // The rule is about the mark only: what a config leaves out stays out whatever it says.
  const config = jlcAssembly(board, { excludeDnp: false, fittings: new Map([["R1", "config"], ["A1/R1", "marked"]]) });
  expect([refs(config), config.notInConfig, config.unfitted]).toEqual([[["A1/R1", "A1/R2", "J1"], ["A1/R1", "A1/R2", "J1"]], ["R1"], []]);
  expect(jlcReportText(config)).toContain("Left out by the config (not fitted in it, or replaced with none): R1");
  // Marked on the board only: the schematic decides, and it is said.
  const marked = { ...board, footprints: board.footprints.map((f) => (f.refdes === "R1" ? { ...f, dnp: true } : f)) };
  expect(jlcAssembly(marked).unfitted).toEqual(["R1"]);
  const only = jlcAssembly(marked, { fittings: new Map([["R1", "board"]]) });
  expect([refs(only), only.markedOnBoardOnly]).toEqual([refs(all), ["R1"]]);
  expect(jlcReportText(only)).toContain('Marked "do not populate" on the board, not in the schematic: ordered: R1');
});
