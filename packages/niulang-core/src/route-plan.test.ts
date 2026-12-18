/** The length proposal and the drive sweep's arithmetic (Qixi Q0025, batch 33 n2): plain code, no engine. */
import { describe, expect, it } from "vitest";
import { Route, routeGeometry, upgradeRouteLine } from "./route.ts";
import { centrelinePoints, driveStep, type LengthNeed, parseLength, parseStockLengths, proposeCableLength, routeDriveReport, runsOf, tubeMesh } from "./route-plan.ts";

const need = (assembly: string, length: number): LengthNeed => ({ assembly, assemblyTitle: assembly.toUpperCase(), route: `${assembly}.route-w1`, routeTitle: "W1", length });

describe("lengths as people write them", () => {
  it("reads mm, cm, m, inches, feet and bare numbers (mm)", () => {
    expect(parseLength("300 mm")).toBe(300);
    expect(parseLength("30cm")).toBe(300);
    expect(parseLength("0,3 m")).toBe(300);
    expect(parseLength("12 in")).toBeCloseTo(304.8, 6);
    expect(parseLength('12"')).toBeCloseTo(304.8, 6);
    expect(parseLength("1 ft")).toBeCloseTo(304.8, 6);
    expect(parseLength("250")).toBe(250);
    expect(parseLength("long")).toBeUndefined();
    expect(parseLength("")).toBeUndefined();
  });
  it("reads stock lengths with one unit at the end, or each its own", () => {
    expect(parseStockLengths("150, 300, 500 mm")).toEqual([150, 300, 500]);
    expect(parseStockLengths("1 m / 0.5 m")).toEqual([500, 1000]);
    expect(parseStockLengths("300; 150")).toEqual([150, 300]);
    expect(parseStockLengths(undefined)).toEqual([]);
  });
});

describe("the length proposal (Ben's answer 2)", () => {
  it("too short is a warning; the proposal is the longest assembly's route + slack, rounded up to 10 mm, naming it", () => {
    const p = proposeCableLength([need("a", 212.3), need("b", 288.1)], { current: "250 mm", cable: "W1" });
    expect(p).toMatchObject({ level: "warn", differs: true, proposed: 290, value: "290 mm", needed: 288.1, current: 250 });
    expect(p.from.assembly).toBe("b");
    expect(p.text).toMatch(/W1's route needs 288\.1 mm \(route \+ slack, the longest of 2 assemblies, in B\); Cable_Length 250 mm is 38\.1 mm too short\. Proposed: 290 mm \(rounded up: 290 mm\)\./);
  });
  it("too long is a note; long enough is nothing to change", () => {
    expect(proposeCableLength([need("a", 200)], { current: "500 mm" })).toMatchObject({ level: "note", differs: true, proposed: 200 });
    const ok = proposeCableLength([need("a", 200)], { current: "220 mm" });
    expect(ok).toMatchObject({ level: "ok", differs: false });
    expect(ok.text).toMatch(/is long enough\. Nothing to change\./);
  });
  it("no Cable_Length yet: proposed; an unreadable one: a warning", () => {
    expect(proposeCableLength([need("a", 101)], {})).toMatchObject({ level: "none", differs: true, proposed: 110 });
    expect(proposeCableLength([need("a", 101)], { current: "long" })).toMatchObject({ level: "warn", differs: true });
  });
  it("a bought cable: the next stock length, or none long enough (a warning, nothing to write)", () => {
    expect(proposeCableLength([need("a", 301)], { current: "300 mm", stock: [150, 300, 500] })).toMatchObject({ level: "warn", proposed: 500, differs: true });
    // A stock cable longer than it needs, when it is the shortest that reaches, is fine.
    expect(proposeCableLength([need("a", 301)], { current: "500 mm", stock: [150, 300, 500] })).toMatchObject({ level: "ok", differs: false });
    const none = proposeCableLength([need("a", 600)], { current: "500 mm", stock: [150, 300, 500] });
    expect(none).toMatchObject({ level: "warn", differs: false });
    expect(none.proposed).toBeUndefined();
    expect(none.text).toMatch(/None of its stock lengths \(150, 300, 500 mm\) is long enough/);
  });
  it("a cable routed nowhere can't be proposed", () => {
    expect(() => proposeCableLength([], { cable: "W2" })).toThrow(/W2 isn't routed in any assembly/);
  });
});

// A lead between two free points, a corner in the middle: 100 mm out, 100 mm up.
const route = Route.parse({ id: "a.route-w1", kind: "route", title: "W1", ends: [{ id: "J1", point: [0, 0, 0] }, { id: "J2", point: [100, 0, 100] }], points: [{ id: "p", at: [100, 0, 0] }], branches: [{ id: "b", path: ["J1", "p", "J2"] }], bendRadius: 10, profile: { diameter: 4 } });

describe("route lines v2", () => {
  it("a v1 line reads as v2, kept, with no proposal; a newer one is refused", () => {
    expect(route.schemaVersion).toBe(2);
    expect(route.state).toBe("kept");
    expect(Route.parse({ ...route, schemaVersion: 1 }).schemaVersion).toBe(2);
    expect(upgradeRouteLine({ id: "x", kind: "route", schemaVersion: 1 })).toEqual({ id: "x", kind: "route", schemaVersion: 2 });
    const v2 = { id: "x", kind: "route", schemaVersion: 2 };
    expect(upgradeRouteLine(v2)).toBe(v2);
    expect(() => upgradeRouteLine({ id: "x", kind: "route", schemaVersion: 3 })).toThrow(/newer than this build reads/);
  });
});

describe("the drive sweep's numbers", () => {
  const g = routeGeometry(route, () => { throw new Error("no instances"); });
  it("a step: slack is the cut less the run; the tightest corner and whether it keeps the minimum", () => {
    const s = driveStep(0, g, 250);
    expect(s.longest).toBeCloseTo(200 - 20 + (Math.PI / 2) * 10, 6);
    expect(s.slack).toBeCloseTo(250 - s.longest, 6);
    expect(s).toMatchObject({ bend: 10, bendOk: true, holds: true });
  });
  it("the report: tightest slack and smallest bend, with where; too short said so", () => {
    const steps = [driveStep(0, g, 250), { ...driveStep(30, g, 250), slack: 5, longest: 245 }, { ...driveStep(60, g, 250), slack: -3, longest: 253, bend: 6, bendOk: false }];
    const r = routeDriveReport({ route: route.id, title: "W1", label: "Lid angle", unit: "°", cut: 250, cutFrom: "W1's Cable_Length", minBend: 10, steps, clashes: [{ with: "lid", alias: "Lid", ranges: [[30, 60]] }], clashChecked: true });
    expect(r.tightest).toEqual({ value: 60, slack: -3, longest: 253 });
    expect(r.smallestBend).toMatchObject({ value: 60, radius: 6 });
    expect(r.text).toMatch(/Too short: at 60\.0° it needs 253\.0 mm, 3\.0 mm more than it has/);
    expect(r.text).toMatch(/Smallest bend radius 6\.0 mm at 60\.0°.*tighter than the 10\.0 mm minimum/);
    expect(r.text).toMatch(/It runs into Lid at 30\.0°–60\.0° \(mesh check\)/);
  });
  it("runs of steps", () => {
    expect(runsOf([0, 1, 2, 3, 4], [false, true, true, false, true])).toEqual([[1, 2], [4, 4]]);
  });
  it("the cable as a closed tube, the leads trimmed off", () => {
    const pts = centrelinePoints(g.branches[0]!.segments);
    expect(Math.abs(pts[pts.length - 1]!.s - g.length.longest)).toBeLessThan(0.1); // chords of the arc
    const full = tubeMesh(g, () => 0, 8);
    const trimmed = tubeMesh(g, () => 30, 8);
    expect(full.index.length % 3).toBe(0);
    expect(full.position.length).toBeGreaterThan(0);
    // Every point of the trimmed tube is more than 30 − r from both ends.
    for (let i = 0; i < trimmed.position.length; i += 3) {
      const p = [trimmed.position[i]!, trimmed.position[i + 1]!, trimmed.position[i + 2]!];
      expect(Math.hypot(p[0]!, p[1]!, p[2]!)).toBeGreaterThan(27.9);
      expect(Math.hypot(p[0]! - 100, p[1]!, p[2]! - 100)).toBeGreaterThan(27.9);
    }
    expect(tubeMesh(g, () => 1000, 8).position).toEqual([]);
  });
});
