import { describe, expect, it } from "vitest";
import { Cell, CellFile, cellOf, Interface, NamedRef, newCellNode } from "./format.ts";

const prov = { by: "Ben", at: "2026-11-24T00:00:00Z" };

describe("Phase 0 formats", () => {
  it("reads an item, a named reference and an interface about both sides", () => {
    const item = Cell.parse({ id: "ecc83-enclosure", kind: "cell", schemaVersion: 2, is: { cell: "ecc83-enclosure" }, title: "ECC83 enclosure", cellKind: "mechanical" });
    expect(item.children).toEqual([]);
    // A cell file from before D0467 (item.json: kind "item", itemKind, children by item) reads the same.
    const old = Cell.parse({ id: "asm", kind: "item", schemaVersion: 1, is: { item: "asm" }, title: "Asm", itemKind: "assembly", children: [{ item: "ecc83-enclosure", qty: 2 }] });
    expect(old).toEqual({ id: "asm", kind: "cell", schemaVersion: 2, is: { cell: "asm" }, title: "Asm", cellKind: "assembly", children: [{ cell: "ecc83-enclosure", qty: 2 }] });
    const ref = NamedRef.parse({ id: "ref-standoff-2", kind: "named-ref", is: { ref: "ref-standoff-2" }, name: "Standoff 2", body: "body-enclosure-base", role: "mount", geometry: { type: "axis", origin: [10, 10, 3], dir: [0, 0, 1], radius: 1.6 }, provenance: prov });
    expect(ref.faces).toEqual([]);
    const iface = Interface.parse({
      id: "if-p5",
      kind: "interface",
      interface: "mounting",
      title: "P5 on Standoff 2",
      sides: [
        { side: "board", item: "ecc83-pp", ref: "P5" },
        { side: "mechanical", item: "ecc83-enclosure", namedRef: "ref-standoff-2" },
      ],
      provenance: prov,
    });
    expect(iface.tolerance).toBe(0.2);
  });

  it("reads a cell's README front matter (kbSchemaVersion 6) and derives its kind and parts from its views (Q0006, e11)", () => {
    const file = CellFile.parse({ id: "pair", kind: "cell", schemaVersion: 3, title: "Pair", provenance: { by: "Ben" } });
    expect(cellOf(file, ["assembly"], ["a", "b", "a"])).toEqual({ id: "pair", kind: "cell", schemaVersion: 3, is: { cell: "pair" }, title: "Pair", cellKind: "assembly", children: [{ cell: "a", qty: 2 }, { cell: "b", qty: 1 }] });
    expect(cellOf(file, ["schematic"]).cellKind).toBe("board");
    expect(cellOf(file, []).cellKind).toBe("mechanical"); // nothing yet: a new part
    expect(cellOf(CellFile.parse({ ...file, cellKind: "board" }), ["3d"]).cellKind).toBe("board"); // a kept hint wins
    // An old cell.json and item.json read too.
    expect(cellOf(CellFile.parse({ id: "asm", kind: "item", schemaVersion: 1, is: { item: "asm" }, title: "Asm", itemKind: "assembly", children: [{ item: "x", qty: 2 }] }), []).children).toEqual([{ cell: "x", qty: 2 }]);
    // What a new cell writes: identity only.
    expect(newCellNode({ id: "p", title: "P", partNumber: "P-1" })).toEqual({ id: "p", kind: "cell", schemaVersion: 3, title: "P", partNumber: "P-1" });
  });

  it("refuses face numbers as anchors (Niulang D0003): a ref needs geometry and a name", () => {
    expect(NamedRef.safeParse({ id: "x", kind: "named-ref", is: { ref: "x" }, body: "b", face: 6, provenance: prov }).success).toBe(false);
  });
});
