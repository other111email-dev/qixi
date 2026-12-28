/**
 * A placed part with a joint inside it (batch 47 item 6, Niulang 0258): a knob, whose shaft turns in its case, in a bigger
 * assembly. The measure is the same solids placed straight in the assembly: both must move the same.
 */
import { describe, expect, it } from "vitest";
import { type AssemblyView, compose, type MateDraftWithId, type MotionInput, type MotionResult, type NestedMate, runModel, type Transform, translateMotion, type Vec3 } from "@niulang/core";
import { loadMujoco } from "./motion-load.ts";
import { axis, boxMass, boxPiece, input, mate, part, place, plane, view } from "./test-motion.ts";

const mj = await loadMujoco();
const Y: Vec3 = [0, 1, 0], Z: Vec3 = [0, 0, 1];

// The base's pin and the boom's are along y; "down" is −z. The case is a 10 mm cube round its shaft's axis, the shaft a 40 mm bar.
const base = () => part("base", { pin: axis([0, 0, 0], Y), side: plane([0, 5, 0], Y), end: plane([0, 0, 0], Z) });
const boom = () => part("boom", { hole: axis([0, 0, 0], Y), face: plane([0, 5, 0], [0, -1, 0]), seat: plane([0, 15, 0], Y), tip: axis([100, 0, 0], Y), top: plane([0, 0, 5], Z) });
const kase = () => part("case", { back: plane([0, 0, 0], [0, -1, 0]), bore: axis([0, 0, 0], Y), front: plane([0, 10, 0], Y), top: plane([0, 0, 5], Z) });
const shaft = () => part("shaft", { pin: axis([0, 0, 0], Y), face: plane([0, 10, 0], [0, -1, 0]), end: plane([0, 14, 0], Y), top: plane([0, 0, 2], Z) });
const arm = () => part("arm", { back: plane([0, 0, 0], [0, -1, 0]), hole: axis([0, 0, 0], Y), top: plane([0, 0, 2], Z) });
const kind = (v: ReturnType<typeof part>) => { v.item.cellKind = "assembly"; v.bodies = []; return v; };
const MASS = { boom: boxMass([50, 10, 0], [100, 10, 10], 2.7), case: boxMass([0, 5, 0], [10, 10, 10], 1.2), shaft: boxMass([20, 12, 0], [40, 4, 4], 2.7), arm: boxMass([30, 2, 0], [60, 4, 4], 2.7) };

/** The knob's own mates, as its cell keeps them; `up`: the placed knob they are read through. */
const own = (up: string): NestedMate[] => [mate("still", "ground", "case:back"), mate("axle", "concentric", "shaft:pin", "case:bore"), mate("sits", "coincident", "shaft:face", "case:front")]
  .map((m) => ({ ...m, id: `${up}/${m.id}`, in: up, a: { ...m.a, instance: `${up}/${m.a.instance}` }, ...(m.b ? { b: { ...m.b, instance: `${up}/${m.b.instance}` } } : {}) }));
type Row = [string, ReturnType<typeof part>, Transform];
const knob = (id: string, t: Transform, turn = 0): AssemblyView["instances"] => {
  const v = view([[id, kind(part("knob")), t], [`${id}/case`, kase(), t], [`${id}/shaft`, shaft(), compose(t, place([0, 0, 0], Y, turn))]]);
  return v.instances.map((i) => (i.id === id ? i : { ...i, in: id }));
};
const withKnobs = (rows: Row[], ...knobs: AssemblyView["instances"][]): AssemblyView => { const v = view(rows); return { ...v, instances: [...v.instances, ...knobs.flat()] }; };
const model = (i: MotionInput) => { const t = translateMotion(i); expect(t.blocked).toEqual([]); return t; };
const track = (r: MotionResult | ReturnType<typeof runModel>, id: string) => { const t = Object.entries(r.frames.values).find(([k]) => k === id); if (!t) throw new Error(`no track ${id}: ${Object.keys(r.frames.values).join(", ")}`); return t[1]; };
const far = (a: number[], b: number[]) => Math.max(...a.map((x, i) => Math.abs(x - b[i]!)));

const ground = mate("ground", "ground", "base:end");
const boomPin = [mate("pin", "concentric", "boom:hole", "base:pin"), mate("side", "coincident", "boom:face", "base:side")];
/** The knob held on the end of the boom by its case. */
const onBoom = (c: string): MateDraftWithId[] => [mate("k-back", "coincident", `${c}:back`, "boom:seat"), mate("k-axis", "concentric", `${c}:bore`, "boom:tip"), mate("k-top", "angle", `${c}:top`, "boom:top", { angle: 0 })];
const tip = place([100, 15, 0]);
const inBoom = (more = {}) => input(withKnobs([["base", base(), place()], ["boom", boom(), place()]], knob("kn", tip)), [ground, ...boomPin, ...onBoom("kn/case"), ...own("kn")], { boom: MASS.boom, kn: { bodies: [] }, "kn/case": MASS.case, "kn/shaft": MASS.shaft }, more);

describe("a placed part with a joint inside it", () => {
  it("on a part that itself moves, it swings as the same solids placed straight there, and keeps its energy", () => {
    const t = model(inBoom());
    expect(t.model.joints.map((j) => [j.id, j.kind, j.label])).toEqual([["pin", "turn", "boom turns on base (pin)"], ["kn/axle", "turn", "kn/shaft turns on kn/case (axle)"]]);
    expect(t.groups.map((g) => [g.parts, g.still])).toEqual([[["base"], true], [["boom", "kn", "kn/case"], false], [["kn/shaft"], false]]);
    const flat = model(input(view([["base", base(), place()], ["boom", boom(), place()], ["case", kase(), tip], ["shaft", shaft(), tip]]), [ground, ...boomPin, ...onBoom("case"), mate("axle", "concentric", "shaft:pin", "case:bore"), mate("sits", "coincident", "shaft:face", "case:front")], MASS));
    const a = runModel(mj, t.model, { seconds: 1 }), b = runModel(mj, flat.model, { seconds: 1 });
    for (const [x, y] of [["pin/position", "pin/position"], ["kn/axle/position", "axle/position"]] as const) {
      expect(far(track(a, x), track(b, y)), x).toBeLessThan(1e-6);
      expect(Math.max(...track(a, x).map(Math.abs)), x).toBeGreaterThan(30); // both really swing, so the comparison says something
    }
    // Kept: what the total wanders is the integrator's ripple (0258: as large as the speed of the swing times the step), so
    // it halves with the step, and it is the same as with the solids placed straight there.
    expect(Math.abs(a.energy!.off - b.energy!.off)).toBeLessThan(1e-6);
    const half = runModel(mj, t.model, { seconds: 1, step: a.step / 2 }).energy!.off / a.energy!.off;
    expect(half).toBeGreaterThan(0.45);
    expect(half).toBeLessThan(0.55);
  });

  it("two of the same part move each on their own", () => {
    const at = (x: number) => place([x, 5, 0]), hold = (k: string, x: number) => [mate(`${k}-back`, "coincident", `${k}/case:back`, "base:side"), mate(`${k}-axis`, "concentric", `${k}/case:bore`, `base:p${x}`), mate(`${k}-top`, "angle", `${k}/case:top`, "base:end", { angle: 0 })];
    const wall = part("base", { side: plane([0, 5, 0], Y), end: plane([0, 0, 0], Z), p0: axis([0, 0, 0], Y), p100: axis([100, 0, 0], Y) });
    const i = input(withKnobs([["base", wall, place()]], knob("a", at(0)), knob("b", at(100))), [ground, ...hold("a", 0), ...hold("b", 100), ...own("a"), ...own("b")], { "a/shaft": MASS.shaft, "b/shaft": MASS.shaft },
      { motors: [{ id: "m", joint: "a/axle", drive: "angle", value: [[0, 0], [1, 60]] }, { id: "n", joint: "b/axle", drive: "angle", value: [[0, 0], [1, -30]] }] });
    const r = runModel(mj, model(i).model, { seconds: 1 });
    expect(track(r, "a/axle/position").at(-1)).toBeCloseTo(60, 1);
    expect(track(r, "b/axle/position").at(-1)).toBeCloseTo(-30, 1);
  });

  // An arm on the shaft of a knob held on the base.
  const held = (more: { arm?: MateDraftWithId[]; turn?: number; extra?: MateDraftWithId[]; masses?: MotionInput["masses"] } = {}, set = {}) => input(
    withKnobs([["base", base(), place()], ["arm", arm(), compose(place([0, 19, 0]), place([0, 0, 0], Y, more.turn ?? 0))]], knob("kn", place([0, 5, 0]), more.turn)),
    [ground, mate("k-back", "coincident", "kn/case:back", "base:side"), mate("k-axis", "concentric", "kn/case:bore", "base:pin"), mate("k-top", "angle", "kn/case:top", "base:end", { angle: 0 }), ...own("kn"),
      ...(more.arm ?? [mate("on", "coincident", "arm:back", "kn/shaft:end"), mate("round", "concentric", "arm:hole", "kn/shaft:pin"), mate("key", "angle", "arm:top", "kn/shaft:top", { angle: 0 })]), ...(more.extra ?? [])],
    more.masses ?? { arm: MASS.arm, "kn/shaft": MASS.shaft }, set);

  it("the bigger assembly's mates hold on to the solid that turns: the motor carries both", () => {
    const t = model(held({}, { motors: [{ id: "m", joint: "kn/axle", drive: "angle", value: 0 }] }));
    expect(t.groups.filter((g) => !g.still).map((g) => g.parts)).toEqual([["arm", "kn/shaft"]]);
    const m = runModel(mj, t.model, { seconds: 0.2 }).tracks.find((x) => x.what === "motor")!;
    // mm³ × g/cm³ → kg, × g (mm/s² → N) × how far out.
    expect(Math.abs(m.last)).toBeCloseTo(((40 * 16 * 20 + 60 * 16 * 30) * 2.7 * 9.80665) / 1e6, 4);
  });

  it("its shaft is in the way of another part when the two may touch", () => {
    const i = inBoom({ gravity: [0, 0, -1], held: ["boom"], touch: [{ id: "t", a: "kn/shaft", b: "floor" }] });
    i.view.instances.push(...view([["floor", part("floor", { top: plane([0, 0, 0], Z) }), place([0, 0, -30])]]).instances);
    i.setup.held.push("floor");
    const pieces = [boxPiece(i.view, "kn/shaft", [20, 12, 0], [40, 4, 4]), boxPiece(i.view, "floor", [100, 0, -5], [400, 400, 10])];
    const r = runModel(mj, model(i).model, { seconds: 1.5, pieces });
    // Its lower corner, 40 mm out and 2 mm under its middle, rests 30 mm down: 40 sin a + 2 cos a = 30.
    const a = (Math.abs(track(r, "kn/axle/position").at(-1)!) * Math.PI) / 180;
    expect(40 * Math.sin(a) + 2 * Math.cos(a)).toBeCloseTo(30, 1);
  });

  it("a joint its own cell holds at an angle is named, and can be let go for the run", () => {
    const at0: NestedMate = { ...mate("zero", "angle", "kn/shaft:top", "kn/case:top", { angle: 0 }), id: "kn/zero", in: "kn" };
    const t = translateMotion(held({ extra: [at0] }));
    expect(t.model.joints).toEqual([]);
    expect(t.holding.filter((h) => h.mate.startsWith("kn/")).map((h) => h.mate)).toEqual(["kn/zero"]);
    expect(model(held({ extra: [at0] }, { release: ["kn/zero"] })).model.joints.map((j) => j.id)).toEqual(["kn/axle"]);
  });

  it("a mass given for the placed part as a whole goes evenly through its solids", () => {
    const bare = { arm: MASS.arm, kn: { bodies: [] }, "kn/case": boxMass([0, 5, 0], [10, 10, 10]), "kn/shaft": boxMass([20, 12, 0], [40, 4, 4]) };
    expect(translateMotion(held({ masses: bare })).noMass.map((x) => x.part)).toEqual(["kn/shaft"]);
    const grams = (masses: object[]) => model(held({ masses: bare }, { masses })).groups.find((g) => !g.still)!.grams! - 60 * 16 * 2.7e-3;
    // The case is 1000 mm³, the shaft 640.
    expect(grams([{ part: "kn", grams: 8.2 }])).toBeCloseTo(3.2, 6);
    expect(grams([{ part: "kn", grams: 8.2 }, { part: "kn/shaft", grams: 5 }])).toBeCloseTo(5, 6);
    expect(translateMotion(held({ masses: bare }, { masses: [{ part: "kn", grams: 8.2 }, { part: "kn/case", grams: 9 }] })).blocked.join()).toContain("given more than kn as a whole");
  });

  it("whole masses: a solid of the cell's own, and masses on two levels, are counted once", () => {
    // The knob's cell has a cover its assembly doesn't place (360 mm³), beside its case (1000) and shaft (640): 2000 mm³ in all.
    const kn = (masses: object[], held1: string[] = []) => {
      const i = held({ arm: [], masses: { arm: MASS.arm, kn: boxMass([0, 0, 0], [10, 6, 6]), "kn/case": boxMass([0, 5, 0], [10, 10, 10]), "kn/shaft": boxMass([20, 12, 0], [40, 4, 4]) } }, { masses, held: held1 });
      return { ...i, mates: i.mates.filter((m) => !m.id.startsWith("k-")) }; // on nothing, so all of it moves
    };
    const total = (i: MotionInput) => { const t = translateMotion(i); expect(t.noMass.filter((x) => x.part.startsWith("kn"))).toEqual([]); return t.groups.filter((g) => g.parts.some((x) => x.startsWith("kn"))).reduce((s, g) => s + g.grams!, 0); };
    expect(total(kn([{ part: "kn", grams: 9 }]))).toBeCloseTo(9, 6);
    expect(total(kn([{ part: "kn", grams: 9 }, { part: "kn/shaft", grams: 5 }]))).toBeCloseTo(9, 6);
    // A box of 20 g with the knob in it, a lid of its own, and the knob's 8 g (its shaft 5 of them) given too.
    const g = kn([]), into = (x: string) => (x.startsWith("kn") ? `box/${x}` : x);
    const nested: MotionInput = { ...g,
      view: { ...g.view, instances: [...view([["box", kind(part("box")), place()], ["box/lid", part("lid"), place([0, 60, 0])]]).instances.map((i) => (i.id === "box" ? i : { ...i, in: "box" })), ...g.view.instances.map((i) => ({ ...i, id: into(i.id), ...(i.in ? { in: into(i.in) } : i.id === "kn" ? { in: "box" } : {}) }))] },
      mates: g.mates.map((m) => ({ ...m, id: into(m.id), ...("in" in m ? { in: into(m.in as string) } : {}), a: { ...m.a, instance: into(m.a.instance) }, ...(m.b ? { b: { ...m.b, instance: into(m.b.instance) } } : {}) })),
      masses: { ...Object.fromEntries(Object.entries(g.masses).map(([k, m]) => [into(k), m])), box: { bodies: [] }, "box/lid": boxMass([0, 0, 0], [10, 10, 10]) } };
    const box = (masses: object[]) => { const t = translateMotion({ ...nested, setup: { ...nested.setup, masses: masses as never } }); expect(t.noMass.filter((x) => x.part.startsWith("box"))).toEqual([]); return t.groups.filter((x) => x.parts.some((y) => y.startsWith("box"))).reduce((s, x) => s + x.grams!, 0); };
    expect(box([{ part: "box", grams: 20 }])).toBeCloseTo(20, 6);
    expect(box([{ part: "box", grams: 20 }, { part: "box/kn", grams: 8 }])).toBeCloseTo(20, 6);
    expect(box([{ part: "box", grams: 20 }, { part: "box/kn", grams: 8 }, { part: "box/kn/shaft", grams: 5 }])).toBeCloseTo(20, 6);
  });

  it("two solids its own cell holds still both stay with it", () => {
    // A cover grounded in the knob's cell, with nothing but a pin between it and the case.
    const i = inBoom(), cover = part("cover", { hole: axis([0, 0, 0], Y), face: plane([0, 0, 0], Y) });
    i.view.instances.push({ ...view([["kn/cover", cover, tip]]).instances[0]!, in: "kn" });
    const extra: NestedMate[] = [{ ...mate("cover", "ground", "kn/cover:face"), id: "kn/cover-still", in: "kn" }, { ...mate("pin", "concentric", "kn/cover:hole", "kn/case:bore"), id: "kn/cover-pin", in: "kn" }];
    const t = model({ ...i, mates: [...i.mates, ...extra], masses: { ...i.masses, "kn/cover": boxMass([0, -1, 0], [10, 2, 10], 1.2) } });
    expect(t.groups.filter((g) => !g.still).map((g) => [...g.parts].sort())).toEqual([["boom", "kn", "kn/case", "kn/cover"], ["kn/shaft"]]);
  });

  it("the stops its own cell keeps are on the right side whichever way round the joint is told, also where an angle holding it was let go", () => {
    const stop = (dir: Vec3, min: number, max: number) => ({ part: "kn/shaft", kind: "turn" as const, dir, min, max });
    const at = (i: MotionInput) => { const t = model(i); expect(t.unused).toEqual([]); return t.model.joints.find((j) => j.id === "kn/axle")!.limits!; };
    const i = held(), a = at({ ...i, innerLimits: [stop(Y, -20, 135)] }), b = at({ ...i, innerLimits: [stop([0, -1, 0], -135, 20)] });
    expect([a.min, a.max].map((x) => Math.round(Math.abs(x) * 100) / 100).sort((x, y) => x - y)).toEqual([20, 135]);
    expect([b.min, b.max]).toEqual([a.min, a.max]);
    // A motor told past the 20° side stops there; the other side is free that far.
    const to = (deg: number) => track(runModel(mj, model({ ...i, innerLimits: [stop(Y, -20, 135)], setup: { ...i.setup, motors: [{ id: "m", joint: "kn/axle", drive: "angle", value: [[0, 0], [0.3, deg]], limit: 20 }] as never } }).model, { seconds: 0.6 }), "kn/axle/position").at(-1)!;
    const short = Math.abs(a.min) < Math.abs(a.max) ? -1 : 1;
    expect(Math.abs(to(short * 60))).toBeLessThan(21);
    expect(Math.abs(to(-short * 60))).toBeGreaterThan(59);
    // Held at an angle by the bigger assembly: no word about limits; let go, they are there.
    const zero = mate("hold", "angle", "kn/shaft:top", "base:end", { angle: 0 });
    const h = held({ extra: [zero] }), limits = { innerLimits: [stop(Y, -20, 135)], driveLimits: { "free:kn/shaft:0": { min: -10, max: 60 } } };
    expect(translateMotion({ ...h, ...limits }).unused).toEqual([]);
    expect(at({ ...held({ extra: [zero] }, { release: ["hold"] }), innerLimits: limits.innerLimits })).toEqual(a);
    const own1 = at({ ...held({ extra: [zero] }, { release: ["hold"] }), ...limits }); // what the bigger assembly keeps goes first
    expect([own1.min, own1.max].map((x) => Math.round(Math.abs(x))).sort((x, y) => x - y)).toEqual([10, 60]);
  });

  it("limits kept for its joint stop it here too", () => {
    const i = held();
    const t = model({ ...i, driveLimits: { "free:kn/shaft:0": { min: -20, max: 135 } } });
    expect(t.unused).toEqual([]);
    const l = t.model.joints[0]!.limits!;
    expect([l.min, l.max].map((x) => Math.round(Math.abs(x) * 100) / 100).sort((a, b) => a - b)).toEqual([20, 135]);
  });
});
