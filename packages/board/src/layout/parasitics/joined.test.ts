/** The check on joined outlines (D0535): the shapes are those of KiCad's StickHub, net /U1D+ on B.Cu, whose union lost copper. */
import { describe, expect, it } from "vitest";
import { collectDrcItems, type DrcItem } from "../drc.ts";
import type { Feature, Polys, Pt } from "../poly.ts";
import { clockAmpBoard } from "../route-fixtures.ts";
import { JLC_4LAYER } from "../tech.ts";
import { boardStack, capacitanceSetup, netResistance, PARASITICS_CALCULATION } from "./index.ts";
import { covers, joined, outline, UNJOINED } from "./joined.ts";

const at = (x: number, y: number): Pt => ({ x, y });
const rect = (x0: number, y0: number, x1: number, y1: number): Pt[] => [at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1)];
const seg = (x0: number, y0: number, x1: number, y1: number): Feature => ({ segs: [[at(x0, y0), at(x1, y1)]], r: 75_000 });
const padShape: Feature = { rings: [[at(154038047, 102285534), at(153931981, 102391600), at(152995064, 101454683), at(153101130, 101348617)]], r: 75_000 };
const tracks = [seg(152392213, 101050000, 152345136, 101002923), seg(152572182, 101050000, 152392213, 101050000), seg(153516555, 101870109, 152784314, 101137868)];

/** What FasterCap is given for a net, in short: panels and their first edges' length. */
const given = (net: string): string => {
  const db = clockAmpBoard(), r = capacitanceSetup(collectDrcItems(db), boardStack(db.technology), net);
  if ("why" in r) return r.why;
  return r.map((p) => {
    const all = p.mesh.problem.conductors.flatMap((c) => c.surfaces.flatMap((s) => s.panels.map((q) => q.points)));
    const area = all.reduce((sum, q) => sum + Math.hypot(q[1]![0] - q[0]![0], q[1]![1] - q[0]![1], q[1]![2] - q[0]![2]), 0);
    return `${p.nets.join()}: ${all.length} panels, ${area.toPrecision(4)}`;
  }).join("; ");
};
describe("the number of the calculation (D0535)", () => {
  // If this fails, results change: raise PARASITICS_CALCULATION and write the new values here, so that what was kept before shows as out of date.
  it("goes up with every change to what comes out", () => {
    const item = (o: string, feature: Feature, kind: "pad" | "track"): DrcItem => ({ id: o, label: "", kind, layer: "B.Cu", net: "A", node: o, feature, ...(kind === "pad" ? { owner: o, pad: { number: "1" } } : { width: 150_000 }) } as DrcItem);
    const r = netResistance([item("U1", padShape, "pad"), item("R1", { rings: [rect(152200000, 100900000, 152400000, 101100000)], r: 0 }, "pad"), ...tracks.map((f, i) => item(`t${i}`, f, "track")), item("t9", seg(152572182, 101050000, 152784314, 101137868), "track")], boardStack(JLC_4LAYER), "A");
    expect([PARASITICS_CALCULATION, given("CLK"), "why" in r ? r.why : r.ohms.flat().map((v) => v?.toPrecision(4) ?? "apart").join()]).toEqual([7, "CLK,OUT,GND,+12V: 634 panels, 0.09334", "0.000,0.002278,0.002278,0.000"]);
  });
});

describe("shapes joined into one outline, checked (D0535)", () => {
  const a: Polys = [rect(0, 0, 1_000_000, 400_000)], b: Polys = [rect(800_000, 0, 2_000_000, 400_000)];
  it("takes the right union, and none that lost copper, gained some or lies elsewhere", () => {
    expect(covers([rect(0, 0, 2_000_000, 400_000)], [a, b])).toBe(true);
    expect(covers([[at(0, 0), at(2_000_000, 0), at(2_000_000, 400_000)]], [a, b])).toBe(false);
    expect(covers(a, [a, b])).toBe(false);
    expect(covers([rect(0, 0, 2_000_000, 500_000)], [a, b])).toBe(false);
    expect(covers([], [a])).toBe(false);
    const hole = [...rect(300_000, 100_000, 600_000, 300_000)].reverse();
    expect(covers([rect(0, 0, 1_000_000, 400_000), hole], [[a[0]!, hole]])).toBe(true);
    expect(covers(a, [[a[0]!, hole]])).toBe(false);
  });
  it("a track that meets a pad's round corner within a nanometre: the whole copper, or none", () => {
    for (const tol of [375, 500, 2_000, 3_000]) {
      const list = [...tracks, padShape].map((f) => outline(f, tol));
      let all: Polys | undefined;
      try { all = joined(list); } catch (e) { expect(e).toBe(UNJOINED); }
      if (all) expect(covers(all, list)).toBe(true);
    }
  });
  it("the capacitance of that copper: worked out from the whole, or not at all and why", () => {
    const item = (i: number, feature: Feature, kind: "pad" | "track"): DrcItem => ({ id: `${kind}${i}`, label: "", kind, layer: "B.Cu", net: "A", node: `${kind}${i}`, feature, ...(kind === "track" ? { width: 150_000 } : {}) } as DrcItem);
    const r = capacitanceSetup([...tracks.map((f, i) => item(i, f, "track")), item(9, padShape, "pad")], boardStack(JLC_4LAYER), "A");
    if ("why" in r) expect(r.why).toBe(UNJOINED.message);
    else expect(r.length).toBeGreaterThan(0);
  });
});
