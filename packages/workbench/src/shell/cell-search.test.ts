import { describe, expect, it } from "vitest";
import { capGroups, emptyGroups, pageItems, score, searchCells, type SearchItem } from "./cell-search.ts";

const cell = (id: string, label: string, group: SearchItem["group"] = "workspace", words: string[] = []): SearchItem => ({ key: `cell:${id}`, kind: "cell", cell: id, label, hint: label, words, group });
const pb = { id: "pb", label: "Power Board", group: "workspace" as const };
const pages = pageItems(pb, [
  { path: "/a", name: "Power Board", trail: ["Power Board"] },
  { path: "/a/b", name: "Regulators", trail: ["Power Board", "Regulators"] },
  { path: "/a/c", name: "Inputs", trail: ["Power Board", "Inputs"] },
]);
const items: SearchItem[] = [cell("pb", "Power Board"), cell("cb", "Control Board"), cell("pb1", "Power Board 1", "all"), cell("x", "ecc83-pp", "all", ["preamp"]), ...pages];

describe("cell search, shared (L7, D0456; batch 26)", () => {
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

describe("the deep-hierarchy guard (batch 26)", () => {
  it("caps each group and counts the rest", () => {
    const rows = [...Array.from({ length: 5 }, (_, i) => cell(`w${i}`, `W ${i}`)), ...Array.from({ length: 70 }, (_, i) => cell(`a${i}`, `A ${i}`, "all"))];
    const c = capGroups(rows, 8);
    expect(c.rows.length).toBe(13);
    expect(c.more).toEqual({ all: 62 });
  });
});

describe("nothing typed (batch 30 e5, D0500)", () => {
  const c = (id: string, group: SearchItem["group"], at?: number): SearchItem => ({ key: `cell:${id}`, kind: "cell", cell: id, label: id, hint: id, group, ...(at ? { at } : {}) });
  it("Workspace as given, Recent newest first, All by name, each cut", () => {
    const items = [c("w2", "workspace"), c("w1", "workspace"), c("old", "recent", 1), c("new", "recent", 9), ...["zeta", "alpha", "mid"].map((x) => c(x, "all"))];
    const r = emptyGroups(items, 2);
    expect(r.rows.map((x) => x.cell)).toEqual(["w2", "w1", "new", "old", "alpha", "mid"]);
    expect(r.more).toEqual({ all: 1 });
  });
  it("typing ranks Workspace, then Recent, then All", () => {
    const items = [c("pump all", "all"), c("pump recent", "recent", 5), c("pump mine", "workspace")];
    expect(searchCells(items, "pump").map((x) => x.group)).toEqual(["workspace", "recent", "all"]);
  });
});
