/** A sub-assembly with a coupling that no longer fits: said, and the assembly that uses it still opens (batch 43 rn1). */
import { applyDir, type AssemblyView, compose, flexibleParts, inverse, makeDriver, type Mate, solveMates, type Transform } from "@niulang/core";
import { describe, expect, it } from "vitest";
import { type KeptLimits, keptLimits, limitDriven, limitKeys, nestedAssembly } from "./nested.ts";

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

/** Limits kept in cells inside (batch 47): a knob (case, shaft) in a box in a machine. */
describe("drive limits kept inside sub-assemblies", () => {
  const z = (deg: number, t: [number, number, number] = [0, 0, 0]): Transform => ({ translate: t, rotate: [0, 0, Math.sin((deg * Math.PI) / 360), Math.cos((deg * Math.PI) / 360)] });
  const ref = (id: string, geometry: object) => ({ id, kind: "named-ref", is: { ref: id }, name: id, aliases: [], role: "other", geometry, faces: [], provenance: {} });
  const solid = (id: string) => ({ item: item(id, "mechanical"), dir: id, bodies: [{ body: { id: `${id}-body` }, step: "", refs: [ref("axis", { type: "axis", origin: [0, 0, 0], dir: [0, 0, 1], radius: 2 }), ref("face", { type: "plane", origin: [0, 0, 0], normal: [0, 0, 1] })] }] });
  const asm = (id: string, parts: [string, string, object, Transform, Record<string, Transform>?][]) => ({ item: item(id, "assembly"), assembly: { instances: parts.map(([i, c, , transform, poses]) => ({ id: i, item: c, transform, ...(poses ? { poses } : {}) })) }, interfaces: [],
    instances: parts.map(([i, c, view, transform]) => ({ id: i, alias: i, item: c, transform, view })) }) as unknown as AssemblyView;
  const empty = (id: string) => ({ item: item(id, "assembly"), dir: id, bodies: [] });
  const end = (instance: string, r: string) => ({ instance, ref: `ref:${r}` });
  const own = [
    { id: "still", kind: "mate", mate: "ground", title: "still", state: "kept", a: end("case", "face") },
    { id: "axle", kind: "mate", mate: "concentric", title: "axle", state: "kept", a: end("shaft", "axis"), b: end("case", "axis") },
    { id: "sits", kind: "mate", mate: "coincident", title: "sits", state: "kept", flip: true, a: end("shaft", "face"), b: end("case", "face") },
  ] as unknown as Mate[];
  const knob = () => asm("knob", [["case", "case", solid("case"), z(0)], ["shaft", "shaft", solid("shaft"), z(0)]]);
  const boxOf = (n: number, turn = 0) => asm("box", Array.from({ length: n }, (_, i) => [`kn${i}`, "knob", empty("knob"), z(0, [30 * i, 0, 0]), ...(turn ? [{ shaft: z(turn) }] : [])] as [string, string, object, Transform]));
  const machine = (place: Transform) => asm("machine", [["b", "box", empty("box"), place]]);
  /** As handlers.ts has it: what a cell stores, by its own drive's numbers. */
  const ctxOf = (box: AssemblyView, stored: Record<string, Record<string, { min: number; max: number }>>, asked: string[] = [], mates = own) => {
    const base = { sub: async (c: string) => (c === "box" ? box : knob()), mates: async (c: string) => (c === "knob" ? mates : []) };
    return { ...base, limits: async (c: string): Promise<KeptLimits> => { asked.push(c); const n = await nestedAssembly(base, await base.sub(c)); return keptLimits(stored[c] ?? {}, n.view, [...(await base.mates(c)), ...n.mates]); } };
  };
  /** The limits a drive of the shaft gets, as places of the shaft against its case (°), so that signs can't hide. */
  const ends = async (box: AssemblyView, stored: Record<string, Record<string, { min: number; max: number }>>, at: Transform) => {
    const n = await nestedAssembly(ctxOf(box, stored), machine(at)), d = makeDriver(n.view, n.mates, { instance: "b/kn0/shaft" }), l = limitDriven(n, d)!;
    expect(limitKeys(n, solveMates(n.view, n.mates))["free:b/kn0/shaft:0"]).toEqual(l);
    const turned = (v: number) => { const f = d.at(v, d.start).transforms, u = applyDir(compose(inverse(f["b/kn0/case"]!), f["b/kn0/shaft"]!), [1, 0, 0]); return Math.round((Math.atan2(u[1], u[0]) * 180) / Math.PI); };
    return [turned(l.min), turned(l.max)].sort((a, b) => a - b);
  };
  /** The same in the knob's own cell. */
  const alone = (l: { min: number; max: number }) => { const d = makeDriver(knob(), own, { instance: "shaft" }); return [l.min, l.max].map((v) => { const u = applyDir(d.at(v, d.start).transforms.shaft!, [1, 0, 0]); return Math.round((Math.atan2(u[1], u[0]) * 180) / Math.PI); }).sort((a, b) => a - b); };
  const places: Transform[] = [z(0), z(70, [5, 6, 7]), { translate: [1, 2, 3], rotate: [1, 0, 0, 0] }, compose({ translate: [0, 0, 0], rotate: [0.6, 0, 0, 0.8] }, z(200))];

  it("one-sided stops stay on their side, however the box stands and the shaft was left", async () => {
    const l = { min: -10, max: 100 }, want = alone(l);
    for (const at of places) for (const turn of [0, 40 * Math.sign(want[1]! + want[0]!)]) expect(await ends(boxOf(1, turn), { knob: { "free:shaft:0": l } }, at)).toEqual(want);
  });

  it("where the box and the knob both keep limits, the box's count", async () => {
    const both = { knob: { "free:shaft:0": { min: -135, max: 135 } }, box: { "free:kn0/shaft:0": { min: -20, max: 20 } } };
    for (const at of places) expect(await ends(boxOf(1), both, at)).toEqual([-20, 20]);
    const n = await nestedAssembly(ctxOf(boxOf(1), both), machine(z(0)));
    expect(n.limits.free).toHaveLength(1);
  });

  it("a mate of the knob whose face is gone: its stops are left out and said, and the machine still opens", async () => {
    const gone = { id: "lost", kind: "mate", mate: "coincident", title: "lost", state: "kept", a: end("shaft", "gone"), b: end("case", "face") } as unknown as Mate;
    const c = ctxOf(boxOf(2), { knob: { "free:shaft:0": { min: -10, max: 100 }, "mate:sits": { min: 0, max: 2 } } }, [], [...own, gone]);
    const n = await nestedAssembly(c, machine(z(0)));
    expect(n.view.instances.map((i) => i.id)).toContain("b/kn1/shaft");
    expect(n.limits.free).toEqual([]);
    expect(n.limits.mates).toEqual({ "mate:b/kn0/sits": { min: 0, max: 2 }, "mate:b/kn1/sits": { min: 0, max: 2 } });
    expect(n.problems.filter((x) => x.includes("drive limits aren't used"))).toEqual([expect.stringMatching(/^knob: .*gone/)]);
    expect(makeDriver(n.view, n.mates, { instance: "b/kn0/shaft" }).start.holds).toBe(true);
  });

  it("many turned knobs of one cell cost that cell's one solve", async () => {
    const asked: string[] = [], stored = { knob: { "free:shaft:0": { min: -135, max: 135 } } };
    const n = await nestedAssembly(ctxOf(boxOf(12, 30), stored, asked), machine(z(0)));
    expect(asked.sort()).toEqual(["box", "knob"]);
    expect(n.limits.free).toHaveLength(12);
    for (const l of n.limits.free) expect([Math.abs(l.min), Math.abs(l.max)].map(Math.round).sort((a, b) => a - b)).toEqual([105, 165]);
  });
});
