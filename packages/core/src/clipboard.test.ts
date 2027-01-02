/** A copied library part is still that library part, with its footprint (D0556, D0557). */
import { expect, it } from "vitest";
import { copyObjects, Engine, genericLibrary, LibraryCell, pasteCommands, placeCell, type Project, SCHEMA_VERSION } from "./index.ts";

const SHEET = "t.kicad_sch";
let n = 0;
const host = { now: () => "2027-01-01T00:00:00Z", newId: () => `id${++n}` };
const empty = (): Project => ({
  schemaVersion: SCHEMA_VERSION, name: "t", rootFile: SHEET, warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
  sheets: { [SHEET]: { file: SHEET, uuid: "s", libSymbols: {}, symbols: [], wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], notes: [], paper: { x: 297, y: 210 }, busAliases: {} } },
});
/** A made-up diode with the maker's pads (test data). */
const cell = LibraryCell.parse({
  ...genericLibrary().cells["D"]!, name: "TD1", role: "family", revision: 2, revisions: [], sourcing: { lcsc: "C1" }, parameters: { package: { type: "choice", choices: ["SOD-123FL"], default: "SOD-123FL" } },
  views: { footprint: { byPackage: { "SOD-123FL": { footprint: "Diode_SMD:D_SMF" } }, generator: { id: "zhinu.ipc7351b", version: 1, settings: { packages: { "SOD-123FL": { maker: { page: 3, land: { G: 2, Y: 1.2, X: 1.2 }, body: { L: 2.8, W: 1.8, over: 3.7 } } } } } } } },
});
const ben = { kind: "human" as const, id: "Ben" }, eve = { kind: "human" as const, id: "Eve" };

for (const pads of ["maker", "kicad"] as const) it(`a copy keeps its library part and its footprint, in this cell and in another (${pads}'s pads)`, () => {
  const e = new Engine(empty(), host), p = placeCell({ name: "fam" }, cell, { footprint: pads });
  const { created: [first] } = e.dispatch(ben, { type: "libraries.place", args: { sheet: SHEET, libSymbol: p.symbol, at: { x: 50.8, y: 50.8 }, fields: p.fields, binding: p.binding, footprint: p.footprint } });
  const clip = copyObjects(e.state.sheets[SHEET]!, [first!], { x: 0, y: 0 }, e.state.libraries);
  for (const to of [e, new Engine(empty(), host)]) {
    const { created: [copy] } = to.dispatch(eve, pasteCommands(clip, SHEET, { x: 25.4, y: 0 }), { why: "pasted" });
    const libraries = to.state.libraries!, was = e.state.libraries!;
    expect(libraries.bindings[copy!]).toMatchObject({ library: "fam", cell: "TD1", package: "SOD-123FL", revision: 2, by: "Eve" });
    expect(libraries.footprints).toEqual(was.footprints);
    expect(Object.keys(libraries.footprints ?? {})).toHaveLength(1);
    expect(to.state.sheets[SHEET]!.symbols.at(-1)!.fields).toMatchObject({ LCSC: "C1", Footprint: p.fields["Footprint"] });
  }
});
it("a part of no library is copied as before", () => {
  const e = new Engine(empty(), host), lib = genericLibrary().cells["R"]!.symbol;
  const { created: [first] } = e.dispatch(ben, { type: "symbol.place", args: { sheet: SHEET, libSymbol: lib, at: { x: 50.8, y: 50.8 } } });
  e.dispatch(ben, pasteCommands(copyObjects(e.state.sheets[SHEET]!, [first!], { x: 0, y: 0 }, e.state.libraries), SHEET, { x: 25.4, y: 0 }));
  expect(e.state.sheets[SHEET]!.symbols).toHaveLength(2);
  expect(Object.keys(e.state.libraries?.bindings ?? {})).toEqual([]);
});
