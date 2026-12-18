/**
 * Page numbers and the deep-hierarchy guard (batch 26 N4 / d4, D0469): page-list.ts walks the hierarchy in
 * sheetInstances' order without listing every instance; designators A1… for sheet boxes (design format v24).
 */
import { describe, expect, it } from "vitest";
import { sheetInstances } from "./connectivity.ts";
import { designItems } from "./design-items.ts";
import { Engine, type Host } from "./engine.ts";
import { type LibSymbol, type Project, SCHEMA_VERSION } from "./model.ts";
import { adaptPages } from "./pages.ts";
import { mergeKicad } from "./reimport.ts";
import { adaptSymbolViews } from "./symbol-views.ts";
import { numberSheetBoxes, PageTree, pageChildren, pageNumbers, pageSummary, pagesAtPath, pageTotal, tooManyPagesToWalk } from "./page-list.ts";
import type { Actor } from "./provenance.ts";
import { loadProject, saveProjectV24 } from "./storage.ts";

const ben: Actor = { kind: "human", id: "Ben" };
const host = (): Host => {
  let t = 0, n = 0;
  return { now: () => `2026-12-04T01:00:${String(t++ % 60).padStart(2, "0")}Z`, newId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}` };
};
const empty = (file: string, uuid: string) => ({ file, uuid, libSymbols: {}, symbols: [], wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 } });

/** root places Power (2 pages) twice and IO once; Power places Reg; Power's page 2 places Reg too. */
function design() {
  const p: Project = { schemaVersion: SCHEMA_VERSION, name: "board", rootFile: "root.kicad_sch", warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {}, sheets: { "root.kicad_sch": empty("root.kicad_sch", "root") } };
  const e = new Engine(p, host());
  const at = (y: number) => ({ x: 100, y });
  e.dispatch(ben, [
    { type: "sheet.add", args: { parent: "root.kicad_sch", name: "Power A", file: "power.kicad_sch", at: at(20) } },
    { type: "sheet.add", args: { parent: "root.kicad_sch", name: "Power B", file: "power.kicad_sch", at: at(60) } },
    { type: "sheet.add", args: { parent: "root.kicad_sch", name: "IO", file: "io.kicad_sch", at: at(100) } },
    { type: "sheet.add", args: { parent: "power.kicad_sch", name: "Reg", file: "reg.kicad_sch", at: at(20) } },
  ]);
  e.dispatch(ben, { type: "page.add", args: { cell: "power.kicad_sch", name: "filters" } });
  const p2 = Object.values(e.state.sheets).find((d) => d.pageOf === "power.kicad_sch")!.file;
  e.dispatch(ben, { type: "sheet.add", args: { parent: p2, name: "Reg 2", file: "reg.kicad_sch", at: at(20) } });
  return e;
}

describe("page numbers without listing (D0469)", () => {
  it("numbers, paths and the total match sheetInstances", () => {
    const p = design().state;
    const all = sheetInstances(p);
    const sum = pageSummary(p, { limit: 1000 });
    expect(sum.total).toBe(all.length);
    expect(sum.pages.map((x) => x.path)).toEqual(all.map((i) => i.path));
    expect(sum.pages.map((x) => x.number)).toEqual(all.map((_, i) => i + 1));
    // Power's second page is a page row, named by its page name.
    expect(sum.pages.find((x) => x.cellPage === 2)).toMatchObject({ name: "filters" });
  });
  it("each sub-cell once, with how often it is placed", () => {
    const sum = pageSummary(design().state);
    const by = Object.fromEntries(sum.cells.map((c) => [c.file, c.count]));
    expect(by).toEqual({ "power.kicad_sch": 2, "reg.kicad_sch": 4, "io.kicad_sch": 1 });
    expect(sum.cells.find((c) => c.file === "reg.kicad_sch")!.in).toEqual(["Power A"]);
  });
  it("an instance's children, the instance at a path, a typed path", () => {
    const p = design().state;
    const t = new PageTree(p);
    const kids = pageChildren(p, t.root().path)!;
    expect(kids.map((k) => k.name)).toEqual(["Power A", "Power B", "IO"]);
    const powerB = kids[1]!;
    expect(t.at(powerB.path)!.number).toBe(powerB.number);
    expect(pagesAtPath(p, ["power b", "reg"]).pages.map((x) => x.trail.join("/"))).toEqual(["board/Power B/Reg"]);
    expect(pagesAtPath(p, ["A2"]).pages.map((x) => x.name)).toEqual(["Power B"]);
  });
  it("the Workspace tree: p N · name rows, the top page first, a pages badge", () => {
    const p = design().state;
    const items = designItems(p, { id: "x", label: "board" });
    const sch = items.entries.find((e) => e.key === "schematic")!;
    expect(sch.badge).toBe(`${sheetInstances(p).length} pages`);
    expect(sch.children!.map((r) => r.label)).toEqual(["page 1 · top", "page 2 · Power A", expect.stringMatching(/^page \d+ · Power B$/), expect.stringMatching(/^page \d+ · IO$/)]);
    expect(sch.children![1]!.children!.map((r) => r.label)).toEqual(["page 3 · Reg", "page 4 · filters"]);
    expect(sch.children![1]!.hint).toMatch(/A1 · page 2$/);
  });
});

describe("designators for sheet boxes (v24, D0469)", () => {
  it("sheet.add proposes the next free A<n> on the parent; one given is kept", () => {
    const e = design();
    expect(e.state.sheets["root.kicad_sch"]!.sheets.map((s) => s.ref)).toEqual(["A1", "A2", "A3"]);
    e.dispatch(ben, { type: "sheet.add", args: { parent: "root.kicad_sch", name: "Spare", file: "io.kicad_sch", at: { x: 10, y: 10 }, ref: "A9" } });
    expect(e.state.sheets["root.kicad_sch"]!.sheets.at(-1)!.ref).toBe("A9");
    expect(() => e.dispatch(ben, { type: "sheet.add", args: { parent: "root.kicad_sch", name: "Again", file: "io.kicad_sch", at: { x: 10, y: 10 }, ref: "A9" } })).toThrow(/A9 is already used/);
  });
  it("the v23 → v24 migration proposes them in reading order and says so", () => {
    const p = JSON.parse(JSON.stringify(design().state)) as Project;
    for (const d of Object.values(p.sheets)) for (const s of d.sheets) delete s.ref;
    const files = saveProjectV24(p);
    files["project.json"] = JSON.stringify({ ...JSON.parse(files["project.json"]!), schemaVersion: 23 });
    const back = loadProject(files).project;
    expect(back.schemaVersion).toBe(SCHEMA_VERSION);
    expect(back.sheets["root.kicad_sch"]!.sheets.map((s) => `${s.ref} ${s.name}`)).toEqual(["A1 Power A", "A2 Power B", "A3 IO"]);
    expect(back.warnings.at(-1)).toMatch(/Format v24 \(D0469\).*root\.kicad_sch: A1 Power A, A2 Power B, A3 IO/);
  });
});

describe("the deep-hierarchy guard beyond the page walker (batch 26 core review 3)", () => {
  /** `levels` sheet files, each placing the next `wide` times (64⁹ pages for 10 × 64), a resistor on the bottom one. */
  function deep(levels: number, wide: number): Project {
    const sheets: Project["sheets"] = {};
    for (let k = 0; k < levels; k++) {
      const file = `L${k}.kicad_sch`;
      sheets[file] = { ...empty(file, `u${k}`), sheets: k + 1 < levels ? Array.from({ length: wide }, (_, i) => ({ uuid: `b${k}-${i}`, name: `level${k + 1}_${i}`, file: `L${k + 1}.kicad_sch`, pins: [], at: { x: i, y: 0 }, size: { x: 1, y: 1 } })) : [] };
    }
    return { schemaVersion: SCHEMA_VERSION, name: "top", rootFile: "L0.kicad_sch", sheets, warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {} };
  }
  it("designItems (cell.items, the Workspace tree) on a 10-level, 64-wide design: quick, ERC not run, the page count", () => {
    const p = deep(10, 64);
    const t0 = Date.now();
    expect(tooManyPagesToWalk(p)).toBe(true);
    const items = designItems(p, { id: "x", label: "deep" });
    expect(Date.now() - t0).toBeLessThan(1000);
    const sch = items.entries.find((e) => e.key === "schematic")!;
    expect(sch.badge).toMatch(/e\+\d+ pages/);
    const erc = items.entries.find((e) => e.key === "checks")!.children!.find((c) => c.label === "ERC")!;
    expect(erc).toMatchObject({ badge: "not run" });
    expect(erc.note).toMatch(/too many to check here/);
  });
  it("a design under the limit is still walked and checked", () => {
    const p = deep(3, 4); // 1 + 4 + 16 pages
    expect(pageTotal(p)).toBe(21);
    expect(tooManyPagesToWalk(p)).toBe(false);
    expect(designItems(p, { id: "x", label: "small" }).entries.find((e) => e.key === "checks")!.children![0]!.badge).not.toBe("not run");
  });
});

describe("numbers as the KiCad export writes them (batch 26 core review 1, 2, 11)", () => {
  it("a box from KiCad keeps its page text; Zhinü's boxes take the next numbers KiCad doesn't use", () => {
    const p = JSON.parse(JSON.stringify(design().state)) as Project;
    const root = p.sheets["root.kicad_sch"]!;
    const [a, b] = root.sheets;
    // KiCad numbered Power A 7 and Power B 3 (its order, not file order); IO was made in Zhinü.
    const raw = (uuid: string, page: string) => `(sheet (uuid "${uuid}") (instances (project "board" (path "/root" (page "${page}")))))`;
    root.kicad = { head: [], libSymbols: {}, items: { [a!.uuid]: raw(a!.uuid, "7"), [b!.uuid]: raw(b!.uuid, "3") }, passthrough: [] };
    const n = pageNumbers(p);
    const byName = (name: string) => [...n].filter(([path]) => new PageTree(p).at(path)?.name === name).map(([, x]) => x);
    expect(byName("board")).toEqual([1]);
    expect(byName("Power A")).toEqual([7]);
    expect(byName("Power B")).toEqual([3]);
    // Every number once; the free ones skip 1, 3 and 7.
    expect(new Set(n.values()).size).toBe(n.size);
    expect([...n.values()].filter((x) => ![1, 3, 7].includes(x)).sort((x, y) => x - y)).toEqual([2, 4, 5, 6, 8, 9, 10]);
    // The summary and the tree say the same numbers.
    const sum = pageSummary(p, { limit: 1000 });
    expect(sum.pages.map((x) => [x.path, x.number])).toEqual([...n].sort((x, y) => sum.pages.findIndex((q) => q.path === x[0]) - sum.pages.findIndex((q) => q.path === y[0])));
  });

  it("the export's order: a page's boxes, then the cell's extra pages, then symbols with a schematic behind them", () => {
    const e = design();
    const BLK: LibSymbol = {
      libId: "Test:Blk", fields: { Reference: "X", Value: "Blk" }, power: "none", unitCount: 1, pinNames: { offset: 0.508, hidden: false }, pinNumbersHidden: false,
      pins: [{ number: "1", name: "IN", type: "input", at: { x: -7.62, y: 0 }, angle: 0, length: 2.54, hidden: false, nameSize: 1.27, numberSize: 1.27, unit: 0, bodyStyle: 0 }],
      graphics: [{ kind: "rect", a: { x: -5.08, y: 5.08 }, b: { x: 5.08, y: -5.08 }, unit: 0, bodyStyle: 0, width: 0.254, fill: "background" }],
    };
    const x1 = e.dispatch(ben, { type: "symbol.place", args: { sheet: "power.kicad_sch", libSymbol: BLK, at: { x: 150, y: 100 }, reference: "X1" } }).created[0]!;
    e.dispatch(ben, { type: "symbol.linkSchematic", args: { uuid: x1, file: "Blk.kicad_sch" } });
    const p = e.state;
    const t = new PageTree(p);
    const powerA = pageChildren(p, t.root().path)!.find((k) => k.name === "Power A")!;
    expect(pageChildren(p, powerA.path)!.map((k) => k.name)).toEqual(["Reg", "filters", expect.stringMatching(/^X1/)]);
    // Same numbers as the export: number the adapted project (pages and symbol views made sheet boxes) in its order.
    const adapted = adaptSymbolViews(adaptPages(p).project, "sheet").project;
    const exported = new Map(sheetInstances(adapted).map((i, k) => [i.path, k + 1]));
    expect(pageNumbers(p)).toEqual(exported);
    expect(pageNumbers(adapted)).toEqual(exported);
    // Flatten: the symbol views' pages are gone; the export's own numbers stay unique.
    const flat = pageNumbers(adaptSymbolViews(adaptPages(p).project, "flatten").project);
    expect(new Set(flat.values()).size).toBe(flat.size);
    expect(flat.size).toBeLessThan(exported.size);
  });

  it("a cell placed inside itself through symbols: sizes don't depend on where they were first asked (review 11)", () => {
    const e = design();
    const BLK = (file: string): LibSymbol => ({
      libId: `Test:${file}`, fields: { Reference: "X", Value: file }, power: "none", unitCount: 1, pinNames: { offset: 0.508, hidden: false }, pinNumbersHidden: false,
      pins: [], graphics: [{ kind: "rect", a: { x: -5.08, y: 5.08 }, b: { x: 5.08, y: -5.08 }, unit: 0, bodyStyle: 0, width: 0.254, fill: "background" }],
    });
    // io places a symbol whose schematic is reg; reg places one whose schematic is io: a cycle through symbol views.
    const a = e.dispatch(ben, { type: "symbol.place", args: { sheet: "io.kicad_sch", libSymbol: BLK("a"), at: { x: 150, y: 100 }, reference: "X1" } }).created[0]!;
    const b = e.dispatch(ben, { type: "symbol.place", args: { sheet: "reg.kicad_sch", libSymbol: BLK("b"), at: { x: 150, y: 100 }, reference: "X2" } }).created[0]!;
    e.dispatch(ben, { type: "symbol.linkSchematic", args: { uuid: a, file: "reg.kicad_sch" } });
    e.dispatch(ben, { type: "symbol.linkSchematic", args: { uuid: b, file: "io.kicad_sch" } });
    const p = e.state;
    const sum = pageSummary(p, { limit: 100_000 });
    expect(sum.total).toBe(sum.pages.length);
    expect(sum.pages.length).toBe(sheetInstances(p).length);
    expect(new Set(sum.pages.map((x) => x.number)).size).toBe(sum.pages.length);
  });
});

describe("one designator namespace per sheet, kept across re-import (batch 26 core review 4, 5)", () => {
  const BOARD: LibSymbol = {
    libId: "Test:Board", fields: { Reference: "A", Value: "Board" }, power: "none", unitCount: 1, pinNames: { offset: 0.508, hidden: false }, pinNumbersHidden: false,
    pins: [], graphics: [{ kind: "rect", a: { x: -5.08, y: 5.08 }, b: { x: 5.08, y: -5.08 }, unit: 0, bodyStyle: 0, width: 0.254, fill: "background" }],
  };
  it("a placed board (prefix A) skips the sheet boxes' A1, A2, A3", () => {
    const e = design();
    const u = e.dispatch(ben, { type: "symbol.place", args: { sheet: "root.kicad_sch", libSymbol: BOARD, at: { x: 200, y: 100 } } }).created[0]!;
    const s = e.state.sheets["root.kicad_sch"]!.symbols.find((x) => x.uuid === u)!;
    expect(s.annotations[0]!.reference).toBe("A4");
  });
  it("flattening a symbol view renumbers a copied box whose designator the parent already uses", () => {
    const e = design();
    const x = e.dispatch(ben, { type: "symbol.place", args: { sheet: "root.kicad_sch", libSymbol: BOARD, at: { x: 200, y: 100 }, reference: "X9" } }).created[0]!;
    // X9's schematic is power.kicad_sch, whose box Reg is A1, like the root's Power A.
    e.dispatch(ben, { type: "symbol.linkSchematic", args: { uuid: x, file: "power.kicad_sch" } });
    const flat = adaptSymbolViews(e.state, "flatten").project.sheets["root.kicad_sch"]!;
    const refs = flat.sheets.map((s) => s.ref);
    expect(new Set(refs).size).toBe(refs.length);
    expect(refs.slice(0, 3)).toEqual(["A1", "A2", "A3"]);
  });
  it("a box changed in KiCad comes back with Zhinü's designator", () => {
    const cur = JSON.parse(JSON.stringify(design().state)) as Project;
    const root = cur.sheets["root.kicad_sch"]!;
    const box = root.sheets[0]!;
    root.kicad = { head: [], libSymbols: {}, items: { [box.uuid]: `(sheet (uuid "${box.uuid}") (at 100 20))` }, passthrough: [] };
    const inc = JSON.parse(JSON.stringify(cur)) as Project;
    const incRoot = inc.sheets["root.kicad_sch"]!;
    for (const s of incRoot.sheets) delete s.ref; // KiCad has no designators for sheets
    incRoot.sheets[0]!.at = { x: 120, y: 20 };
    incRoot.kicad = { head: [], libSymbols: {}, items: { [box.uuid]: `(sheet (uuid "${box.uuid}") (at 120 20))` }, passthrough: [] };
    const merged = mergeKicad(cur, inc).sheets["root.kicad_sch"]!;
    expect(merged.sheets.find((s) => s.uuid === box.uuid)).toMatchObject({ ref: "A1", at: { x: 120, y: 20 } });
  });
});

describe("numberSheetBoxes: A1… at KiCad import (batch 27 e22)", () => {
  const bare = () => {
    const p = JSON.parse(JSON.stringify(design().state)) as Project;
    for (const d of Object.values(p.sheets)) for (const b of d.sheets) delete b.ref;
    return p;
  };
  it("numbers every box in page order, one designator per box", () => {
    const p = bare();
    const got = numberSheetBoxes(p);
    // Pages: 2 Power A, 3 Reg, 4 filters, 5 Reg 2, 6 Power B (the same boxes again), 10 IO.
    expect(got).toEqual(["A1 Power A", "A2 Reg", "A3 Reg 2", "A4 Power B", "A5 IO"]);
    const refs = Object.values(p.sheets).flatMap((d) => d.sheets.map((b) => b.ref));
    expect(new Set(refs).size).toBe(5);
    expect(numberSheetBoxes(p)).toEqual([]); // a second run changes nothing
  });
  it("skips designators the cell's parts and kept boxes use", () => {
    const p = bare();
    const root = p.sheets[p.rootFile]!;
    root.sheets.find((b) => b.name === "IO")!.ref = "A1";
    (root.symbols as unknown[]).push({ fields: {}, annotations: [{ path: "/root", reference: "A2", unit: 1 }] });
    const got = numberSheetBoxes(p);
    expect(got.map((x) => x.split(" ")[0])).toEqual(["A3", "A4", "A5", "A6"]);
    expect(root.sheets.find((b) => b.name === "IO")!.ref).toBe("A1");
  });
});
