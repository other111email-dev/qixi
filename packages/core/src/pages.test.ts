/**
 * Multi-page cells (D0461): a cell's schematic view has one or more pages; labels join across the pages
 * of one instance, never across instances; a hierarchical label (pin) on any page is a pin of the cell.
 */
import { describe, expect, it } from "vitest";
import { computeNetlist, sheetInstances } from "./connectivity.ts";
import { Engine, type Host } from "./engine.ts";
import { runErc } from "./erc.ts";
import { type LibSymbol, type Project, SCHEMA_VERSION } from "./model.ts";
import { adaptPages, firstPageOf, cellPages, pageNumber } from "./pages.ts";
import type { Actor } from "./provenance.ts";
import { loadProject, saveProjectV24 } from "./storage.ts";

const ben: Actor = { kind: "human", id: "Ben" };
const host = (): Host => {
  let t = 0, n = 0;
  return { now: () => `2026-12-04T01:00:${String(t++ % 60).padStart(2, "0")}Z`, newId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}` };
};
const pin = (number: string, x: number, y: number, angle: number) =>
  ({ number, name: "~", type: "passive" as const, at: { x, y }, angle, length: 1.27, hidden: false, nameSize: 1.27, numberSize: 1.27, unit: 0, bodyStyle: 0 });
const R: LibSymbol = {
  libId: "Device:R", fields: { Reference: "R", Value: "R" }, power: "none", unitCount: 1, pinNames: { offset: 0, hidden: false }, pinNumbersHidden: false,
  pins: [pin("1", 0, 3.81, 270), pin("2", 0, -3.81, 90)],
  graphics: [{ kind: "rect", a: { x: -1, y: 2.54 }, b: { x: 1, y: -2.54 }, unit: 0, bodyStyle: 0, width: 0.254, fill: "none" }],
};

/**
 * root: sheet boxes A and B, both instances of cell.kicad_sch (2 pages). R1 on root to A's pin VIN.
 * Page 1: R10, its pin 2 on local label MID, its pin 1 on hierarchical label VIN.
 * Page 2: R20, its pin 2 on local label MID (joins page 1), its pin 1 on hierarchical label OUT (a pin of the cell, only on page 2).
 */
function design() {
  const p: Project = {
    schemaVersion: SCHEMA_VERSION, name: "t", rootFile: "root.kicad_sch", warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
    sheets: { "root.kicad_sch": { file: "root.kicad_sch", uuid: "root", libSymbols: {}, symbols: [], wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 } } },
  };
  const e = new Engine(p, host());
  const root = "root.kicad_sch", cell = "cell.kicad_sch";
  const a = e.dispatch(ben, { type: "sheet.add", args: { parent: root, name: "A", file: cell, at: { x: 101.6, y: 50.8 } } }).created[0]!;
  const b = e.dispatch(ben, { type: "sheet.add", args: { parent: root, name: "B", file: cell, at: { x: 101.6, y: 101.6 } } }).created[0]!;
  const page2 = e.dispatch(ben, { type: "page.add", args: { cell, name: "output" } });
  const p2 = Object.values(e.state.sheets).find((d) => d.pageOf === cell)!.file;
  e.dispatch(ben, [
    { type: "symbol.place", args: { sheet: cell, libSymbol: R, at: { x: 50.8, y: 50.8 }, reference: "R10" } },
    { type: "label.add", args: { sheet: cell, kind: "local", text: "MID", at: { x: 50.8, y: 54.61 } } },
    { type: "label.add", args: { sheet: cell, kind: "hierarchical", text: "VIN", at: { x: 50.8, y: 46.99 }, shape: "input" } },
    { type: "symbol.place", args: { sheet: p2, libSymbol: R, at: { x: 76.2, y: 76.2 }, reference: "R20" } },
    { type: "label.add", args: { sheet: p2, kind: "local", text: "MID", at: { x: 76.2, y: 80.01 } } },
    { type: "label.add", args: { sheet: p2, kind: "hierarchical", text: "OUT", at: { x: 76.2, y: 72.39 }, shape: "output" } },
    { type: "symbol.place", args: { sheet: root, libSymbol: R, at: { x: 50.8, y: 50.8 }, reference: "R1" } },
    { type: "label.add", args: { sheet: root, kind: "local", text: "IN_A", at: { x: 50.8, y: 54.61 } } },
  ]);
  return { e, a, b, p2, page2 };
}
const partition = (p: Project) => computeNetlist(p).nets.map((n) => n.nodes.map((x) => `${x.ref}.${x.pin}`).sort().join(" ")).sort();

describe("multi-page cells (D0461)", () => {
  it("page.add makes the next page of the cell, named and numbered; cellPages lists them in order", () => {
    const { e, p2 } = design();
    expect(p2).toBe("cell_p2.kicad_sch");
    const d = e.state.sheets[p2]!;
    expect([d.pageOf, d.page, d.pageName, pageNumber(d)]).toEqual(["cell.kicad_sch", 2, "output", 2]);
    e.dispatch(ben, { type: "page.add", args: { cell: p2 } }); // any page names the cell
    expect(cellPages(e.state, "cell.kicad_sch").map((x) => x.file)).toEqual(["cell.kicad_sch", "cell_p2.kicad_sch", "cell_p3.kicad_sch"]);
    expect(firstPageOf(e.state, "cell_p3.kicad_sch")).toBe("cell.kicad_sch");
  });

  it("each page of each instance is its own sheet instance, under the cell's instance", () => {
    const { e, a, b } = design();
    const inst = sheetInstances(e.state);
    expect(inst.filter((i) => i.file === "cell.kicad_sch").map((i) => i.path)).toEqual([`/root/${a}`, `/root/${b}`]);
    const pages = inst.filter((i) => i.page);
    expect(pages.map((i) => [i.file, i.page!.cell, i.page!.n])).toEqual([["cell_p2.kicad_sch", `/root/${a}`, 2], ["cell_p2.kicad_sch", `/root/${b}`, 2]]);
  });

  it("the same local label on two pages of one instance is one net; instances stay apart; net names don't show the page", () => {
    const { e } = design();
    const nets = computeNetlist(e.state).nets;
    // Designators per instance: R10/R20 are annotated per path in the first instance, the second gets its own.
    const mids = nets.filter((n) => n.name.endsWith("/MID"));
    expect(mids.map((n) => n.name).sort()).toEqual(["/A/MID", "/B/MID"]);
    for (const m of mids) expect(m.nodes.length).toBe(2);
    // Instance A keeps R10 / R20 (instance B's copies are annotated on their own).
    expect(mids.find((n) => n.name === "/A/MID")!.nodes.map((x) => `${x.ref}.${x.pin}`).sort()).toEqual(["R10.2", "R20.2"]);
  });

  it("a hierarchical label on page 2 is a pin of the cell: ERC wants a sheet pin for it", () => {
    const { e, a, b } = design();
    const hier = (vs: ReturnType<typeof runErc>) => vs.filter((v) => v.rule === "hier_label_mismatch").map((v) => v.message).sort();
    expect(hier(runErc(e.state))).toEqual([
      "Hierarchical label OUT has no matching sheet pin in the parent sheet",
      "Hierarchical label OUT has no matching sheet pin in the parent sheet",
      "Hierarchical label VIN has no matching sheet pin in the parent sheet",
      "Hierarchical label VIN has no matching sheet pin in the parent sheet",
    ]);
    for (const s of [a, b]) for (const [name, offset] of [["VIN", 2.54], ["OUT", 5.08]] as const) e.dispatch(ben, { type: "sheetPin.add", args: { sheet: s, name, side: "left", offset } });
    expect(hier(runErc(e.state))).toEqual([]);
    // The sheet pin OUT of A reaches R20 on page 2.
    const box = e.state.sheets["root.kicad_sch"]!.sheets.find((s) => s.uuid === a)!;
    const outPin = box.pins.find((p) => p.name === "OUT")!;
    e.dispatch(ben, { type: "label.add", args: { sheet: "root.kicad_sch", kind: "local", text: "A_OUT", at: outPin.at } });
    const nets = computeNetlist(e.state).nets;
    expect(nets.filter((x) => x.nodes.some((nd) => nd.ref === "R20" && nd.pin === "1")).map((x) => x.name)).toContain("/A_OUT");
  });

  it("a page can't be placed on its own; only an empty extra page can be removed, and later pages move up", () => {
    const { e, p2 } = design();
    expect(() => e.dispatch(ben, { type: "sheet.add", args: { parent: "root.kicad_sch", name: "C", file: p2, at: { x: 10, y: 10 } } })).toThrow(/page 2 of cell\.kicad_sch/);
    expect(() => e.dispatch(ben, { type: "page.remove", args: { file: p2 } })).toThrow(/isn't empty/);
    expect(() => e.dispatch(ben, { type: "page.remove", args: { file: "cell.kicad_sch" } })).toThrow(/first page/);
    e.dispatch(ben, [{ type: "page.add", args: { cell: "cell.kicad_sch" } }, { type: "page.add", args: { cell: "cell.kicad_sch" } }]);
    e.dispatch(ben, { type: "page.remove", args: { file: "cell_p3.kicad_sch" } });
    expect(cellPages(e.state, "cell.kicad_sch").map((d) => [d.file, pageNumber(d)])).toEqual([["cell.kicad_sch", 1], ["cell_p2.kicad_sch", 2], ["cell_p4.kicad_sch", 3]]);
    e.undo(ben);
    expect(cellPages(e.state, "cell.kicad_sch").length).toBe(4);
  });

  it("saves and loads (v23); a v22 design loads unchanged, one page per cell", () => {
    const { e } = design();
    const files = saveProjectV24(e.state);
    expect(JSON.parse(files[Object.keys(files).find((f) => f.includes("cell_p2"))!]!)).toMatchObject({ pageOf: "cell.kicad_sch", page: 2, pageName: "output" });
    const back = loadProject(files).project;
    expect(partition(back)).toEqual(partition(e.state));
    const meta = JSON.parse(files["project.json"]!) as Record<string, unknown>;
    const sheets = Object.fromEntries(Object.entries(meta.sheets as Record<string, string>).filter(([k]) => !k.includes("cell_p2")));
    const old: Record<string, string> = { ...files, "project.json": JSON.stringify({ ...meta, sheets, schemaVersion: 22 }) };
    for (const k of Object.keys(old)) if (k.includes("cell_p2")) delete old[k];
    const v22 = loadProject(old).project;
    expect(v22.schemaVersion).toBe(SCHEMA_VERSION);
    expect(Object.values(v22.sheets).some((d) => d.pageOf)).toBe(false);
  });

  it("adaptPages makes each extra page a sub-sheet on the first page, joined by hierarchical labels; the nets stay the same", () => {
    const { e, a, b } = design();
    for (const s of [a, b]) for (const [name, offset] of [["VIN", 2.54], ["OUT", 5.08]] as const) e.dispatch(ben, { type: "sheetPin.add", args: { sheet: s, name, side: "left", offset } });
    const before = partition(e.state);
    const { project, changes } = adaptPages(e.state);
    expect(changes.map((c) => [c.file, c.pages, c.joined])).toEqual([["cell.kicad_sch", 2, ["MID"]]]);
    expect(changes[0]!.message).toMatch(/KiCad sub-sheets/);
    const first = project.sheets["cell.kicad_sch"]!;
    const box = first.sheets.find((s) => s.file === "cell_p2.kicad_sch")!;
    expect(box.name).toBe("Page 2 output");
    expect(box.pins.map((p) => p.name)).toEqual(["MID", "OUT"]);
    expect(first.labels.filter((l) => l.at.x === box.at.x).map((l) => [l.kind, l.text])).toEqual([["local", "MID"], ["hierarchical", "OUT"]]);
    expect(project.sheets["cell_p2.kicad_sch"]!.labels.map((l) => [l.kind, l.text])).toEqual([["hierarchical", "MID"], ["hierarchical", "OUT"]]);
    expect(Object.values(project.sheets).some((d) => d.pageOf)).toBe(false);
    expect(partition(project)).toEqual(before);
    // The design itself is unchanged, and a second run does nothing.
    expect(e.state.sheets["cell_p2.kicad_sch"]!.pageOf).toBe("cell.kicad_sch");
    expect(adaptPages(project).changes).toEqual([]);
  });
});
