/** Mechanisms (Niulang 0243, batch 43 n1): couplings, tangent, width and slot, and mates inside sub-assemblies. */
import { describe, expect, it } from "vitest";
import type { AssemblyView, ItemView } from "./api.ts";
import { FastChecker, MeshBvh } from "./clash.ts";
import { makeDriver, speedUp, sweepDrive } from "./drive.ts";
import type { NamedRef, Transform, Vec3 } from "./format.ts";
import { applyDir, applyPoint, compose, inverse, len, norm, sub } from "./geom.ts";
import { couplingNow, flexibleParts, Mate, type MateDraftWithId, type MateType, type NestedMate, mateReadings, proposeMate, solveMates, withTeeth } from "./mates.ts";

const prov = { by: "Ben", at: "2026-12-22T00:00:00Z", origin: "human" as const, verified: false };
type G = NamedRef["geometry"];
const axis = (origin: Vec3, dir: Vec3, radius?: number): G => ({ type: "axis", origin, dir, ...(radius ? { radius } : {}) }) as G;
const plane = (origin: Vec3, normal: Vec3): G => ({ type: "plane", origin, normal }) as G;
function part(id: string, refs: Record<string, G>, faces: Record<string, NamedRef["faces"]> = {}, cellKind: "mechanical" | "assembly" = "mechanical"): ItemView {
  return {
    item: { id, kind: "cell", schemaVersion: 2, is: { cell: id }, title: id, cellKind, children: [] },
    dir: id,
    bodies: Object.keys(refs).length ? [{
      body: { id: `${id}-body`, kind: "mechanical-body", schemaVersion: 1, is: { body: `${id}-body` }, title: id, units: "mm", about: [] },
      step: "x.step",
      refs: Object.entries(refs).map(([r, geometry]) => ({ id: r, kind: "named-ref", is: { ref: r }, name: r, aliases: [], body: `${id}-body`, role: "other", geometry, faces: faces[r] ?? [], provenance: prov }) as NamedRef),
    }] : [],
  };
}
const at = (t: Vec3 = [0, 0, 0], rotate: Transform["rotate"] = [0, 0, 0, 1]): Transform => ({ translate: t, rotate });
const turn = (ax: Vec3, deg: number): Transform["rotate"] => { const h = (deg * Math.PI) / 360; return [ax[0] * Math.sin(h), ax[1] * Math.sin(h), ax[2] * Math.sin(h), Math.cos(h)]; };
const view = (instances: [string, ItemView, Transform, string?][]): AssemblyView => ({
  assembly: { id: "asm", kind: "assembly", schemaVersion: 1, instances: [] },
  item: { id: "mech", kind: "cell", schemaVersion: 2, is: { cell: "mech" }, title: "Mech", cellKind: "assembly", children: [] },
  instances: instances.map(([id, v, transform, up]) => ({ id, alias: id.split("/").join(" › "), transform, view: v, ...(up ? { in: up } : {}) })),
  interfaces: [],
});
const end = (s: string) => { const [instance, ref] = s.split(":"); return { instance: instance!, ref: `ref:${ref}` }; };
const mate = (id: string, type: MateType, a: string, b?: string, more: Partial<MateDraftWithId> = {}): MateDraftWithId => ({ id, mate: type, title: id, a: end(a), ...(b ? { b: end(b) } : {}), ...more });
/** How far a direction of a part has turned about an axis (°). */
const turned = (t: Transform, dir: Vec3, k: Vec3): number => {
  const u = applyDir(t, dir);
  const x: Vec3 = [dir[1] * u[2] - dir[2] * u[1], dir[2] * u[0] - dir[0] * u[2], dir[0] * u[1] - dir[1] * u[0]];
  return (Math.atan2(x[0] * k[0] + x[1] * k[1] + x[2] * k[2], dir[0] * u[0] + dir[1] * u[1] + dir[2] * u[2]) * 180) / Math.PI;
};
const Z: Vec3 = [0, 0, 1];
const wheel = (id: string, r = 10) => part(id, { bore: axis([0, 0, 0], Z, r), bottom: plane([0, 0, 0], [0, 0, -1]) });
const frame = (n: number, gap = 30) => part("frame", { top: plane([0, 0, 0], Z), ...Object.fromEntries(Array.from({ length: n }, (_, i) => [`p${i}`, axis([gap * i, 0, 0], Z, 2)])) });
const onPin = (w: string, i: number): MateDraftWithId[] => [mate(`${w}-c`, "concentric", `${w}:bore`, `frame:p${i}`), mate(`${w}-f`, "coincident", `${w}:bottom`, "frame:top")];
const ground = mate("g", "ground", "frame:top");

describe("couplings: turning one part turns the other", () => {
  const two = (b: Transform = at([30, 0, 0])) => view([["frame", frame(2), at()], ["a", wheel("a"), at()], ["b", wheel("b", 20), b]]);
  const base = [ground, ...onPin("a", 0), ...onPin("b", 1)];

  it("gear: 20 : 40 teeth turn the other gear half as far, the other way, from either side", () => {
    const v = two(), ms = [...base, mate("gear", "gear", "a:bore", "b:bore", { ratio: [20, 40] })];
    const s = solveMates(v, ms);
    expect(s.status).toBe("under");
    expect(s.free.map((f) => f.count)).toEqual([1, 1]);
    expect(s.coupled).toEqual(["a and b turn together, 20 : 40 (gear)"]);
    const f = makeDriver(v, ms, { instance: "a" }).at(90);
    expect(f.holds).toBe(true);
    expect(turned(f.transforms.a!, [1, 0, 0], Z)).toBeCloseTo(90, 3);
    expect(turned(f.transforms.b!, [1, 0, 0], Z)).toBeCloseTo(-45, 3);
    const g = makeDriver(v, ms, { instance: "b" }).at(45);
    // (Which way round counts as + for a free turn is the solver's choice, so only the ratio is checked.)
    expect(turned(g.transforms.a!, [1, 0, 0], Z) / turned(g.transforms.b!, [1, 0, 0], Z)).toBeCloseTo(-2, 3);
  });

  it("gear: several turns round add up, with no jump", () => {
    const s = sweepDrive(two(), [...base, mate("gear", "gear", "a:bore", "b:bore", { ratio: [20, 60] })], { instance: "a" }, { from: 0, to: 1080, steps: 36 });
    expect(s.steps.every((x) => x.holds)).toBe(true);
    expect(s.steps.slice(1).every((x) => Math.abs(x.moved.find((m) => m.instance === "b")!.deg - 10) < 0.01)).toBe(true);
    expect(Math.abs(turned(s.frames[36]!.transforms.b!, [1, 0, 0], Z))).toBeLessThan(0.01); // 1080 / 3 = one whole turn
  }, 30_000); // three whole turns, solved a few degrees at a time

  it("a ring gear and a belt turn the same way, a crossed belt the other way; an axis named upside down changes nothing", () => {
    const go = (type: MateType, flip: boolean, b?: Transform) => turned(makeDriver(two(b), [...base.filter((m) => !b || m.id !== "b-f"), mate("k", type, "a:bore", "b:bore", { ratio: [20, 40], flip })], { instance: "a" }).at(60).transforms.b!, b ? applyDir(inverse(b), [1, 0, 0]) : [1, 0, 0], Z);
    expect(go("gear", true)).toBeCloseTo(30, 3);
    expect(go("belt", false)).toBeCloseTo(30, 3);
    expect(go("belt", true)).toBeCloseTo(-30, 3);
    const v = two(at([30, 0, 0], turn([1, 0, 0], 180)));
    const f = makeDriver(v, [ground, ...onPin("a", 0), { ...onPin("b", 1)[0]!, flip: true }, { ...onPin("b", 1)[1]!, flip: true }, mate("k", "gear", "a:bore", "b:bore", { ratio: [20, 40] })], { instance: "a" }).at(60);
    expect(f.holds).toBe(true);
    // The part's x stays x when it is turned over about x; it turns −30° about the world's z.
    const u = applyDir(f.transforms.b!, [1, 0, 0]);
    expect((Math.atan2(u[1], u[0]) * 180) / Math.PI).toBeCloseTo(-30, 3);
  });

  it("a 1 : 100 pair works both ways round", () => {
    const ms = [...base, mate("worm", "gear", "a:bore", "b:bore", { ratio: [1, 100] })];
    const f = makeDriver(two(), ms, { instance: "a" }).at(180);
    expect(turned(f.transforms.b!, [1, 0, 0], Z)).toBeCloseTo(-1.8, 3);
    const g = makeDriver(two(), ms, { instance: "b" }).at(9);
    expect(g.holds).toBe(true);
    expect(Math.abs(turned(g.transforms.a!, [1, 0, 0], Z))).toBeCloseTo(180, 1); // 900° back
  });

  it("bevel gears: crossing axes, outside faces turning against each other at the pitch line", () => {
    const fr = part("frame", { x: axis([10, 0, 0], [1, 0, 0]), z: axis([0, 0, 10], Z), px: plane([10, 0, 0], [1, 0, 0]), pz: plane([0, 0, 10], Z) });
    const w = (id: string, d: Vec3) => part(id, { bore: axis([0, 0, 0], d), bottom: plane([0, 0, 0], [-d[0], -d[1], -d[2]] as Vec3) });
    const v = view([["frame", fr, at()], ["a", w("a", [1, 0, 0]), at([10, 0, 0])], ["b", w("b", Z), at([0, 0, 10])]]);
    const ms = [mate("g", "ground", "frame:x"), mate("ac", "concentric", "a:bore", "frame:x"), mate("af", "coincident", "a:bottom", "frame:px"), mate("bc", "concentric", "b:bore", "frame:z"), mate("bf", "coincident", "b:bottom", "frame:pz"), mate("k", "gear", "a:bore", "b:bore", { ratio: [20, 20] })];
    const f = makeDriver(v, ms, { instance: "a" }).at(10);
    expect(f.holds).toBe(true);
    const wa = turned(f.transforms.a!, [0, 1, 0], [1, 0, 0]), wb = turned(f.transforms.b!, [1, 0, 0], Z);
    // They touch along the line through (1, 0, 1) from where the axes meet: both surfaces move alike there.
    // ωa x̂ × (1,0,1) = −ωa ŷ and ωb ẑ × (1,0,1) = ωb ŷ.
    expect(wb).toBeCloseTo(-wa, 3);
    expect(Math.abs(wa)).toBeCloseTo(10, 3);
  });

  it("a planet on an arm rolls round a fixed sun: (1 + sun / planet) turns per turn of the arm", () => {
    const fr = part("frame", { top: plane([0, 0, 0], Z), p0: axis([0, 0, 0], Z, 2), sun: axis([0, 0, 0], Z, 10) });
    const arm = part("arm", { bore: axis([0, 0, 0], Z, 2), bottom: plane([0, 0, 0], [0, 0, -1]), top: plane([0, 0, 0], Z), pin: axis([15, 0, 0], Z, 2) });
    const v = view([["frame", fr, at()], ["arm", arm, at()], ["planet", wheel("planet", 5), at([15, 0, 0])]]);
    const ms = [mate("g", "ground", "frame:top"), mate("ac", "concentric", "arm:bore", "frame:p0"), mate("af", "coincident", "arm:bottom", "frame:top"), mate("pc", "concentric", "planet:bore", "arm:pin"), mate("pf", "coincident", "planet:bottom", "arm:top"), mate("k", "gear", "planet:bore", "frame:sun", { ratio: [10, 20] })];
    const f = makeDriver(v, ms, { instance: "arm" }).at(30);
    expect(f.holds).toBe(true);
    expect(turned(f.transforms.planet!, [1, 0, 0], Z)).toBeCloseTo(30 * (1 + 20 / 10), 3);
  });

  it("rack: one turn of the pinion moves the rack its lead, rolling without slipping", () => {
    const fr = part("frame", { top: plane([0, 0, 0], Z), p0: axis([0, 0, 0], Z, 2), rail: plane([0, -10, 0], [0, 1, 0]) });
    const rack = part("rack", { teeth: plane([0, 0, 0], [0, 1, 0]), bottom: plane([0, 0, 0], [0, 0, -1]) });
    const v = view([["frame", fr, at()], ["a", wheel("a"), at()], ["rack", rack, at([0, -10, 0])]]);
    const lead = 2 * Math.PI * 10;
    const ms = [mate("g", "ground", "frame:top"), mate("ac", "concentric", "a:bore", "frame:p0"), mate("af", "coincident", "a:bottom", "frame:top"), mate("r1", "coincident", "rack:teeth", "frame:rail", { flip: true }), mate("r2", "coincident", "rack:bottom", "frame:top"), mate("k", "rack", "a:bore", "rack:teeth", { lead })];
    const f = makeDriver(v, ms, { instance: "a" }).at(90);
    expect(f.holds).toBe(true);
    // The rim at the bottom of a wheel turning +90° about z moves towards +x.
    expect(f.transforms.rack!.translate[0]).toBeCloseTo(lead / 4, 3);
    const g = makeDriver(v, ms, { instance: "rack" }).at(lead / 8);
    expect(Math.abs(turned(g.transforms.a!, [1, 0, 0], Z))).toBeCloseTo(45, 2);
  });

  it("screw: one free movement, turning moves it along by the lead; a left-hand thread the other way", () => {
    const nut = part("frame", { hole: axis([0, 0, 0], Z, 3), top: plane([0, 0, 0], Z) });
    const v = view([["frame", nut, at()], ["s", part("s", { shank: axis([0, 0, 0], Z, 3) }), at([0, 0, 5])]]);
    const ms = (flip: boolean) => [mate("g", "ground", "frame:top"), mate("k", "screw", "s:shank", "frame:hole", { lead: 2, flip })];
    const s = solveMates(v, ms(false));
    expect(s.free[0]!.count).toBe(1);
    expect(s.free[0]!.movements[0]).toMatch(/turn about .* moving along it/);
    const z = (flip: boolean, deg: number) => makeDriver(v, ms(flip), { instance: "s" }).at(deg).transforms.s!.translate[2] - 5;
    // A right-hand screw turned right-handed about +z moves along +z.
    expect(z(false, 720)).toBeCloseTo(4, 3);
    expect(z(true, 90)).toBeCloseTo(-0.5, 3);
  });

  it("phase: parts moved apart mesh again at the nearest tooth", () => {
    const m = mate("k", "gear", "a:bore", "b:bore", { ratio: [20, 40] });
    const phase = couplingNow(two(), m).phase!;
    const v = two(at([30, 0, 0], turn(Z, 4))); // 9° a tooth on b: 4° off the mesh
    const s = solveMates(v, [...base, { ...m, phase }]);
    expect(s.checks.every((c) => c.holds)).toBe(true);
    const off = couplingNow({ ...v, instances: v.instances.map((i) => ({ ...i, transform: s.transforms[i.id]! })) }, m).phase!;
    expect(Math.min(Math.abs(off - phase), 1 - Math.abs(off - phase))).toBeLessThan(1e-4);
    expect(Math.abs(turned(s.transforms.b!, [1, 0, 0], Z))).toBeLessThan(4.01);
    // Without a phase nothing moves: it only passes movement on.
    expect(solveMates(v, [...base, m]).moved).toEqual([]);
  });
});

describe("trains and loops (batch 43 rn1)", () => {
  /** Wheels in a row, each touching the next, of these radii; teeth as the radii. */
  const row = (rs: number[]) => {
    const xs = rs.map((_, i) => rs.slice(0, i + 1).reduce((s, r, k) => s + (k ? rs[k - 1]! + r : 0), 0));
    const fr = part("frame", { top: plane([0, 0, 0], Z), ...Object.fromEntries(xs.map((x, i) => [`p${i}`, axis([x, 0, 0], Z, 2)])) });
    const v = view([["frame", fr, at()], ...rs.map((r, i) => [`w${i}`, wheel(`w${i}`, r), at([xs[i]!, 0, 0])] as [string, ItemView, Transform])]);
    return { v, ms: [ground, ...rs.flatMap((_, i) => onPin(`w${i}`, i)), ...rs.slice(1).map((r, i) => mate(`k${i}`, "gear", `w${i}:bore`, `w${i + 1}:bore`, { ratio: [rs[i]!, r] }))] };
  };

  it("ten wheels of 20 and 40 teeth: the last turns the other way, half as far, every wheel with one free turn", () => {
    const { v, ms } = row([20, 40, 20, 40, 20, 40, 20, 40, 20, 40]);
    const s = solveMates(v, ms);
    expect(s.free.map((f) => f.count)).toEqual(new Array(10).fill(1));
    const f = makeDriver(v, ms, { instance: "w0" }).at(20);
    expect(f.holds).toBe(true);
    expect(turned(f.transforms.w9!, [1, 0, 0], Z) / turned(f.transforms.w0!, [1, 0, 0], Z)).toBeCloseTo(-0.5, 5);
    expect(turned(f.transforms.w8!, [1, 0, 0], Z) / turned(f.transforms.w0!, [1, 0, 0], Z)).toBeCloseTo(1, 5);
  });

  it("how much a train speeds up is its fastest wheel against its slowest, not every pair's ratio multiplied", () => {
    const up = (rs: number[], more: MateDraftWithId[] = []) => { const { v, ms } = row(rs); return speedUp(v, [...ms, ...more], new Set()); };
    expect(up([20, 20, 20])).toBeCloseTo(1, 9);
    expect(up([20, 40, 20, 40, 20, 40, 20, 40, 20, 40])).toBeCloseTo(2, 9);
    expect(up([10, 20, 40, 80])).toBeCloseTo(8, 9);
    // Two trains not geared to each other may share a shaft some other way: theirs multiply.
    const { v, ms } = row([10, 20, 30, 90]);
    expect(speedUp(v, ms.filter((m) => m.id !== "k1"), new Set())).toBeCloseTo(6, 9);
  });

  it("a ring of three gears is locked, a ring of four turns", () => {
    const h = 20 * Math.sqrt(3);
    const fr = part("frame", { top: plane([0, 0, 0], Z), p0: axis([0, 0, 0], Z, 2), p1: axis([40, 0, 0], Z, 2), p2: axis([60, h, 0], Z, 2), p3: axis([20, h, 0], Z, 2) });
    const spots: Vec3[] = [[0, 0, 0], [40, 0, 0], [60, h, 0], [20, h, 0]];
    const ring = (is: number[]) => {
      const v = view([["frame", fr, at()], ...is.map((i) => [`w${i}`, wheel(`w${i}`, 20), at(spots[i])] as [string, ItemView, Transform])]);
      return { v, ms: [ground, ...is.flatMap((i) => onPin(`w${i}`, i)), ...is.map((i, k) => mate(`k${i}`, "gear", `w${i}:bore`, `w${is[(k + 1) % is.length]}:bore`, { ratio: [20, 20] }))] };
    };
    const three = ring([0, 1, 3]);
    expect(solveMates(three.v, three.ms).status).toBe("placed");
    const four = ring([0, 1, 2, 3]);
    const f = makeDriver(four.v, four.ms, { instance: "w0" }).at(30);
    expect(f.holds).toBe(true);
    const w = (i: number) => turned(f.transforms[`w${i}`]!, [1, 0, 0], Z) / turned(f.transforms.w0!, [1, 0, 0], Z);
    expect([w(1), w(2), w(3)].map((x) => Math.round(x * 1e4) / 1e4)).toEqual([-1, 1, -1]);
  });

  it("sun, planet and ring on fixed shafts: the ring turns sun / ring as far, against the sun", () => {
    const v = view([["frame", frame(2, 20), at()], ["sun", wheel("sun"), at()], ["planet", wheel("planet"), at([20, 0, 0])], ["ring", wheel("ring", 30), at()]]);
    const ms = [ground, ...onPin("sun", 0), ...onPin("planet", 1), ...onPin("ring", 0), mate("k1", "gear", "sun:bore", "planet:bore", { ratio: [20, 20] }), mate("k2", "gear", "ring:bore", "planet:bore", { ratio: [60, 20], flip: true })];
    const f = makeDriver(v, ms, { instance: "sun" }).at(30);
    expect(f.holds).toBe(true);
    expect(turned(f.transforms.ring!, [1, 0, 0], Z) / turned(f.transforms.sun!, [1, 0, 0], Z)).toBeCloseTo(-1 / 3, 5);
  });

  it("gears coupled before they are on their shafts: one on its side, or on top of the other", () => {
    for (const b of [at([55, 7, 9], turn([0, 1, 0], 90)), at([10, 3, 0], turn([1, 0, 0], 90)), at()]) {
      const v = view([["frame", frame(2), at()], ["a", wheel("a"), at()], ["b", wheel("b", 20), b]]);
      const ms = [ground, ...onPin("a", 0), ...onPin("b", 1), mate("k", "gear", "a:bore", "b:bore", { ratio: [20, 40] })];
      const s = solveMates(v, ms);
      expect(s.checks.filter((c) => !c.holds)).toEqual([]);
      expect(s.free.map((f) => f.movements)).toEqual([["turn about bore's axis"], ["turn about bore's axis"]]);
      const f = makeDriver(v, ms, { instance: "a" }).at(40), start = s.transforms.b!;
      const x = applyDir(inverse(start), [1, 0, 0]);
      expect(turned(f.transforms.a!, [1, 0, 0], Z) / turned(f.transforms.b!, x, Z)).toBeCloseTo(-2, 3);
    }
  });

  it("generated gears mated while one lies on its side still get the position at which their teeth meet", () => {
    const g = (id: string, teeth: number): ItemView => ({ ...part(id, { axis: axis([0, 0, 0], Z) }), wheel: { kind: "gear", module: 1, teeth, pitchDiameter: teeth, backlash: 0 } });
    for (const [teeth, phase] of [[40, 0.5], [41, 0]] as const) for (const q of [turn(Z, 0), turn([1, 0, 0], 90)]) {
      const v = view([["a", g("a", 20), at()], ["b", g("b", teeth), at([60, 0, 0], q)]]);
      expect(withTeeth(v, mate("k", "gear", "a:axis", "b:axis"))).toMatchObject({ ratio: [20, teeth], phase });
    }
  });
});

describe("tangent, width, slot", () => {
  it("a part lying exactly square to where it should be is turned upright, not left lying", () => {
    const fr = part("frame", { top: plane([0, 0, 0], Z), e1: axis([0, 0, 0], Z, 3), e2: axis([20, 0, 0], Z, 3), l: plane([-10, 0, 0], [1, 0, 0]), r: plane([30, 0, 0], [-1, 0, 0]) });
    const pin = part("p", { side: axis([0, 0, 0], Z, 3), lying: axis([0, 0, 0], [1, 0, 0], 3) });
    for (const q of [turn([1, 0, 0], 90), turn([0, 1, 0], 90)]) for (const m of [
      mate("s", "slot", "p:side", "frame:e1", { b2: end("frame:e2") }),
      mate("s", "screw", "p:side", "frame:e1", { lead: 2 }),
      mate("s", "width", "p:side", "frame:l", { b2: end("frame:r") }),
      mate("s", "tangent", "p:lying", "frame:top"),
      mate("s", "tangent", "p:side", "frame:e1"),
    ]) expect([m.mate, solveMates(view([["frame", fr, at()], ["p", pin, at([25, 3, 4], q)]]), [ground, m]).checks[0]!.holds]).toEqual([m.mate, true]);
  });

  const table = part("frame", { top: plane([0, 0, 0], Z), shaft: axis([0, 0, 0], Z, 10) });
  it("tangent: a cylinder lies on a face, touches a cylinder outside or inside", () => {
    const roller = part("r", { side: axis([0, 0, 0], [0, 1, 0], 4) });
    const v = view([["frame", table, at()], ["r", roller, at([3, 0, 9], turn([1, 0, 0], 5))]]);
    const s = solveMates(v, [mate("g", "ground", "frame:top"), mate("t", "tangent", "r:side", "frame:top")]);
    expect(s.checks[0]!.holds).toBe(true);
    expect(s.transforms.r!.translate[2]).toBeCloseTo(4, 5);
    expect(s.free[0]!.count).toBe(4); // two slides, rolling, turning about the face's normal
    const pin = part("p", { side: axis([0, 0, 0], Z, 3) });
    const w = view([["frame", table, at()], ["p", pin, at([5, 1, 0])]]);
    const d = (flip: boolean) => { const t = solveMates(w, [mate("g", "ground", "frame:top"), mate("t", "tangent", "p:side", "frame:shaft", { flip })]).transforms.p!.translate; return Math.hypot(t[0], t[1]); };
    expect(d(false)).toBeCloseTo(13, 5);
    expect(d(true)).toBeCloseTo(7, 5);
    // Also from the same axis, where the way out has to be chosen.
    const c = view([["frame", table, at()], ["p", pin, at()]]);
    const t = solveMates(c, [mate("g", "ground", "frame:top"), mate("t", "tangent", "p:side", "frame:shaft")]);
    expect(t.checks[0]!.holds).toBe(true);
  });

  it("width: a tab is centred between two walls, by its two faces or its axis", () => {
    const groove = part("frame", { left: plane([0, 0, 0], [1, 0, 0]), right: plane([20, 0, 0], [-1, 0, 0]) });
    const tab = part("tab", { l: plane([0, 0, 0], [-1, 0, 0]), r: plane([6, 0, 0], [1, 0, 0]), pin: axis([3, 0, 0], Z, 1) });
    const v = view([["frame", groove, at()], ["tab", tab, at([1, 2, 3], turn(Z, 8))]]);
    const s = solveMates(v, [mate("g", "ground", "frame:left"), mate("w", "width", "tab:l", "frame:left", { a2: end("tab:r"), b2: end("frame:right") })]);
    expect(s.checks[0]!.holds).toBe(true);
    expect(applyPoint(s.transforms.tab!, [3, 0, 0])[0]).toBeCloseTo(10, 5);
    const p = solveMates(v, [mate("g", "ground", "frame:left"), mate("w", "width", "tab:pin", "frame:left", { b2: end("frame:right") })]);
    expect(applyPoint(p.transforms.tab!, [3, 0, 0])[0]).toBeCloseTo(10, 5);
  });

  it("slot: a pin slides between the two rounded ends and stops there", () => {
    const plate = part("frame", { e1: axis([0, 0, 0], Z, 3), e2: axis([20, 0, 0], Z, 3), top: plane([0, 0, 0], Z) });
    const pin = part("pin", { side: axis([0, 0, 0], Z, 3), bottom: plane([0, 0, 0], [0, 0, -1]) });
    const ms = [mate("g", "ground", "frame:top"), mate("s", "slot", "pin:side", "frame:e1", { b2: end("frame:e2") }), mate("f", "coincident", "pin:bottom", "frame:top")];
    const go = (x: number) => solveMates(view([["frame", plate, at()], ["pin", pin, at([x, 4, 0])]]), ms);
    expect(go(7).transforms.pin!.translate[0]).toBeCloseTo(7, 4);
    expect(go(7).transforms.pin!.translate[1]).toBeCloseTo(0, 5);
    expect(go(26).transforms.pin!.translate[0]).toBeCloseTo(20, 4);
    expect(go(-3).transforms.pin!.translate[0]).toBeCloseTo(0, 4);
    expect(go(26).free[0]!.count).toBe(2); // it can still slide back, and turn
    const s = sweepDrive(view([["frame", plate, at()], ["pin", pin, at([10, 0, 0])]]), ms, { instance: "pin", motion: 0 }, { from: 0, to: 15, steps: 15 });
    expect(s.steps[9]!.holds).toBe(true);
    expect(s.steps[14]!.holds).toBe(false); // past the slot's end
  });
});

describe("readings: what an arrow between two ends offers", () => {
  it("wheels apart offer gear and belt, asking for the teeth; rollers that touch say their ratio", () => {
    const v = view([["frame", frame(2), at()], ["a", wheel("a"), at()], ["b", wheel("b", 20), at([31, 0, 0])]]);
    const r = mateReadings(v, end("a:bore"), end("b:bore"));
    expect(r.readings.map((x) => x.mate.mate)).toEqual(["concentric", "insert", "tangent", "gear", "belt"]);
    expect(r.readings.find((x) => x.mate.mate === "gear")!.mate.ratio).toBeUndefined();
    const p = proposeMate(v, [], end("a:bore"), end("b:bore"), { mate: "gear" });
    expect(p.question).toBe("How many teeth has each gear (ratio, e.g. 20 : 40)?");
    const t = view([["frame", frame(2), at()], ["a", wheel("a"), at()], ["b", wheel("b", 20), at([30, 0, 0])]]);
    expect(mateReadings(t, end("a:bore"), end("b:bore")).readings.find((x) => x.mate.mate === "gear")!.mate.ratio).toEqual([20, 40]);
  });
  it("a tab's face onto a groove's wall offers width with both second faces; a plate laid on a block doesn't", () => {
    const groove = part("frame", { left: plane([0, 0, 0], [1, 0, 0]), right: plane([20, 0, 0], [-1, 0, 0]), back: plane([-2, 0, 0], [-1, 0, 0]) });
    const tab = part("tab", { l: plane([0, 0, 0], [-1, 0, 0]), r: plane([6, 0, 0], [1, 0, 0]) });
    const v = view([["frame", groove, at()], ["tab", tab, at([1, 0, 0])]]);
    const w = mateReadings(v, end("tab:l"), end("frame:left")).readings.find((x) => x.mate.mate === "width")!;
    expect([w.mate.a2, w.mate.b2]).toEqual([end("tab:r"), end("frame:right")]);
    expect(mateReadings(v, end("tab:r"), end("frame:back")).readings.map((x) => x.mate.mate)).not.toContain("width");
  });
  it("axes on one line offer a screw, never a guessed lead", () => {
    const v = view([["frame", frame(1), at()], ["a", wheel("a", 2), at()]]);
    const s = mateReadings(v, end("a:bore"), end("frame:p0")).readings.find((x) => x.mate.mate === "screw")!;
    expect(s.mate.lead).toBeUndefined();
    expect(() => proposeMate(v, [], end("a:bore"), end("frame:p0"), { mate: "gear", ratio: [1, 2] })).toThrow(/same line/);
  });
  it("a slot's rounded ends are told from two holes by their faces", () => {
    const half = (x: number, side: number) => [{ surface: "cylinder", area: 30, centroid: [x + side * 1.9, 0, 0] }] as unknown as NamedRef["faces"];
    const full = (x: number) => [{ surface: "cylinder", area: 60, centroid: [x, 0, 0] }] as unknown as NamedRef["faces"];
    const refs = { e1: axis([0, 0, 0], Z, 3), e2: axis([20, 0, 0], Z, 3) };
    const at1 = (f: Record<string, NamedRef["faces"]>) => mateReadings(view([["frame", part("frame", refs, f), at()], ["pin", part("pin", { side: axis([0, 0, 0], Z, 3) }), at([5, 5, 0])]]), end("pin:side"), end("frame:e1")).readings.map((x) => x.mate.mate);
    expect(at1({ e1: half(0, -1), e2: half(20, 1) })).toContain("slot");
    expect(at1({ e1: full(0), e2: full(20) })).not.toContain("slot");
  });
});

describe("inside sub-assemblies", () => {
  const box = part("gearbox", {}, {}, "assembly");
  const place = at([100, 50, 0], turn(Z, 90));
  const nest = (g: Transform = place) => {
    const sub = view([["frame", frame(2), at()], ["a", wheel("a"), at()], ["b", wheel("b", 20), at([30, 0, 0])]]);
    return view([["base", part("base", { top: plane([0, 0, 0], Z), wall: plane([100, 0, 0], [1, 0, 0]) }), at()], ["gb", box, g], ...sub.instances.map((i) => [`gb/${i.id}`, i.view, compose(g, i.transform), "gb"] as [string, ItemView, Transform, string])]);
  };
  const inner = [mate("g", "ground", "frame:top"), ...onPin("a", 0), ...onPin("b", 1), mate("gear", "gear", "a:bore", "b:bore", { ratio: [20, 40] })]
    .map((m): NestedMate => ({ ...m, id: `gb/${m.id}`, in: "gb", a: { ...m.a, instance: `gb/${m.a.instance}` }, ...(m.b ? { b: { ...m.b, instance: `gb/${m.b.instance}` } } : {}) }));
  const top = [mate("tg", "ground", "base:top"), mate("t1", "coincident", "gb/frame:top", "base:top", { flip: true })];

  it("only what its own mates leave free moves on its own", () => {
    expect([...flexibleParts(nest(), [...top, ...inner])].sort()).toEqual(["gb/a", "gb/b"]);
    expect([...flexibleParts(nest(), top)]).toEqual([]);
  });
  it("a mate at the top onto a part inside moves the whole sub-assembly", () => {
    const g = at([100, 50, 7], turn(Z, 90));
    const s = solveMates(nest(g), [...top, ...inner]);
    expect(s.status).toBe("under");
    expect(s.transforms.gb!.translate[2]).toBeCloseTo(0, 5);
    expect(s.moved.map((m) => m.instance)).toEqual(["gb"]);
    expect(applyPoint(s.transforms["gb/b"]!, [0, 0, 0])[2]).toBeCloseTo(0, 5);
    expect(s.inside!.map((f) => f.instance)).toEqual(["gb/a", "gb/b"]);
  });
  it("put in its place, it goes there whole: its wheels stay turned as they were (batch 47)", () => {
    // Tipped and off its place; the wheels free to turn, without the gears that would hold one to the other.
    const g = at([100, 50, 7], turn(norm([1, 2, 1]), 50)), v = nest(g), ms = [...top, ...inner.filter((m) => m.mate !== "gear")];
    const s = solveMates(v, ms), was = Object.fromEntries(v.instances.map((i) => [i.id, i.transform]));
    expect(s.checks.every((c) => c.holds)).toBe(true);
    for (const w of ["gb/a", "gb/b"]) {
      const before = compose(inverse(was.gb!), was[w]!), after = compose(inverse(s.transforms.gb!), s.transforms[w]!);
      expect(turned(compose(inverse(before), after), [1, 0, 0], Z)).toBeCloseTo(0, 6);
    }
    expect(s.inside!.map((f) => f.instance)).toEqual(["gb/a", "gb/b"]);
  });
  it("a gear inside drives the other gear there, and the gearbox stays where it is", () => {
    for (const ms of [[...top, ...inner], inner]) {
      const v = nest(), f = makeDriver(v, ms, { instance: "gb/a" }).at(60);
      expect(f.holds).toBe(true);
      expect(len(sub(f.transforms.gb!.translate, place.translate))).toBeLessThan(1e-6);
      const rel = compose(inverse(f.transforms.gb!), f.transforms["gb/b"]!);
      expect(turned(rel, [1, 0, 0], Z)).toBeCloseTo(-30, 3);
    }
  });
  it("the same however the gearbox is placed: upside down (a mirrored one), or at any angle", () => {
    for (const g of [at([100, 50, 0], turn([1, 0, 0], 180)), at([5, -7, 3], turn(norm([1, 2, 3]), 130))]) {
      const f = makeDriver(nest(g), inner, { instance: "gb/a" }).at(60);
      expect(f.holds).toBe(true);
      const by = (id: string) => turned(compose(inverse(f.transforms.gb!), f.transforms[id]!), [1, 0, 0], Z);
      expect(by("gb/b") / by("gb/a")).toBeCloseTo(-0.5, 4);
      expect(len(sub(f.transforms.gb!.translate, g.translate))).toBeLessThan(1e-6);
    }
  });
  it("a shaft at the top geared to a wheel inside turns it, and the wheel meshed with that one", () => {
    const v = nest();
    v.instances[0]!.view = part("base", { top: plane([0, 0, 0], Z), pin: axis([100, 20, 0], Z, 2) });
    v.instances.push({ id: "shaft", alias: "shaft", transform: at([100, 20, 0]), view: wheel("shaft") });
    // The gearbox is held on the base by its two pins' axes; the shaft on its own.
    v.instances[0]!.view.bodies[0]!.refs.push(...part("base", { q0: axis([100, 50, 0], Z, 2), q1: axis([100, 80, 0], Z, 2) }).bodies[0]!.refs);
    const ms = [mate("tg", "ground", "base:top"), mate("t1", "coincident", "gb/frame:top", "base:top", { flip: true }), mate("t2", "concentric", "gb/frame:p0", "base:q0"), mate("t3", "concentric", "gb/frame:p1", "base:q1"), mate("s1", "concentric", "shaft:bore", "base:pin"), mate("s2", "coincident", "shaft:bottom", "base:top"), mate("k", "gear", "shaft:bore", "gb/a:bore", { ratio: [30, 15] }), ...inner];
    const s = solveMates(v, ms);
    expect(s.checks.filter((c) => !c.holds)).toEqual([]);
    expect(s.coupled).toHaveLength(2);
    const f = makeDriver(v, ms, { instance: "shaft" }).at(30);
    expect(f.holds).toBe(true);
    const by = (id: string) => turned(compose(inverse(f.transforms.gb!), f.transforms[id]!), [1, 0, 0], Z);
    expect(by("gb/a") / turned(f.transforms.shaft!, [1, 0, 0], Z)).toBeCloseTo(-2, 3);
    expect(by("gb/b") / turned(f.transforms.shaft!, [1, 0, 0], Z)).toBeCloseTo(1, 3);
  });
});

describe("format v2 and bounds", () => {
  it("a v1 mate reads as v2, its fields unchanged", () => {
    const v1 = { id: "m", kind: "mate", schemaVersion: 1, mate: "concentric", title: "Pin", a: { instance: "b", ref: "ref:x" }, b: { instance: "a", ref: "ref:y" }, provenance: prov };
    const m = Mate.parse(v1);
    expect(m.schemaVersion).toBe(2);
    expect({ ...m, schemaVersion: 1 }).toMatchObject(v1);
    expect(() => Mate.parse({ ...v1, schemaVersion: 3 })).toThrow();
  });
  it("the fast check remembers no more than its bound", () => {
    const p = [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1], idx = [0, 2, 1, 0, 1, 3, 1, 2, 3, 0, 3, 2];
    const b = new MeshBvh({ position: new Float32Array(p), index: new Uint32Array(idx) } as never), c = new FastChecker();
    for (let i = 0; i < FastChecker.MAX_PAIRS + 500; i++) c.check(`p${i}`, b, at(), b, at([50, 0, 0]));
    expect(c.size).toBe(FastChecker.MAX_PAIRS);
    expect(norm([0, 0, 2])).toEqual([0, 0, 1]);
  });
});
