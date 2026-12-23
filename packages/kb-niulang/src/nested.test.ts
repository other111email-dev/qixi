/** A sub-assembly with a coupling that no longer fits: said, and the assembly that uses it still opens (batch 43 rn1). */
import { type AssemblyView, flexibleParts, type Mate, solveMates } from "@niulang/core";
import { describe, expect, it } from "vitest";
import { nestedAssembly } from "./nested.ts";

const none = { rotate: [0, 0, 0, 1] as [number, number, number, number] };
const item = (id: string, cellKind: string) => ({ id, title: id, cellKind, children: [] });
const wheel = (id: string) => ({ item: item(id, "mechanical"), dir: id, bodies: [{ body: { id: `${id}-body` }, step: "", refs: [{ id: "bore", kind: "named-ref", is: { ref: "bore" }, name: "bore", aliases: [], role: "other", geometry: { type: "axis", origin: [0, 0, 0], dir: [0, 0, 1], radius: 2 }, faces: [] }] }] });
const box = (bx: number) => ({ item: item("box", "assembly"), assembly: { instances: [] }, interfaces: [], instances: [["a", 0], ["b", bx]].map(([id, x]) => ({ id, alias: id, item: id, transform: { translate: [x, 0, 0], ...none }, view: wheel(id as string) })) }) as unknown as AssemblyView;
const top = { item: item("machine", "assembly"), assembly: { instances: [] }, interfaces: [], instances: [{ id: "gb", alias: "Gearbox", item: "box", transform: { translate: [10, 0, 0], ...none }, view: { item: item("box", "assembly"), dir: "box", bodies: [] } }] } as unknown as AssemblyView;
const gear = { id: "k", kind: "mate", mate: "gear", title: "a to b", state: "kept", a: { instance: "a", ref: "ref:bore" }, b: { instance: "b", ref: "ref:bore" }, ratio: [20, 20] } as unknown as Mate;

describe("a coupling inside a sub-assembly", () => {
  it("comes along when it fits, and is left out and said when its two shafts are on one line", async () => {
    const at = (x: number) => nestedAssembly({ sub: async () => box(x), mates: async () => [gear] }, top);
    const good = await at(20);
    expect(good.problems).toEqual([]);
    expect(good.mates.map((m) => m.id)).toEqual(["gb/k"]);
    const bad = await at(0);
    expect(bad.mates).toEqual([]);
    expect(bad.problems.join()).toMatch(/a to b: the two axes are the same line/);
    expect([...flexibleParts(bad.view, bad.mates)]).toEqual([]);
    expect(solveMates(bad.view, bad.mates).status).toBe("empty");
  });
});
