/** BOM & configs (Qixi Q0022, batch 32 g10): a config's BOM, its changes from its base, Compare, the tree, Export BOM…'s CSV. */
import { describe, expect, it } from "vitest";
import { bomCsv } from "./bom.ts";
import { applyRow, AS_DRAWN, parseCellTable } from "./cell-table.ts";
import { baseOf, bomCsvOf, changeCount, changesFrom, compareCell, configBomRows, configParts, configTree, isSimulationOnly, lineRefs } from "./config-bom.ts";
import { Engine, type Host } from "./engine.ts";
import type { LibSymbol, Project } from "./model.ts";
import type { Actor } from "./provenance.ts";
import { ITEM_FIELD } from "./system.ts";

const ben: Actor = { kind: "human", id: "Ben" };
const SHEET = "root.kicad_sch";
function host(): Host {
  let t = 0, n = 0;
  return { now: () => `2026-12-11T01:00:${String(t++).padStart(2, "0")}Z`, newId: () => `id-${++n}` };
}
const pin = (number: string, x: number, y: number, angle: number) => ({ number, name: "~", type: "passive", at: { x, y }, angle, length: 2.54, hidden: false, nameSize: 1.27, numberSize: 1.27, unit: 0, bodyStyle: 0 }) as LibSymbol["pins"][number];
const two = (libId: string, ref: string): LibSymbol => ({
  libId, fields: { Reference: ref, Value: ref }, power: "none", unitCount: 1, pinNames: { offset: 0, hidden: false }, pinNumbersHidden: false,
  pins: [pin("1", 0, 3.81, 270), pin("2", 0, -3.81, 90)],
  graphics: [],
});
/** The mockup's workstation in small: R7, C3, four screws, a bracket, a card slot. */
function board(): Project {
  const p = {
    schemaVersion: 30, name: "workstation", rootFile: SHEET, warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
    sheets: { [SHEET]: { file: SHEET, uuid: "root", libSymbols: {}, symbols: [], wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 } } },
  } as unknown as Project;
  const e = new Engine(p, host());
  const parts: [string, string, string, Record<string, string>][] = [
    ["Device:R", "R7", "4.7k", { Footprint: "R_0603", MPN: "RC0603FR-074K7L" }],
    ["Device:C", "C3", "10uF", { Footprint: "C_0805" }],
    ["Mech:Screw", "H1", "M3x8", { [ITEM_FIELD]: "screw-m3x8" }],
    ["Mech:Screw", "H2", "M3x8", { [ITEM_FIELD]: "screw-m3x8" }],
    ["Mech:Screw", "H3", "M3x8", { [ITEM_FIELD]: "screw-m3x8" }],
    ["Mech:Screw", "H4", "M3x8", { [ITEM_FIELD]: "screw-m3x8" }],
    ["Mech:Bracket", "B1", "bracket", { [ITEM_FIELD]: "bracket" }],
    ["Device:R", "A2", "card-a", { [ITEM_FIELD]: "card-a" }],
  ];
  parts.forEach(([lib, ref, value, fields], i) => {
    const id = e.dispatch(ben, { type: "symbol.place", args: { sheet: SHEET, libSymbol: two(lib, ref.replace(/\d+/, "")), at: { x: 20 + 20 * i, y: 50 }, rotation: 0, fields: { Reference: ref, Value: value, ...fields } } }).created[0]!;
    e.dispatch(ben, { type: "symbol.setField", args: { uuid: id, name: "Reference", value: ref } });
  });
  return e.state;
}

const TABLE = parseCellTable([
  `{"kind":"config","schemaVersion":2,"default":"WS-A","limits":{"A2":{"option":"slot","title":"Card slot","replace":["card-a","card-b",null]}}}`,
  `{"config":"WS-A","partNumber":"WS-1000-A","parts":{"A2":{"replace":"card-a"}}}`,
  `{"config":"WS-B","basedOn":"WS-A","partNumber":"WS-1000-B","parts":{"A2":{"replace":"card-b"}}}`,
  `{"config":"low-cost","basedOn":"WS-A","parts":{"R7":{"fitted":false},"C3":{"fields":{"Value":"22uF"}},"H1":{"config":"brass"},"H2":{"config":"brass"},"H3":{"config":"brass"},"H4":{"config":"brass"},"B1":{"config":"short"},"A2":{"replace":null}}}`,
  `{"config":"post-layout","kind":"simulation","models":{"rule":["schematic","electrical","functional"],"mustRunIn":"ngspice"}}`,
].join("\n"));

describe("BOM & configs", () => {
  it("the tree: As drawn, WS-A with WS-B and low-cost under it, post-layout", () => {
    const tree = configTree(TABLE);
    expect(tree.map((r) => `${"  ".repeat(r.depth)}${r.name}`)).toEqual([AS_DRAWN, "  WS-A", "    WS-B", "    low-cost", "  post-layout"]);
    expect(tree.find((r) => r.name === "WS-A")).toMatchObject({ isDefault: true, kind: "build", partNumber: "WS-1000-A" });
    expect(tree.find((r) => r.name === "post-layout")!.kind).toBe("simulation");
    expect(configTree(null).map((r) => r.name)).toEqual([AS_DRAWN]);
    expect(baseOf(TABLE, "low-cost")).toBe("WS-A");
    expect(baseOf(TABLE, "WS-A")).toBe(AS_DRAWN);
  });

  it("Changes from WS-A lists low-cost's changes, one line per identical change, the old value kept", () => {
    const p = board();
    const wsA = configParts(p, TABLE, "WS-A");
    const low = configParts(p, TABLE, "low-cost");
    const ch = changesFrom(wsA, low);
    expect(ch.map((l) => `${lineRefs(l)}: ${l.change!.join("; ")}`)).toEqual([
      "A2: left out",
      "B1: config as drawn → short",
      "C3: Value 10uF → 22uF",
      "H1–H4: config as drawn → brass",
      "R7: not fitted",
    ]);
    const screws = ch.find((l) => l.refs[0] === "H1")!;
    expect(screws).toMatchObject({ qty: 4, config: "brass", was: { value: "M3x8" } });
    expect(ch.find((l) => l.id === "R7")).toMatchObject({ qty: 0, fitted: false, was: { fitted: true, mpn: "RC0603FR-074K7L" } });
    expect(changeCount(wsA, low)).toBe(8);
    expect(changeCount(configParts(p, TABLE, AS_DRAWN), wsA)).toBe(0); // card-a is drawn: WS-A changes nothing
  });

  it("All parts groups the BOM; Compare fills a column only where a config differs", () => {
    const p = board();
    const low = configParts(p, TABLE, "low-cost");
    const all = configBomRows(low);
    expect(all.map((l) => `${lineRefs(l)} ×${l.qty}`)).toEqual(["A2 ×0", "B1 ×1", "C3 ×1", "H1–H4 ×4", "R7 ×0"]);
    const wsA = configParts(p, TABLE, "WS-A");
    const wsB = configParts(p, TABLE, "WS-B");
    const line = (id: string) => all.find((l) => l.id === id)!;
    expect(compareCell(line("C3"), low, wsA)).toBe("10uF");
    expect(compareCell(line("R7"), low, wsA)).toBe("4.7k");
    expect(compareCell(line("A2"), low, wsB)).toBe("card-b");
    expect(compareCell(line("A2"), wsA, wsA)).toBe("");
    // Drawn as one line, the four screws split when a config changes one of them.
    const one = parseCellTable(`{"config":"x","parts":{"H2":{"config":"nylon"}}}`);
    expect(configBomRows(configParts(p, one, "x")).filter((l) => l.part === "screw-m3x8").map((l) => lineRefs(l))).toEqual(["H1,H3,H4", "H2"]);
  });

  it("Export BOM…: the same CSV as today's BOM for a Build config; a Simulation only config is refused", () => {
    const p = board();
    expect(bomCsvOf(p, TABLE, "WS-A")).toBe(bomCsv(applyRow(p, TABLE, "WS-A").project, { excludeDnp: true }));
    expect(bomCsvOf(p, TABLE, "low-cost")).not.toMatch(/R7/);
    expect(bomCsvOf(p, null)).toBe(bomCsv(p));
    expect(isSimulationOnly(TABLE, "post-layout")).toBe(true);
    expect(isSimulationOnly(TABLE, "WS-A")).toBe(false);
    expect(() => bomCsvOf(p, TABLE, "post-layout")).toThrow(/Simulation only/);
  });
});
