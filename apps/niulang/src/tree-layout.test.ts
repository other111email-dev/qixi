import { describe, expect, it } from "vitest";
import { layoutTree, oneHop } from "./tree-layout.ts";
import { purposeOf, typeLabel, typeNames } from "./type-names.ts";
import { edgeWords, faceWords } from "./card-words.ts";
import type { Feature } from "@niulang/core";

describe("nest or link (Niulang D0111)", () => {
  const F = ["cube", "slot", "p1", "p2", "fillet"];
  it("a sketch used by one feature nests under it, nothing else", () => {
    const l = layoutTree(F, [{ id: "rect", kind: "sketch", users: ["cube"] }, { id: "slotp", kind: "sketch", users: ["slot"] }]);
    expect(l.under.get("cube")).toEqual({ nested: ["rect"], links: [] });
    expect(l.under.get("slot")).toEqual({ nested: ["slotp"], links: [] });
    expect(l.homeOf.size).toBe(0);
    expect(l.end).toEqual([]);
  });
  it("a sketch used by two pockets: one home row before the first, a link under each", () => {
    const l = layoutTree(F, [{ id: "holes", kind: "sketch", users: ["p2", "p1"] }]);
    expect(l.homesBefore.get("p1")).toEqual(["holes"]);
    expect(l.homeOf.get("holes")).toBe("p1");
    expect(l.under.get("p1")!.links).toEqual(["holes"]);
    expect(l.under.get("p2")!.links).toEqual(["holes"]);
    expect(l.under.get("p1")!.nested).toEqual([]);
  });
  it("unused: a home row at the end; early or placed: a home row even with one user; outside: links only", () => {
    const l = layoutTree(F, [
      { id: "draft", kind: "sketch", users: [] },
      { id: "layout", kind: "sketch", users: ["fillet"], early: true },
      { id: "wall", kind: "parameter", users: ["p1"], homeAt: "cube" },
      { id: "board", kind: "board", users: ["slot"], outside: true },
    ]);
    expect(l.end).toEqual(["draft"]);
    expect(l.homesBefore.get("fillet")).toEqual(["layout"]);
    expect(l.under.get("fillet")!.links).toEqual(["layout"]);
    expect(l.homesBefore.get("cube")).toEqual(["wall"]);
    expect(l.under.get("p1")!.links).toEqual(["wall"]);
    expect(l.under.get("slot")!.links).toEqual(["board"]);
    expect(l.homeOf.has("board")).toBe(false);
  });
  it("users not in the list are ignored", () => {
    const l = layoutTree(F, [{ id: "s", kind: "sketch", users: ["gone", "slot"] }]);
    expect(l.under.get("slot")!.nested).toEqual(["s"]);
  });
  it("one hop: what it depends on and what uses it, no further", () => {
    const uses: [string, string][] = [["slot", "cube"], ["fillet", "slot"], ["slot", "slotp"], ["cube", "rect"]];
    const h = oneHop("slot", uses);
    expect([...h.dependsOn].sort()).toEqual(["cube", "slotp"]);
    expect([...h.usedBy]).toEqual(["fillet"]);
    expect(oneHop("cube", uses).dependsOn).toEqual(new Set(["rect"]));
  });
});

describe("type names (Niulang D0110)", () => {
  const f = (id: string, feature: string, title: string, extra: object = {}) => ({ id, feature, title, ...extra }) as unknown as Feature;
  it("numbered per type in body order; a stored typeName wins", () => {
    const n = typeNames([f("a", "pad", "Cube"), f("b", "pocket", "Slot"), f("c", "pad", "Boss"), f("d", "fillet", "Fillet 1"), f("e", "pocket", "x", { typeName: "Pocket 7" })]);
    expect([...n.values()]).toEqual(["Pad 1", "Pocket 1", "Pad 2", "Fillet 1", "Pocket 7"]);
  });
  it("renamed, the type name stays; a title equal to it is no purpose name", () => {
    expect(typeNames([f("a", "pad", "Lid seat")]).get("a")).toBe("Pad 1");
    expect(purposeOf(f("a", "pad", "Lid seat"), "Pad 1")).toBe("Lid seat");
    expect(purposeOf(f("d", "fillet", "Fillet 1"), "Fillet 1")).toBeUndefined();
    expect(typeLabel(f("x", "direct", "Lens fit", { op: "push-pull" }), "Direct edit 1")).toBe("Direct edit 1: push/pull");
    expect(purposeOf(f("i", "imported", "Imported STEP"), "Imported STEP 1")).toBeUndefined();
  });
});

describe("card words (Niulang D0109)", () => {
  it("a plane facing +X, 30 × 20, and a cylinder", () => {
    expect(faceWords({ surface: "plane", normal: [1, 0, 0], bbox: [[30, 0, 0], [30, 30, 20]], area: 600 })).toBe("Plane, facing +X · 30 × 20 mm · 600 mm²");
    expect(faceWords({ surface: "cylinder", radius: 3, axis: [0, 0, 1], span: [0, 12], bbox: [[0, 0, 0], [6, 6, 12]], area: 226.19 })).toBe("Cylinder Ø6 · 12 mm long · 226 mm²");
  });
  it("a cube's edge is 90° convex; a pocket's floor edge 270° concave", () => {
    const top = { normal: [0, 0, 1] as [number, number, number], bbox: [[0, 0, 30], [30, 30, 30]] as [[number, number, number], [number, number, number]] };
    const side = { normal: [1, 0, 0] as [number, number, number], bbox: [[30, 0, 0], [30, 30, 30]] as [[number, number, number], [number, number, number]] };
    expect(edgeWords({ straight: true, length: 30, mid: [30, 15, 30] }, top, side)).toBe("Straight · 30 mm · 90° convex");
    // A pocket's floor (facing +z) meets its wall (facing −x, at x = 20, the wall going up from z = 10).
    const floor = { normal: [0, 0, 1] as [number, number, number], bbox: [[10, 0, 10], [20, 30, 10]] as [[number, number, number], [number, number, number]] };
    const wall = { normal: [-1, 0, 0] as [number, number, number], bbox: [[20, 0, 10], [20, 30, 30]] as [[number, number, number], [number, number, number]] };
    expect(edgeWords({ straight: true, length: 30, mid: [20, 15, 10] }, floor, wall)).toBe("Straight · 30 mm · 270° concave");
    expect(edgeWords({ straight: false, length: 18.85, mid: [0, 0, 0], circle: { center: [0, 0, 0], axis: [0, 0, 1], radius: 3, full: true } })).toBe("Circle Ø6 · 18.85 mm");
  });
});
