/** How the BOM & configs window is set up (Qixi Q0115): what an agent and a person's preferences may say, and what isn't taken. */
import { expect, it } from "vitest";
import { checkBomPrefs, checkBomView } from "./bom-view.ts";
import { type BomCell, childRows, placeIn, topRow, wholeBom } from "./whole-bom.ts";

const cells: Record<string, BomCell> = {
  top: { id: "top", title: "top", instances: [{ id: "i", name: "U", cell: "unit" }], configs: { schemaVersion: 1, options: [], rows: [{ row: "s", changes: { U: { config: "a" } } }, { row: "l", changes: { U: { config: "b" } } }] } as never },
  unit: { id: "unit", title: "unit", instances: [{ id: "i", name: "M", cell: "m" }, { id: "j", name: "Q", cell: "q" }], configs: { schemaVersion: 1, options: [], rows: [{ row: "a" }, { row: "b", notFitted: ["Q"] }] } as never },
  m: { id: "m", title: "m" }, q: { id: "q", title: "q" },
};
const w = wholeBom("top", (r) => cells[r]);

it("an agent's set-up is checked against the cell's variants", () => {
  expect(checkBomView({ view: "list", build: { s: 2 }, columns: ["price", "refs"], closed: ["Boards"], note: " n " }, w)).toEqual({ view: "list", build: { s: 2 }, columns: ["refs", "price"], closed: ["Boards"], note: "n" });
  expect(checkBomView({ view: "tree", variant: "all", onlyDifferences: true, note: "n" }, w)).toMatchObject({ variant: "all", onlyDifferences: true });
  for (const [r, why] of [[{ view: "x", note: "n" }, /view must be/], [{ view: "tree" }, /note must say/], [{ view: "tree", variant: "z", note: "n" }, /no variant "z": s, l/], [{ view: "list", build: { z: 1 }, note: "n" }, /no variant "z"/], [{ view: "list", build: { s: -1 }, note: "n" }, /whole number/], [{ view: "list", build: { s: 1.5 }, note: "n" }, /whole number/], [{ view: "tree", columns: ["weight"], note: "n" }, /columns are any of/], [{ view: "list", closed: ["Toys"], note: "n" }, /closed names groups/]] as const) expect(() => checkBomView(r, w)).toThrow(why);
});

it("a person's columns, shops and board makers: only web addresses, no name twice", () => {
  const p = checkBomPrefs({ shops: [{ name: " Mine ", url: "https://shop.example/x" }] }, { columns: ["refs"] });
  expect(p).toEqual({ columns: ["refs"], shops: [{ name: "Mine", url: "https://shop.example/x" }] });
  for (const bad of [{ shops: [{ name: "a", url: "javascript:alert(1)" }] }, { shops: [{ name: "a", url: "https://u:p@x.example/" }] }, { shops: [{ name: "" }] }, { boardMakers: [{ name: "a" }, { name: "A" }] }, { colour: 1 }, []]) expect(() => checkBomPrefs(bad)).toThrow();
});

it("what a place is in each variant: fitted, not fitted, not there", () => {
  const at = (v: string, ...trail: [string, string][]) => placeIn(w, v, trail.map(([cell, ref]) => ({ cell, refs: [ref] })));
  expect(at("s", ["top", "U"], ["unit", "Q"])).toMatchObject([{ qty: 1, refs: ["Q"] }]);
  expect(at("l", ["top", "U"], ["unit", "Q"])).toMatchObject([{ qty: 0 }]);
  expect(at("l", ["top", "X"])).toEqual([]);
  expect(at("l")).toHaveLength(1);
  expect(childRows(w, topRow(w, ["s", "l"]).cells)[0]!.differs).toBe(true);
});
