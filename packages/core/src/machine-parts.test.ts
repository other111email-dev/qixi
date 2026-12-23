import { describe, expect, it } from "vitest";
import { cellPoint } from "./cell-output.ts";
import { hardwareModel, keyDims, type SolidRecipe, standardHardwareLibrary } from "./fasteners.ts";
import { contactRatio, gearOutline, gearSpace, pathPoints, type Path, type Pt, rackOutline, tipWidth } from "./gear-teeth.ts";
import { machineCells, machineRecipe, MAX_TEETH, meshOf, MIN_TEETH, MODULES_I, PULLEYS } from "./machine-parts.ts";

const gear = (v: Record<string, string> = {}) => machineRecipe({ kind: "gear", module: "1", teeth: "20", width: "10", bore: "5", backlash: "0", ...v });
const rack = (v: Record<string, string> = {}) => machineRecipe({ kind: "rack", module: "1", teeth: "10", width: "10", height: "10", backlash: "0", ...v });
const pulley = (v: Record<string, string> = {}) => machineRecipe({ kind: "pulley", pitch: "XL", teeth: "20", width: "10", bore: "5", ...v });
const spring = (v: Record<string, string> = {}) => machineRecipe({ kind: "spring", wire: "1", outside: "10", length: "30", coils: "6", ends: "ground", hand: "right", ...v });
const outline = (r: SolidRecipe): Path => { const p = r.steps[0]!.profiles[0]!; if (!("path" in p)) throw new Error("no outline"); return p.path; };
const area = (pts: Pt[]) => pts.reduce((s, a, i) => { const b = pts[(i + 1) % pts.length]!; return s + (a[0] * b[1] - b[0] * a[1]) / 2; }, 0);
const inside = (pts: Pt[], [x, y]: Pt) => { let c = false; for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) { const [xi, yi] = pts[i]!, [xj, yj] = pts[j]!; if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c; } return c; };
const toEdge = (pts: Pt[], [x, y]: Pt) => { let d = Infinity; for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) { const a = pts[j]!, b = pts[i]!, dx = b[0] - a[0], dy = b[1] - a[1], t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1))); d = Math.min(d, Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy)); } return d; };
/** How deep two outlines are in each other. */
const depth = (a: Pt[], b: Pt[]) => Math.max(0, ...b.filter((p) => inside(a, p)).map((p) => toEdge(a, p)), ...a.filter((p) => inside(b, p)).map((p) => toEdge(b, p)));
const place = (pts: Pt[], turn: number, x: number, y = 0): Pt[] => pts.map(([px, py]) => [px * Math.cos(turn) - py * Math.sin(turn) + x, px * Math.sin(turn) + py * Math.cos(turn) + y]);
const near = (pts: Pt[], x: number, r: number) => pts.filter((p) => Math.hypot(p[0] - x, p[1]) < r);

describe("teeth", () => {
  it("a gear's sizes are ISO 53's: tip d + 2m, root d − 2.5m, a tooth half the pitch wide on the pitch circle", () => {
    const g = gearSpace(2, 30);
    expect([g.r, g.ra, g.rf]).toEqual([30, 32, 27.5]);
    expect((Math.PI / 30 - g.halfAngle(30)) * 2 * 30).toBeCloseTo((Math.PI * 2) / 2, 9);
    expect((Math.PI / 30 - gearSpace(2, 30, 0.1).halfAngle(30)) * 2 * 30).toBeCloseTo(Math.PI - 0.1, 9);
    expect(g.undercut).toBe(false);
    expect([gearSpace(1, 17).undercut, gearSpace(1, 18).undercut]).toEqual([true, false]);
  });

  it("outlines are closed, their pieces named once, and no piece folds back", () => {
    for (const [p, n] of [[outline(gear()), 120], [outline(gear({ teeth: "9" })), 54], [outline(pulley()), 160], [outline(rack()), 64]] as [Path, number][]) {
      expect(p.segs).toHaveLength(n);
      expect(new Set(p.segs.map((s) => s.id)).size).toBe(n);
      expect(p.segs.at(-1)!.to).toEqual(p.from);
      const pts = pathPoints(p, 8);
      for (const s of p.segs) if ("center" in s) { const i = p.segs.indexOf(s), a = i ? p.segs[i - 1]!.to : p.from; expect(Math.hypot(a[0] - s.center[0], a[1] - s.center[1])).toBeCloseTo(Math.hypot(s.to[0] - s.center[0], s.to[1] - s.center[1]), 6); }
      // An arc drawn the wrong way round would loop: no step is longer than a tooth's own pieces.
      expect(Math.max(...pts.slice(1).map((q, i) => (p.segs.length === 64 ? Math.abs(q[1] - pts[i]![1]) : Math.hypot(q[0] - pts[i]![0], q[1] - pts[i]![1]))))).toBeLessThan(10);
    }
    // The rack: 10 pitches of (height − what the spaces take); by hand (π/2 − tan 20°) over the pitch line, (π/2 − 1.25 tan 20°)·1.25 under it, the root corners a little less.
    const a = Math.abs(area(pathPoints(outline(rack()), 24))), t = Math.tan(Math.PI / 9);
    const sharp = 10 * (Math.PI * 10 + (Math.PI / 2 - t) - (Math.PI / 2 - 1.25 * t) * 1.25);
    expect(a - sharp).toBeGreaterThan(0);
    expect((a - sharp) / 10).toBeLessThan(0.05);
  });

  it("two gears at their right distance touch and never overlap, all through a tooth; 0.05 mm too close and they do", () => {
    for (const [za, zb] of [[20, 30], [12, 40], [17, 18]] as const) {
      const A = pathPoints(gearOutline(gearSpace(1, za), za), 24), B = pathPoints(gearOutline(gearSpace(1, zb), zb), 24);
      const at = (C: number) => {
        let worst = 0;
        for (let k = 0; k < 6; k++) {
          // A's tooth 1 is on the line between them, B has a space there: half a turn and half a tooth.
          const ta = ((2 * Math.PI) / za) * (k / 6), a = place(A, ta, 0), b = place(B, Math.PI + Math.PI / zb - (ta * za) / zb, C);
          worst = Math.max(worst, ...near(b, za / 2, 3).filter((p) => inside(a, p)).map((p) => toEdge(a, p)), ...near(a, za / 2, 3).filter((p) => inside(b, p)).map((p) => toEdge(b, p)));
        }
        return worst;
      };
      expect(at((za + zb) / 2), `${za}/${zb}`).toBeLessThan(5e-4);
      expect(at((za + zb) / 2 - 0.05)).toBeGreaterThan(0.01);
    }
  }, 60_000);

  it("a gear rolls on its rack without overlap", () => {
    const z = 9, A = pathPoints(gearOutline(gearSpace(1, z), z), 24), R = pathPoints(rackOutline(1, 6, 5), 24);
    for (let k = 0; k < 6; k++) {
      const t = ((2 * Math.PI) / z) * (k / 6);
      // The pinion over a space (x = 3 pitches), a tooth down; turned by t it has pushed the rack t·r along.
      const g = place(A, -Math.PI / 2 + t, 3 * Math.PI, z / 2), r = place(R, 0, (t * z) / 2);
      expect(depth(r, g)).toBeLessThan(5e-4);
    }
    expect(depth(R, place(A, -Math.PI / 2, 3 * Math.PI, z / 2 - 0.05))).toBeGreaterThan(0.01);
  }, 60_000);

  it("9 teeth is the fewest that always touch a rack; the textbook 20 : 20 pair has 1.56 teeth in touch", () => {
    expect(contactRatio(1, gearSpace(1, MIN_TEETH), "rack")).toBeGreaterThanOrEqual(1);
    expect(contactRatio(1, gearSpace(1, MIN_TEETH - 1), "rack")).toBeLessThan(1);
    expect(contactRatio(1, gearSpace(1, 20), gearSpace(1, 20))).toBeCloseTo(1.557, 2);
    expect(tipWidth(gearSpace(1, MIN_TEETH), MIN_TEETH)).toBeGreaterThan(0);
  });
});

describe("qixi.machine-parts (Niulang 0244)", () => {
  it("a gear: sizes, refs, what a mate needs, and refusals in words", () => {
    const r = gear();
    expect(r).toMatchObject({ id: "gear-m1-z20-w10-b5", title: "Spur gear module 1, 20 teeth, 10 wide, bore 5", dims: { pitchDiameter: 20, tipDiameter: 22, rootDiameter: 17.5 }, wheel: { kind: "gear", module: 1, teeth: 20, pitchDiameter: 20 } });
    expect(r.refs.map((x) => x.name)).toEqual(["bottom face", "top face", "axis", "bore"]);
    expect([r.refs[2]!.face, r.refs[3]!.face]).toEqual(["z-axis", { side: "bore" }]);
    // The same axis, pointing the same way, without a bore.
    expect(gear({ bore: "0" }).refs).toEqual(r.refs.slice(0, 3));
    expect(gear({ backlash: "0.05" }).id).not.toBe(r.id);
    expect(() => gear({ teeth: "20.5" })).toThrow("The number of teeth must be a whole number, not 20.5");
    expect(() => gear({ teeth: "8" })).toThrow(/9 to 200, not 8/);
    expect(() => gear({ module: "1.1" })).toThrow(/ISO 54/);
    expect(() => gear({ bore: "17.5" })).toThrow(/smaller than the root diameter \(17.5 mm\)/);
    expect(() => gear({ backlash: "1.2" })).toThrow(/come to a point/);
    expect(() => gear({ width: "" })).toThrow(/The width must be a number/);
  });

  it("pulleys have ISO 5294's diameters, and their grooves leave a tooth at the fewest teeth", () => {
    // Table 5 of the standard, as printed: pitch and outside diameter.
    expect(pulley().dims).toMatchObject({ pitchDiameter: 32.3403, outsideDiameter: 31.8323 });
    expect(pulley({ pitch: "H" }).dims["pitchDiameter"]).toBeCloseTo(80.85, 2);
    expect(pulley({ pitch: "H" }).dims["outsideDiameter"]).toBeCloseTo(79.48, 2);
    expect(pulley({ pitch: "L" }).dims["pitchDiameter"]).toBeCloseTo(60.64, 2);
    for (const [k, s] of Object.entries(PULLEYS)) {
      const n = s.teeth[0], p = outline(pulley({ pitch: k, teeth: String(n), bore: "0" }));
      const tip = p.segs.find((x) => x.id === "tip-1")!, i = p.segs.indexOf(tip), a = p.segs[i - 1]!.to;
      const turn = Math.atan2(a[0] * tip.to[1] - a[1] * tip.to[0], a[0] * tip.to[0] + a[1] * tip.to[1]);
      expect(turn, k).toBeGreaterThan(0);
    }
    expect(() => pulley({ pitch: "H", teeth: "10" })).toThrow(/14 to 120/);
    expect(() => pulley({ pitch: "GT2" })).toThrow(/MXL, XL, L, H/);
  });

  it("a spring: pitch from its free length, three coils that carry on, ground ends", () => {
    const r = spring();
    expect(r.dims).toMatchObject({ mean: 9, pitch: r.dims["pitch"], totalCoils: 8, solidLength: 8 });
    expect(r.dims["pitch"]).toBeCloseTo(28 / 6, 4);
    const [a, b, c, g1, g2] = r.steps;
    expect([a!.at, b!.at, c!.at].map((x) => +x.toFixed(4))).toEqual([0, 1, 29]);
    expect(c!.at + c!.length).toBeCloseTo(30, 6);
    expect([g1!.at + g1!.length, g2!.at - g2!.length]).toEqual([0, 30]);
    const half = spring({ coils: "6.25", hand: "left", ends: "closed" });
    expect(half.steps.map((s) => s.helix!.start)).toEqual([0, 0, 270]);
    expect(half.steps[0]!.at).toBe(0.5);
    expect(half.steps[2]!.at + half.steps[2]!.length).toBeCloseTo(29.5, 3);
    expect(() => spring({ length: "8" })).toThrow(/touch at 8 mm/);
    expect(() => spring({ outside: "4" })).toThrow(/covers 4 to 20/);
    expect(() => spring({ coils: "1.5" })).toThrow(/at least 2/);
  });

  it("the cells: each makes its part at its defaults, the domain refuses what the generator does, dims are on the model", () => {
    const lib = standardHardwareLibrary();
    expect(machineCells().map((c) => c.name)).toEqual(["SpurGear", "GearRack", "TimingPulley", "CompressionSpring"]);
    for (const c of machineCells()) {
      expect(lib.cells[c.name]).toBeDefined();
      const pt = cellPoint(c, {});
      expect(pt.check, c.name).toMatchObject({ ok: true, problems: [] });
      const r = hardwareModel(c, pt.inputs)!.generator.run(hardwareModel(c, pt.inputs)!.inputs as never) as SolidRecipe;
      expect(keyDims(r).length, c.name).toBeGreaterThan(2);
      for (const k of keyDims(r)) expect(Math.hypot(...k.to.map((x, i) => x - k.from[i]!)), `${c.name} ${k.name}`).toBeCloseTo(k.value, 3);
      expect(r.about).toBeTruthy();
    }
    const bad = (cell: string, v: Record<string, string>) => cellPoint(lib.cells[cell]!, v).check.problems.join("; ");
    expect(bad("SpurGear", { bore: "18" })).toMatch(/root diameter/);
    expect(bad("SpurGear", { teeth: "8" })).toMatch(/at least 9/);
    expect(bad("GearRack", { height: "1" })).toMatch(/pitch line/);
    expect(bad("TimingPulley", { pitch: "H", teeth: "12" })).toMatch(/14 to 120/);
    expect(bad("CompressionSpring", { outside: "30" })).toMatch(/4 to 20 times/);
    expect(bad("CompressionSpring", { length: "8" })).toMatch(/coils touch/);
  });

  it("every module and the most teeth are made", () => {
    for (const m of MODULES_I) for (const z of [MIN_TEETH, 17, MAX_TEETH]) expect(gear({ module: String(m), teeth: String(z), bore: "0" }).dims["pitchDiameter"]).toBeCloseTo(m * z, 6);
  });

  it("who meshes with whom: distances, and what is wrong in words", () => {
    const w = (r: SolidRecipe) => r.wheel!;
    expect(meshOf(w(gear()), w(gear({ teeth: "30" })))).toEqual({ kind: "gear", distance: 25 });
    expect(meshOf(w(rack()), w(gear()))).toEqual({ kind: "rack", distance: 10 });
    expect(meshOf(w(gear()), w(gear({ module: "2" })))!.problem).toMatch(/module 1 and module 2/);
    expect(meshOf(w(gear({ teeth: "9" })), w(gear({ teeth: "9" })))!.problem).toMatch(/contact ratio 0\.\d\d/);
    expect(meshOf(w(pulley()), w(pulley({ teeth: "40" })))).toEqual({ kind: "belt" });
    expect(meshOf(w(pulley()), w(pulley({ pitch: "L" })))!.problem).toMatch(/XL belts, the other for L/);
    expect(meshOf(w(gear()), w(pulley()))).toBeUndefined();
    expect(meshOf(w(rack()), w(rack()))).toBeUndefined();
  });
});
