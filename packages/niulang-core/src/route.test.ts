/** Cable routes (Qixi Q0025, batch 33 n1): the tree, round corners, bundles and lengths, in plain code. */
import { describe, expect, it } from "vitest";
import type { Vec3 } from "./format.ts";
import { bundleDiameter, checkTree, filletPolyline, gaugeDiameter, Route, routeGeometry, type CableSpec, type ResolveOn } from "./route.ts";

/** Every face a plane facing +z at the point the ref names ("x,y,z"). */
const planes: ResolveOn = (on) => {
  const p = on.ref.split(",").map(Number) as Vec3;
  if (p.some((x) => Number.isNaN(x))) throw new Error(`${on.instance} has no ref "${on.ref}"`);
  return { kind: "plane", p, n: [0, 0, 1] };
};
const route = (r: Partial<Route> & Pick<Route, "ends" | "branches">) => Route.parse({ id: "asm.route-w1", kind: "route", title: "W1", cable: "w1-cable", ...r });

describe("round corners (DraftGeomUtils.fillet's lines case)", () => {
  it("a right angle: the arc starts r from the corner on each side, and the length is two runs plus a quarter circle", () => {
    const f = filletPolyline([[0, 0, 0], [100, 0, 0], [100, 100, 0]], 10);
    expect(f.tight).toEqual([]);
    expect(f.segments.map((s) => s.kind)).toEqual(["line", "arc", "line"]);
    const arc = f.segments[1] as Extract<(typeof f.segments)[number], { kind: "arc" }>;
    expect(arc.from[0]).toBeCloseTo(90);
    expect(arc.to[1]).toBeCloseTo(10);
    expect(arc.center[0]).toBeCloseTo(90);
    expect(arc.center[1]).toBeCloseTo(10);
    expect(arc.angle).toBeCloseTo(Math.PI / 2);
    const total = f.segments.reduce((s, x) => s + x.length, 0);
    expect(total).toBeCloseTo(90 + 90 + (Math.PI / 2) * 10, 6);
  });

  it("a run too short for the radius: the largest radius that fits, and says so", () => {
    const f = filletPolyline([[0, 0, 0], [10, 0, 0], [10, 10, 0], [20, 10, 0]], 8);
    // Each inner run (10 mm) is shared by two corners: 5 mm each, so r = 5 for a right angle.
    expect(f.tight.map((t) => t.index)).toEqual([1, 2]);
    expect(f.tight[0]!.radius).toBeCloseTo(5);
  });

  it("straight on needs nothing; folding straight back is flagged", () => {
    expect(filletPolyline([[0, 0, 0], [5, 0, 0], [10, 0, 0]], 3).segments).toHaveLength(2);
    expect(filletPolyline([[0, 0, 0], [5, 0, 0], [0, 0, 0]], 3).reversals).toEqual([1]);
  });
});

describe("the tree", () => {
  const ends = [{ id: "J1" }, { id: "J2" }, { id: "J3" }];
  it("a Y is just three branches meeting at a point: no kind for it", () => {
    const r = route({ ends, points: [{ id: "bk", at: [0, 0, 0] }], branches: [{ id: "a", path: ["J1", "bk"] }, { id: "b", path: ["bk", "J2"] }, { id: "c", path: ["bk", "J3"] }] });
    expect(checkTree(r).findings).toEqual([]);
  });
  it("loops, an end in the middle, a waypoint shared by two branches: refused in words", () => {
    expect(() => checkTree(route({ ends: ends.slice(0, 2), points: [{ id: "p", at: [0, 0, 0] }, { id: "q", at: [1, 0, 0] }], branches: [{ id: "a", path: ["J1", "p"] }, { id: "b", path: ["p", "q"] }, { id: "c", path: ["q", "p"] }] }))).toThrow(/loop/);
    expect(() => checkTree(route({ ends, branches: [{ id: "a", path: ["J1", "J2", "J3"] }] }))).toThrow(/passes through the end J2/);
    expect(() => checkTree(route({ ends, points: [{ id: "p", at: [0, 0, 0] }], branches: [{ id: "a", path: ["J1", "p", "J2"] }, { id: "b", path: ["J3", "p", "J1"] }] }))).toThrow(/waypoint p is on branches a and b|passes through|takes one/);
    expect(() => checkTree(route({ ends: [{ id: "J1" }, { id: "J1" }], branches: [{ id: "a", path: ["J1", "J1"] }] }))).toThrow(/twice/);
  });
  it("two pieces that don't join: a warning, not a refusal", () => {
    const f = checkTree(route({ ends: [{ id: "J1" }, { id: "J2" }, { id: "J3" }, { id: "J4" }], branches: [{ id: "a", path: ["J1", "J2"] }, { id: "b", path: ["J3", "J4"] }] })).findings;
    expect(f.map((x) => x.text).join(" ")).toMatch(/2 pieces/);
  });
});

describe("bundles from the cable's conductors", () => {
  it("AWG and mm² sizes", () => {
    expect(gaugeDiameter("26 AWG")).toBeCloseTo(0.4049, 3);
    expect(gaugeDiameter("AWG 22")).toBeCloseTo(0.6438, 3);
    expect(gaugeDiameter("0000 AWG")).toBeCloseTo(11.684, 2);
    expect(gaugeDiameter("0.5 mm²")).toBeCloseTo(0.798, 3);
    expect(gaugeDiameter("thick")).toBeUndefined();
  });
  it("two conductors side by side are twice one; a sleeve adds its wall twice", () => {
    expect(bundleDiameter(1, 1.2)).toBeCloseTo(1.2);
    expect(bundleDiameter(2, 1.2)).toBeCloseTo(2.4);
    expect(bundleDiameter(7, 1, 0.5)).toBeCloseTo(4);
    expect(bundleDiameter(40, 1)).toBeGreaterThan(bundleDiameter(20, 1));
  });

  it("a Y harness: the trunk carries every conductor, each leg only its own; lengths along the tree", () => {
    // J1 at the origin, the breakout 100 mm up the x axis, J2 and J3 100 mm on from there, all leaving along +z.
    const cable: CableSpec = {
      source: "test",
      conductors: [
        { name: "v12", connectors: ["J1", "J2"] },
        { name: "gnd", connectors: ["J1", "J2"] },
        { name: "sda", connectors: ["J1", "J3"] },
        { name: "scl", connectors: ["J1", "J3"] },
        { name: "rst", connectors: ["J1", "J2", "J3"] },
      ],
    };
    const r = route({
      ends: [
        { id: "J1", at: { instance: "a", ref: "0,0,0" }, lead: 0 },
        { id: "J2", at: { instance: "b", ref: "200,50,0" }, lead: 0 },
        { id: "J3", at: { instance: "c", ref: "200,-50,0" }, lead: 0 },
      ],
      points: [{ id: "bk", at: [100, 0, 0] }],
      branches: [{ id: "trunk", path: ["J1", "bk"] }, { id: "leg2", path: ["bk", "J2"] }, { id: "leg3", path: ["bk", "J3"] }],
      profile: { gauge: "26 AWG", insulation: 0.4 },
      slack: { mm: 20, percent: 5 },
    });
    const g = routeGeometry(r, planes, cable);
    const by = Object.fromEntries(g.branches.map((b) => [b.id, b]));
    expect(by.trunk!.conductors.sort()).toEqual(["gnd", "rst", "scl", "sda", "v12"]);
    expect(by.leg2!.conductors.sort()).toEqual(["gnd", "rst", "v12"]);
    expect(by.leg3!.conductors.sort()).toEqual(["rst", "scl", "sda"]);
    const od = 0.127 * 92 ** (10 / 39) + 0.8;
    expect(by.trunk!.diameter).toBeCloseTo(2.7013 * od, 3);
    expect(by.leg2!.diameter).toBeCloseTo(2.1547 * od, 3);
    expect(g.joints).toEqual([{ id: "bk", at: [100, 0, 0], diameter: by.trunk!.diameter }]);
    const leg = Math.hypot(100, 50);
    expect(g.length.route).toBeCloseTo(100 + 2 * leg, 6);
    // The longest run between two ends is leg to leg (J2–J3), not trunk to a leg.
    expect(g.length.longest).toBeCloseTo(2 * leg, 6);
    expect(g.length.slack).toBeCloseTo(20 + 0.05 * 2 * leg, 6);
    expect(g.length.length).toBeCloseTo(g.length.longest + g.length.slack, 6);
    expect(g.length.ends.find((p) => p.a === "J2" && p.b === "J3")!.length).toBeCloseTo(2 * leg, 6);
    expect(g.length.conductors.find((c) => c.name === "rst")!.length).toBeCloseTo(100 + 2 * leg, 6);
    expect(g.length.conductors.find((c) => c.name === "v12")!.length).toBeCloseTo(100 + leg, 6);
    expect(g.text).toMatch(/^W1: \d+\.\d mm long \(.* route \+ .* slack\), 3 ends, 3 branches, breakout at bk\./);
  });
});

describe("a two-end lead with waypoints and leads out of its connectors", () => {
  it("runs straight out of each connector, rounds every corner, and the length is the centreline's", () => {
    const r = route({
      ends: [{ id: "J1", at: { instance: "a", ref: "0,0,0" } }, { id: "J2", at: { instance: "b", ref: "100,0,0" } }],
      points: [{ id: "p1", at: [0, 0, 40] }, { id: "p2", at: [100, 0, 40] }],
      branches: [{ id: "w", path: ["J1", "p1", "p2", "J2"] }],
      bendRadius: 5,
    });
    const g = routeGeometry(r, planes);
    // Leads (7.5 mm, 1.5 × the bend radius) land on the waypoints' line, so it's a ⊓: up 40, across 100, down 40.
    expect(g.places.J1!.dir).toEqual([0, 0, 1]);
    const w = g.branches[0]!;
    expect(w.segments.filter((s) => s.kind === "arc")).toHaveLength(2);
    expect(w.length).toBeCloseTo(40 + 100 + 40 - 4 * 5 + 2 * (Math.PI / 2) * 5, 6);
    expect(g.findings.filter((f) => f.level === "warn")).toEqual([]);
    expect(g.findings.find((f) => f.check === "conductors")!.text).toMatch(/weren't read/);
  });

  it("loose leads with no cable cell (a bought part's own wires): the profile's count and gauge size them", () => {
    const r = Route.parse({ id: "asm.route-leads", kind: "route", title: "leads", ends: [{ id: "coil", point: [0, 0, 0] }, { id: "P1", point: [0, 0, 100] }], branches: [{ id: "w", path: ["coil", "P1"] }], profile: { conductors: 2, gauge: "26 AWG", insulation: 0.4 } });
    const g = routeGeometry(r, planes);
    expect(g.branches[0]!.diameter).toBeCloseTo(2 * (0.127 * 92 ** (10 / 39) + 0.8), 6);
    expect(g.length.length).toBeCloseTo(100, 6);
    expect(g.findings.find((f) => f.check === "conductors")!.text).toMatch(/^No cable cell, so each branch is 2 conductors thick/);
  });

  it("an end whose ref isn't there, and a bend too tight, are findings; the rest still builds", () => {
    const r = route({
      ends: [{ id: "J1", at: { instance: "a", ref: "0,0,0" }, lead: 0 }, { id: "J2", at: { instance: "b", ref: "nope" }, point: [10, 0, 0] }],
      points: [{ id: "p", at: [5, 0, 3] }],
      branches: [{ id: "w", path: ["J1", "p", "J2"] }],
      bendRadius: 50,
    });
    const g = routeGeometry(r, planes);
    const text = g.findings.map((f) => f.text).join(" ");
    expect(text).toMatch(/End J2: b has no ref "nope"/);
    expect(text).toMatch(/tighter than the 50\.0 mm minimum/);
    expect(g.branches[0]!.length).toBeGreaterThan(10);
    expect(g.bendRadius.used).toBeLessThan(50);
  });
});
