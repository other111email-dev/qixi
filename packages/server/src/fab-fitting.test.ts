/**
 * Which part of a placed cell a mark in its schematic is about (batch 49 item 10): its designator may be another part's
 * by now. By the symbol's id where the copy has it, else by what the parts look like; else as it was when placed, and said.
 */
import { boardFromLayout, type Layout, topCell } from "@zhinu/board";
import { jlcAssembly } from "@zhinu/board/fab";
import { boardWithAmp, boardWithFilter } from "@zhinu/board/testing";
import { applyRow, type CellRow, type CellRowsTable, type Project } from "@zhinu/core";
import { expect, it } from "vitest";
import { builtOtherwise, type CellAsBuilt, fittingsOf, fittingsText } from "./fab-fitting.ts";
import { type OtherCells, symbolIds } from "./layout-blocks.ts";

type Sym = { id: string; ref: string; page?: string; dnp?: boolean; Value?: string; MPN?: string };
const project = (...symbols: Sym[]) => ({ sheets: Object.fromEntries([...new Set(symbols.map((s) => s.page ?? "s"))].map((page) => [page, { symbols: symbols.filter((s) => (s.page ?? "s") === page).map(({ id, ref, dnp = false, page: _p, ...f }) => ({ uuid: id, dnp, fields: { Reference: ref, ...f }, annotations: [{ path: `/${page}`, reference: ref, unit: 1 }] })) }])) }) as unknown as Project;
/** The board with A1 (R1 and R2) placed, `marked` when it was; `ids`: the symbols kept with it. */
function board(marked: string[], ids?: Record<string, string[]>): Layout {
  const db = structuredClone(boardWithFilter({ pour: false })), a1 = topCell(db).instances.find((i) => i.block)!;
  if (ids) a1.block!.parts = ids;
  for (const i of db.cells.find((c) => c.name === a1.cell)!.instances) i.pcb = { ...i.pcb!, value: "1k", dnp: marked.includes(i.name) };
  return db;
}
const order = (db: Layout, now: Project | undefined) => {
  const cells = { find: () => (now ? { id: "x", name: "filter", dir: "", project: now } : undefined), footprint: () => undefined } as unknown as OtherCells;
  const f = fittingsOf(db, undefined, cells), a = jlcAssembly(boardFromLayout(db), { fittings: f.of });
  return { out: a.unfitted, unsure: f.unsure.map((u) => u.part), unread: f.unread, text: fittingsText(f) };
};
const R2: Sym = { id: "b", ref: "R2", Value: "1k" }, ids = { R1: ["/s/a"], R2: ["/s/b"] };
// R1 became R5, and another part is R1.
const renamed = (old: boolean, added: boolean, value = "1k") => project({ id: "a", ref: "R5", dnp: old, Value: "1k" }, { id: "n", ref: "R1", dnp: added, Value: value }, R2);

it("a renumbered part keeps its own mark, whatever its old designator is now", () => {
  expect(order(board(["R1"], ids), renamed(true, false))).toMatchObject({ out: ["A1/R1"], text: undefined });
  expect(order(board([], ids), renamed(false, true))).toMatchObject({ out: [], text: undefined });
  // Marked and cleared since, under its new name.
  expect(order(board([], ids), renamed(true, false)).out).toEqual(["A1/R1"]);
  expect(order(board(["R1"], ids), renamed(false, true)).out).toEqual([]);
});

it("deleted and another part drawn in its place: as placed, and said", () => {
  const r = order(board(["R1"], ids), project({ id: "n", ref: "R1", Value: "1k" }, R2));
  expect(r).toMatchObject({ out: ["A1/R1"], unsure: ["A1/R1"] });
  expect(r.text).toMatch(/can't be told.*A1\/R1 marked "do not populate"\. Update the layouts of cells/);
  // Only deleted: as placed, nothing to doubt.
  expect(order(board(["R1"], ids), project(R2))).toMatchObject({ out: ["A1/R1"], text: undefined });
});

it("placed before the symbols were kept: by looks, and in doubt as placed, both ways", () => {
  expect(order(board([]), project({ id: "a", ref: "R1", dnp: true, Value: "1k" }, R2))).toMatchObject({ out: ["A1/R1"], text: undefined });
  expect(order(board(["R1"]), project({ id: "a", ref: "R1", Value: "1k" }, R2))).toMatchObject({ out: [], text: undefined });
  for (const value of ["1k", "10k"]) {
    // R5 looks like R2 as much as like R1: marked, it could be either.
    expect(order(board(["R1"]), renamed(true, false, value))).toMatchObject({ out: ["A1/R1"], unsure: ["A1/R1", "A1/R2"] });
    expect(order(board([]), renamed(false, true, value))).toMatchObject({ out: [], unsure: ["A1/R1"] });
  }
});

it("the cell it was placed from is gone: every part as placed, and said, whatever its part names now", () => {
  const r = order(board(["R1"], ids), undefined);
  expect(r).toMatchObject({ out: ["A1/R1"], unread: ["A1"] });
  expect(r.text).toMatch(/^The schematic behind A1 isn't there or can't be read/);
});

it("pages with the same symbol ids: each part by its page; an id still there twice by designator and looks", () => {
  // The page p2 is a copy of p1 as a file. Nothing changed since placing: always as placed.
  const pages = (r1: boolean, r2: boolean, second = "p2") => project({ id: "a", ref: "R1", page: "p1", dnp: r1, Value: "1k" }, { id: "a", ref: "R2", page: second, dnp: r2, Value: "1k" }, { id: "a", ref: "R3", page: "p3", dnp: !r1, Value: "1k" });
  for (const second of ["p2", "p1"]) for (const [r1, r2] of [[true, false], [false, true], [true, true], [false, false]] as const) {
    const now = pages(r1, r2, second), marked = [...(r1 ? ["R1"] : []), ...(r2 ? ["R2"] : [])];
    const kept = Object.fromEntries([...symbolIds(now)].filter(([r]) => r !== "R3"));
    expect(Object.keys(kept)).toEqual(second === "p2" ? ["R1", "R2"] : []);
    for (const parts of [kept, undefined]) expect(order(board(marked, parts), now).out).toEqual(marked.map((r) => `A1/${r}`));
  }
  // Marked since: the part on its own page.
  expect(order(board([], { R1: ["/p1/a"], R2: ["/p2/a"] }), pages(false, true))).toMatchObject({ out: ["A1/R2"], text: undefined });
  // The id came to be there twice since it was kept: the designator, when it looks the same.
  const twice = project({ id: "a", ref: "R1", dnp: true, Value: "1k" }, { id: "a", ref: "R2", Value: "1k" });
  expect(order(board(["R1"], { R1: ["/s/a"], R2: ["/s/a"] }), twice)).toMatchObject({ out: ["A1/R1"], text: undefined });
});

it("a part of several units is known by any of them", () => {
  const now = project({ id: "u2", ref: "R7", dnp: true, Value: "1k" }, { id: "n", ref: "R1", Value: "1k" }, R2);
  expect(order(board([], { R1: ["/s/u1", "/s/u2"], R2: ["/s/b"] }), now)).toMatchObject({ out: ["A1/R1"], text: undefined });
});

it("the same cell twice on the board: each copy's parts", () => {
  const db = board([], ids), top = topCell(db), a1 = top.instances.find((i) => i.block)!;
  top.instances.push({ ...structuredClone(a1), name: "A2", at: { x: a1.at.x + 3e7, y: a1.at.y } });
  expect(order(db, renamed(true, false)).out).toEqual(["A1/R1", "A2/R1"]);
});

/** A schematic with these parts, as `applyRow` takes it. */
const drawn = (parts: Record<string, Record<string, string>>) => ({
  name: "p", rootFile: "r", libraries: { bindings: {} },
  sheets: { r: { uuid: "root", file: "r", sheets: [], libSymbols: {}, wires: [], labels: [], junctions: [], noConnects: [], buses: [], busEntries: [], busAliases: [], texts: [], symbols: Object.entries(parts).map(([ref, fields]) => ({ uuid: ref, libId: "Device:R", at: { x: 0, y: 0 }, angle: 0, unit: 1, inBom: true, onBoard: true, dnp: false, fields: { Reference: ref, ...fields }, pins: {}, annotations: [{ path: "/root", reference: ref, unit: 1 }] })) } },
}) as unknown as Project;
const FILTER = drawn({ R1: { Value: "1k" }, R2: { Value: "1k" } }), AMP = drawn({ J1: { Value: "HDR" }, R1: { Value: "2k", MPN: "RC-2K" }, A1: { Value: "filter", Zhinu_Item: "my/filter" } }), TOP = drawn({ J1: { Value: "HDR" }, U1: { Value: "amp", Zhinu_Item: "my/amp" } });
const cellsOf = (all: Record<string, Project>) => {
  const find = (id: string) => (all[id] ? { id, name: id.slice(3), dir: id, project: all[id]! } : undefined);
  return { find: ({ item, design }: { item?: string; design?: string }) => find((item ?? design)!), idNow: (id: string) => id, footprint: () => undefined } as unknown as OtherCells;
};
const table = (...rows: CellRow[]): CellRowsTable => ({ schemaVersion: 2, options: [], rows });
const building = (tables: Record<string, CellRowsTable>): CellAsBuilt => (cell, config) => {
  if (!tables[cell.id]) return undefined;
  const r = applyRow(cell.project, tables[cell.id], config);
  return { row: r.row!.row, project: r.project, partConfigs: r.partConfigs, ...(r.row!.kind === "simulation" ? { simulation: true } : {}) };
};

it("a block built as a config of its own cell: its parts that differ from the layout are named, a cell inside it too", () => {
  const cells = cellsOf({ "my/filter": FILTER, "my/amp": AMP }), db = boardWithAmp({ pour: false });
  const amp = table({ row: "plain" }, { row: "hot", changes: { R1: { fields: { Value: "3k", MPN: "RC-3K" } } } }, { row: "deep", changes: { A1: { config: "low" } } }), filter = table({ row: "std" }, { row: "low", notFitted: ["R2"] });
  const said = (config: string | undefined, tables = { "my/amp": amp, "my/filter": filter }) => builtOtherwise(db, TOP, config ? { U1: config } : {}, cells, building(tables));
  expect(said(undefined)).toEqual([]);
  expect(said("hot")).toEqual([expect.stringMatching(/^U1 is built as amp's config hot, but the board has amp's layout as drawn, so JLC gets the drawn parts for U1\/R1:/)]);
  expect(said("deep")).toEqual([expect.stringContaining("for U1/A1:"), expect.stringMatching(/^U1\/A1 is built as filter's config low.* U1\/A1\/R2:/)]);
  // The default config of the cell inside, which nobody named; one for simulation only builds nothing.
  expect(said("plain", { "my/amp": amp, "my/filter": { ...filter, default: "low" } })).toEqual([expect.stringMatching(/^U1\/A1 is built as filter's default config low/)]);
  expect(said("plain", { "my/amp": amp, "my/filter": table({ row: "sim", kind: "simulation", notFitted: ["R2"] }) })).toEqual([]);
  // A config that isn't there any more: said, and the package goes on.
  expect(said("gone")).toEqual([expect.stringMatching(/^U1 is built as amp's config gone, which can't be read/)]);
});

it("random configs at two depths: a part is named when, and only when, its cell's config has it otherwise", () => {
  let x = 4711, named = 0, not = 0;
  const n = (k: number) => ((x = (x * 48271) % 2147483647), x % k);
  const cells = cellsOf({ "my/filter": FILTER, "my/amp": AMP }), db = boardWithAmp({ pour: false });
  for (let i = 0; i < 400; i++) {
    // The books: per config, the parts it has otherwise, and the filter's config in the amp.
    const books: Record<string, Set<string>> = {}, inside: Record<string, string | undefined> = {};
    const rows = (cell: string, refs: string[]) => table(...[0, 1, 2].map((k): CellRow => {
      const row = `${cell}${k}`, differ = (books[row] = new Set<string>()), changes: NonNullable<CellRow["changes"]> = {}, notFitted: string[] = [];
      for (const ref of refs) {
        const what = n(7), value = ref === "J1" ? "HDR" : cell === "a" ? "2k" : "1k";
        if (what === 0) changes[ref] = { fields: { Value: "9k" } };
        else if (what === 1) changes[ref] = { fields: { MPN: "NEW" } };
        else if (what === 2) notFitted.push(ref);
        else if (what === 3) changes[ref] = { fields: { Value: value, Note: "x" } }; // nothing of what it is ordered as
        else if (what === 4) changes[ref] = { fields: { Tolerance: "1%" } };
        if (what < 3 || what === 4) differ.add(ref);
      }
      if (cell === "a" && n(2)) {
        changes["A1"] = { config: (inside[row] = `f${n(3)}`) };
        differ.add("A1");
      }
      return { row, ...(notFitted.length ? { notFitted } : {}), ...(Object.keys(changes).length ? { changes } : {}) };
    }));
    const tables = { "my/amp": { ...rows("a", ["R1", "J1"]), default: `a${n(3)}` }, "my/filter": { ...rows("f", ["R1", "R2"]), default: `f${n(3)}` } };
    const config = n(3) ? `a${n(3)}` : undefined, amp = config ?? tables["my/amp"].default, filter = inside[amp] ?? tables["my/filter"].default;
    const said = builtOtherwise(db, TOP, config ? { U1: config } : {}, cells, building(tables)).join("\n");
    const all = { "U1/R1": books[amp]!.has("R1"), "U1/J1": books[amp]!.has("J1"), "U1/A1/R1": books[filter]!.has("R1"), "U1/A1/R2": books[filter]!.has("R2") };
    for (const [ref, differs] of Object.entries(all)) {
      expect(new RegExp(`(?:for|,) ${ref}[,:]`).test(said), `${ref} in ${config}: ${said}\n${JSON.stringify(tables)}`).toBe(differs);
      if (differs) named++;
      else not++;
    }
  }
  expect(Math.min(named, not)).toBeGreaterThan(300);
});
