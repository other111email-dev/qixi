/** Niulang's Find a cell… items (batch 30 e5, Niulang 0228): Workspace, Recent, All; never a cell Niulang can't open. */
import { describe, expect, it } from "vitest";
import { finderItems } from "./cell-find.tsx";

const items = [
  { id: "piston", title: "Piston", cellKind: "mechanical" as const, dir: "projects/piston/piston" },
  { id: "scissor", title: "Scissor test", cellKind: "assembly" as const, dir: "projects/scissor/scissor" },
  { id: "hat", title: "Hat bracket", cellKind: "mechanical" as const, dir: "projects/hat/hat" },
  { id: "test-led", title: "test LED", cellKind: "board" as const, dir: "projects/test-led/test-led", noBody: true as const },
];

describe("finderItems (batch 30 e5)", () => {
  it("the person's cells are the Workspace, opened lately is Recent with when, the rest All; no Zhinü schematic", () => {
    const now = Date.parse("2026-12-08T22:00:00Z");
    const r = finderItems(items, undefined, [], ["scissor"], [{ id: "piston", at: "2026-12-08T21:56:00Z" }, { id: "test-led", at: "2026-12-08T21:00:00Z" }], now);
    expect(r.map((x) => [x.cell, x.group])).toEqual([["piston", "recent"], ["scissor", "workspace"], ["hat", "all"]]);
    expect(r.find((x) => x.cell === "piston")!.note).toMatch(/min ago/);
  });
});
