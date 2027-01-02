/** A cell's new id in the page (Qixi Q0084; the review of batch 50's item 1, findings 8 and 9). */
import { expect, it } from "vitest";
import { type CellRename, cellRenamed, cellShown, onCellRenamed, renamedParams, sameCell } from "./cell-renames.ts";

it("what holds the old id is told once; the old name used again later is another cell", () => {
  const windows: Record<string, unknown>[] = [{ cell: "demo/ecc83", path: "a" }, { cell: "amp" }, { cellId: "demo/ecc83" }, {}];
  const off = onCellRenamed((r: CellRename) => windows.forEach((p, i) => (windows[i] = renamedParams(p, r) ?? p)));
  cellRenamed("demo/ecc83", "ecc83");
  expect(windows).toEqual([{ cell: "ecc83", path: "a" }, { cell: "amp" }, { cellId: "ecc83" }, {}]);
  // That cell is deleted and the KiCad file opened again: a window on it stays on it.
  windows.push({ cell: "demo/ecc83" });
  cellRenamed("amp", "amp-2");
  expect(windows.at(-1)).toEqual({ cell: "demo/ecc83" });
  off();
});
it("the first save of a KiCad file is no change of cell: Draw's text, its Undo and the open files go on", () => {
  cellRenamed("demo/ecc83", "ecc83");
  expect(sameCell("demo/ecc83", "ecc83")).toBe(true);
  expect(sameCell("ecc83", "amp")).toBe(false);
  expect(sameCell("ecc83", "demo/ecc83")).toBe(false);
  // Opened only by its folder's name: maybe another cell, so nothing typed for the first goes to it.
  cellRenamed("my/leg", "other-leg", true);
  expect(sameCell("my/leg", "other-leg")).toBe(false);
});
it("once the page has gone on, the old name opened again is another cell", () => {
  cellShown("demo/ecc83");
  cellRenamed("demo/ecc83", "ecc83");
  cellShown("demo/ecc83"); // not drawn with the new one yet
  expect(sameCell("demo/ecc83", "ecc83")).toBe(true);
  cellShown("ecc83");
  expect(sameCell("demo/ecc83", "ecc83")).toBe(true);
  cellShown("amp");
  expect(sameCell("demo/ecc83", "ecc83")).toBe(false);
});
it("a cell's marks, and the trail that led to it, go on under its new id", async () => {
  const { findPills } = await import("./find-pills.ts"), { nav } = await import("./system-nav.ts");
  findPills.add("demo/ecc83", { target: "R1", kind: "part", text: "R1" });
  nav.set({ stack: [{ fromId: "system", fromName: "System", toId: "demo/ecc83", toName: "Amp", ref: "A1", path: "", uuid: "u" }], focus: { designId: "demo/ecc83", nets: ["OUT"], blockRefs: [] } });
  cellRenamed("demo/ecc83", "ecc83");
  expect([findPills.get("demo/ecc83").length, findPills.get("ecc83").map((p) => p.target)]).toEqual([0, ["R1"]]);
  expect([nav.get().stack[0]!.toId, nav.get().focus?.designId]).toEqual(["ecc83", "ecc83"]);
});
