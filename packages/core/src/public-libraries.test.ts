/** Categories as tags, tags per part number, and where a part is now (Qixi Q0577, Q0580). */
import { describe, expect, it } from "vitest";
import { cellCategories, cellHome, categoryName, type Library, type LibraryCell, onlyTagged, partNumbers, samePart, tagCounts, withJlcParts } from "./index.ts";

const row = (value: string, mpn: string, tags?: string) => ({ values: { value }, identity: { mpn, lcsc: `C${value}`, ...(tags ? { tags } : {}) } });

describe("categories", () => {
  it("a cell is under its kind and its tags; a keyword that is a kind's name is one", () => {
    expect(cellCategories({ kind: "ic", keywords: ["LM358", "op amp", "category:Audio"] } as never).map(categoryName)).toEqual(expect.arrayContaining(["Op amps", "Audio"]));
    expect(cellCategories({ kind: "other", keywords: ["category:Sensors"] } as never)).toEqual(["sensor"]);
    expect(cellCategories({ kind: "other", keywords: ["fastener", "category:Screws"] } as never)).toEqual(["Screws"]);
    // The README's own list decides where there is one.
    expect(cellCategories({ kind: "ic", keywords: ["op amp"], categories: ["timer"] } as never).sort()).toEqual(["ic", "timer"]);
  });
});

describe("where a part is", () => {
  const lib = (name: string, ...cells: string[]) => ({ name, cells: Object.fromEntries(cells.map((c) => [c, { name: c }])) }) as unknown as Library;
  it("a shared part that moved is found in JLC parts; one of a person's own library isn't looked for elsewhere", () => {
    const libs: Record<string, Library> = { shared: lib("shared"), "jlc-parts": lib("jlc-parts", "X"), mine: lib("mine") };
    const get = (n: string) => libs[n]!;
    expect(cellHome(get, "shared", "X")?.lib.name).toBe("jlc-parts");
    expect(cellHome(get, "mine", "X")).toBeUndefined();
    expect(samePart({ library: "shared", cell: "X" }, { library: "jlc-parts", cell: "X" })).toBe(true);
    expect(samePart({ library: "mine", cell: "X" }, { library: "jlc-parts", cell: "X" })).toBe(false);
  });
  it("JLC parts are looked through right after the shared parts, unless the design says something of its own", () => {
    const stack = [{ library: "mine", policy: "use" }, { library: "shared", policy: "propose" }, { library: "generic", policy: "use" }] as never;
    expect(withJlcParts(stack, true).map((e) => [e.library, e.policy])).toEqual([["mine", "use"], ["shared", "propose"], ["jlc-parts", "propose"], ["generic", "use"]]);
    expect(withJlcParts(stack, false)).toHaveLength(3);
  });
});

describe("a library's own tags", () => {
  const family = { keywords: ["resistor", "tag:Approved"], table: { columns: ["value"], rows: [row("1k", "A", "Basic"), row("2k", "B", "Extended|Long-lived"), row("3k", "C", "Basic"), row("4k", "D")] } } as unknown as LibraryCell;
  it("belong to a part number or to the whole cell, and narrow a family without touching the cell", () => {
    expect(partNumbers(family).map((p) => [p.mpn, p.tags])).toEqual([["A", ["Basic", "Approved"]], ["B", ["Extended", "Long-lived", "Approved"]], ["C", ["Basic", "Approved"]], ["D", ["Approved"]]]);
    expect(tagCounts(family)).toEqual({ Approved: 4, Basic: 2, Extended: 1, "Long-lived": 1 });
    expect(partNumbers(onlyTagged(family, "Basic")).map((p) => p.mpn)).toEqual(["A", "C"]);
    expect(onlyTagged(family, "Nothing")).toBe(family);
    expect(family.table!.rows).toHaveLength(4);
  });
  it("a library offers a field it has anyway as tags, shown in its own words", () => {
    const fields = [{ field: "jlc", show: { basic: "Basic" } }];
    const rows = (...jlc: (string | undefined)[]) => jlc.map((j, i) => ({ values: {}, identity: { mpn: `P${i}`, ...(j ? { jlc: j } : {}) } }));
    const c = (r: unknown[]) => ({ keywords: ["tag:Approved"], sourcing: { mpn: "M", jlc: "basic" }, table: { columns: [], rows: r } }) as never;
    expect(partNumbers(c(rows("basic", "extended", undefined)), fields).map((p) => p.tags)).toEqual([["Basic", "Approved"], ["extended", "Approved"], ["Approved"]]);
    // No row says one: the cell's holds for all.
    expect(tagCounts(c(rows(undefined, undefined)), fields)).toEqual({ Approved: 2, Basic: 2 });
    expect(tagCounts(c(rows("basic")))).toEqual({ Approved: 1 });
  });
  it("a cell with no part number can have one; a cell without tags has none", () => {
    expect(tagCounts({ keywords: ["tag:Approved"] } as never)).toEqual({ Approved: 1 });
    expect(tagCounts({ keywords: ["op amp"], sourcing: { mpn: "A", jlc: "basic" } } as never)).toBeUndefined();
  });
});
