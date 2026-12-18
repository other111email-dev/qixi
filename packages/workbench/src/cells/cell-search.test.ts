import { pageSummary, pagesAtPath, type Project } from "@zhinu/core";
import { describe, expect, it } from "vitest";
import { pageItems, parseQuery, score, searchCells, searchGroups, type SearchItem, subCellItems } from "./cell-search.ts";

const cell = (id: string, label: string, group: SearchItem["group"] = "workspace", words: string[] = [], at?: number): SearchItem => ({ key: `cell:${id}`, kind: "cell", cell: id, label, hint: label, words, group, ...(at ? { at } : {}) });
const pb = { id: "pb", label: "Power Board", group: "workspace" as const };
const pages = pageItems(pb, [
  { path: "/a", name: "Power Board", trail: ["Power Board"], number: 1 },
  { path: "/a/b", name: "Regulators", trail: ["Power Board", "Regulators"], number: 2 },
  { path: "/a/c", name: "Inputs", trail: ["Power Board", "Inputs"], number: 3 },
]);
const items: SearchItem[] = [cell("pb", "Power Board"), cell("cb", "Control Board"), cell("pb1", "Power Board 1", "all"), cell("x", "ecc83-pp", "all", ["preamp"]), ...pages];

describe("title search (L7, D0456)", () => {
  it("words in any order, as typed with slashes and dashes", () => {
    expect(searchCells(items, "board power")[0]!.key).toBe("cell:pb");
    expect(searchCells(items, "/power board - sheet 2").map((x) => x.key)).toContain("page:pb:/a/b");
    expect(searchCells(items, "power board sheet 1")[0]!.key).toBe("page:pb:/a");
  });
  it("initials and a number", () => {
    // pb1: the cell named Power Board 1, and page 1 of Power Board.
    const keys = searchCells(items, "pb1").map((x) => x.key);
    expect(keys).toContain("cell:pb1");
    expect(keys).toContain("page:pb:/a");
    expect(keys).not.toContain("page:pb:/a/b");
    expect(searchCells(items, "pb2").map((x) => x.key)).toEqual(["page:pb:/a/b"]);
  });
  it("sheet numbers and page names", () => {
    expect(searchCells(items, "sheet 3").map((x) => x.key)).toEqual(["page:pb:/a/c"]);
    expect(searchCells(items, "regul")[0]!.key).toBe("page:pb:/a/b");
  });
  it("nicknames match like names; Workspace before All", () => {
    expect(searchCells(items, "preamp").map((x) => x.key)).toEqual(["cell:x"]);
    const r = searchCells(items, "power");
    expect(r.findIndex((x) => x.group === "all")).toBeGreaterThan(r.findLastIndex((x) => x.group === "workspace"));
  });
  it("a cell's id, digits and all", () => {
    expect(score(cell("my/focus-deep-mx8n1wun", "focus-deep-mx8n1wun", "all", ["my/focus-deep-mx8n1wun"]), "my/focus-deep-mx8n1wun")).toBeGreaterThan(0);
  });
  it("an exact name wins; nothing for nonsense", () => {
    expect(score(cell("q", "ecc83-pp"), "ecc83-pp")).toBe(100);
    expect(searchCells(items, "zzz")).toEqual([]);
  });
});

// Ben's examples (d17, 2026-12-04): "vme-wren 1", "top", "vme-wren page 1", "vme-wren p1", and the mockup's "vme p1".
describe("one pill for cell and page (d17, D0469)", () => {
  const vme = { id: "projects/vme-wren", label: "vme-wren", group: "workspace" as const };
  const names = ["vme-wren", "clocks", "bus-buffers", "reset", "leds", "jtag", "fpga-power", "fpga-io"];
  const vmePages = pageItems(vme, names.map((name, i) => ({ path: `/r${i ? `/s${i}` : ""}`, name, trail: i ? ["vme-wren", name] : ["vme-wren"], number: i + 1 })));
  const back = { id: "projects/vme-backplane", label: "vme-backplane", group: "all" as const };
  const list: SearchItem[] = [cell(vme.id, "vme-wren"), cell("projects/hp", "Headphone amp"), cell(back.id, "vme-backplane", "all"), ...vmePages, ...pageItems(back, [{ path: "/b", name: "connectors", trail: ["vme-backplane"], number: 1 }])];
  const bestOf = (q: string) => searchGroups(list, q).best?.item?.key;
  const page1 = "page:projects/vme-wren:/r";

  it.each(["vme-wren 1", "vme-wren page 1", "vme-wren p1", "vme p1", "p1 vme", "page 1 top", "vw1"])("“%s” opens page 1 of vme-wren", (q) => {
    expect(bestOf(q)).toBe(page1);
  });
  it("“top” finds a top page by its name", () => {
    expect(bestOf("top")).toBe(page1);
  });
  it("a page by its name, and by name and number", () => {
    expect(bestOf("fpga power")).toBe("page:projects/vme-wren:/r/s6");
    expect(bestOf("vme 7")).toBe("page:projects/vme-wren:/r/s6");
    expect(bestOf("page 7")).toBe("page:projects/vme-wren:/r/s6");
  });
  it("each page is a row right under its cell, “page 1” written out", () => {
    const { groups } = searchGroups(list, "vme p1");
    expect(groups.map((g) => g.title)).toEqual(["Workspace", "All"]);
    const ws = groups[0]!.rows;
    expect(ws[0]).toMatchObject({ label: "vme-wren" });
    expect(ws[0]!.indent).toBeUndefined();
    expect(ws[1]).toMatchObject({ label: "top", sub: "page 1", indent: true });
    expect(groups[1]!.rows.map((r) => [r.sub ?? "", r.label])).toEqual([["", "vme-backplane"], ["page 1", "top"]]); // a top page reads "top" (its name is the cell's)
  });
  it("the cell's words alone list the cell, not every page", () => {
    const { groups, best } = searchGroups(list, "vme-wren");
    expect(groups[0]!.rows.map((r) => r.label)).toEqual(["vme-wren"]);
    expect(best?.item?.key).toBe("cell:projects/vme-wren");
  });
  it("many matching pages: the best few, then N more pages, keep typing", () => {
    const { groups } = searchGroups(list, "fpga");
    expect(groups[0]!.rows.map((r) => r.label)).toEqual(["vme-wren", "fpga-power", "fpga-io"]);
    const r = searchGroups(list, "p", { pagesPerCell: 3 }); // "p" alone: no page number, no page word: cells by initials only
    expect(r.groups.flatMap((g) => g.rows).every((x) => !x.indent || x.item)).toBe(true);
    const many = searchGroups(list, "vme-wren page", { pagesPerCell: 3 });
    expect(many.groups[0]!.rows.length).toBeLessThanOrEqual(1 + 3 + 1);
  });
  it("nothing typed: the Workspace by last used, the window's own pages under its cell", () => {
    const used = [cell("a", "Older", "workspace", [], 1000), cell("b", "Newer", "workspace", [], 5000), ...pageItems({ id: "a", label: "Older", group: "workspace" }, names.map((name, i) => ({ path: `/x${i}`, name, trail: [name], number: i + 1 })))];
    const { groups } = searchGroups(used, "", { pagesOf: "a", pagesPerCell: 3 });
    expect(groups.map((g) => g.title)).toEqual(["Workspace"]);
    expect(groups[0]!.rows.map((r) => r.sub ? `${r.sub} ${r.label}` : r.label)).toEqual(["Newer", "Older", "page 1 top", "page 2 clocks", "page 3 bus-buffers", "5 more pages, keep typing"]);
  });
  it("nothing typed (batch 30 e5, D0500): Workspace, Recent and All, Recent newest first, All by name and cut", () => {
    const list = [
      cell("w", "Mine", "workspace", [], 9000),
      cell("r1", "Older recent", "recent", [], 1000), cell("r2", "Newer recent", "recent", [], 5000),
      ...Array.from({ length: 12 }, (_, i) => cell(`a${i}`, `All ${String(i).padStart(2, "0")}`, "all")),
      { ...cell("sub", "bitcell", "all"), path: "/x" },
    ];
    const { groups, best } = searchGroups(list, "", { cellsPerGroup: 10 });
    expect(groups.map((g) => g.title)).toEqual(["Workspace", "Recent", "All"]);
    expect(groups[1]!.rows.map((r) => r.label)).toEqual(["Newer recent", "Older recent"]);
    expect(groups[2]!.rows.map((r) => r.label)).toEqual(Array.from({ length: 10 }, (_, i) => `All ${String(i).padStart(2, "0")}`));
    expect(groups[2]!.more).toBe("2 more, keep typing"); // the sub-cell isn't listed until something is typed
    expect(best).toBeUndefined();
    // Typing: the same groups, filtered.
    expect(searchGroups(list, "recent").groups.map((g) => g.title)).toEqual(["Recent"]);
    expect(searchGroups(list, "all 03").groups.map((g) => [g.title, g.rows.map((r) => r.label)])).toEqual([["All", ["All 03"]]]);
  });
  it("reads page words", () => {
    expect(parseQuery("vme-wren page 1")).toMatchObject({ words: ["vme", "wren"], page: 1 });
    expect(parseQuery("vme p12")).toMatchObject({ words: ["vme"], page: 12 });
    expect(parseQuery("top/bitcell 3").path).toEqual(["top", "bitcell 3"]);
  });
});

/** A cell that places the next one `wide` times, `levels` deep (the bottom cell is placed wide^(levels-1) times). */
function deep(levels: number, wide: number): Project {
  const sheets: Record<string, unknown> = {};
  for (let k = 0; k < levels; k++) {
    const file = `L${k}.kicad_sch`;
    sheets[file] = {
      file, uuid: `u${k}`, libSymbols: {}, symbols: [], wires: [], junctions: [], noConnects: [], labels: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 },
      sheets: k + 1 < levels ? Array.from({ length: wide }, (_, i) => ({ uuid: `b${k}-${i}`, name: k + 1 === levels - 1 ? `bitcell_${i}` : `level${k + 1}_${i}`, file: `L${k + 1}.kicad_sch`, pins: [], at: { x: i, y: 0 }, size: { x: 1, y: 1 } })) : [],
    };
  }
  return { schemaVersion: 30, name: "top", rootFile: "L0.kicad_sch", sheets, warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {} } as unknown as Project;
}

describe("the deep-hierarchy guard (d4, D0469)", () => {
  it("a 10-level, 64-wide hierarchy: counted without listing, the search quick and short", () => {
    const p = deep(10, 64);
    const t0 = performance.now();
    const sum = pageSummary(p, { limit: 200 });
    const id = { id: "top", label: "top", group: "workspace" as const };
    const list = [cell("top", "top"), ...pageItems(id, sum.pages), ...subCellItems(id, sum.cells)];
    const r = searchGroups(list, "bitcell");
    const r2 = searchGroups(list, "level 3");
    const ms = performance.now() - t0;
    expect(ms).toBeLessThan(500);
    expect(sum.pages).toHaveLength(200);
    expect(sum.total).toBeGreaterThan(64 ** 8);
    // Each cell once, with its count: the bottom cell is placed 64⁹ times.
    expect(sum.cells).toHaveLength(9);
    const bit = sum.cells.find((c) => c.file === "L9.kicad_sch")!;
    expect(bit.count).toBeGreaterThan(64 ** 8);
    expect(sum.cells.find((c) => c.file === "L1.kicad_sch")!.count).toBe(64);
    expect(sum.cells.find((c) => c.file === "L2.kicad_sch")!.count).toBe(64 * 64);
    // Short: a bounded number of rows, the sub-cell named once with its count.
    const rows = r.groups.flatMap((g) => g.rows);
    expect(rows.length).toBeLessThanOrEqual(15);
    expect(rows.some((x) => x.item?.key === "sub:top:L9.kicad_sch" && /^×/.test(x.note ?? ""))).toBe(true);
    expect(r2.groups.flatMap((g) => g.rows).length).toBeLessThanOrEqual(15);
  });
  it("a typed path lists only what it names", () => {
    const p = deep(6, 64);
    const r = pagesAtPath(p, ["top", "level1_3", "level2_5"]);
    expect(r.pages).toHaveLength(1);
    expect(r.pages[0]!.trail).toEqual(["top", "level1_3", "level2_5"]);
    const many = pagesAtPath(p, ["level1_3", "level2"], 20);
    expect(many.pages).toHaveLength(20);
    expect(many.more).toBe(true);
  });
});
