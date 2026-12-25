/** The natural frequencies' arithmetic and words without the programs (Niulang 0261). */
import { describe, expect, it } from "vitest";
import { type TetMesh } from "./strength-fem.ts";
import { hzOf, ownShare, parseModes, shapeOf, splitModes, writeModesDeck } from "./vibration-fem.ts";
import { magnified, speedWords, vibrationLines, type VibrationResult } from "./vibration.ts";

/** As CalculiX 2.23 writes it. */
const DAT = `
                        S T E P       1


     E I G E N V A L U E   O U T P U T

 MODE NO    EIGENVALUE                       FREQUENCY   
                                     REAL PART            IMAGINARY PART
                           (RAD/TIME)      (CYCLES/TIME     (RAD/TIME)

      1  -0.1566297E-03   0.0000000E+00   0.0000000E+00   0.1251518E-01
      2   0.2597143E+08   0.5096218E+04   0.8110882E+03   0.0000000E+00

     P A R T I C I P A T I O N   F A C T O R S

MODE NO.   X-COMPONENT     Y-COMPONENT     Z-COMPONENT     X-ROTATION      Y-ROTATION      Z-ROTATION

      1  -0.2540518E-08  -0.3421244E-02   0.6050767E-02   0.4736014E-01  -0.4406218E+00  -0.2491379E+00
`;
const mesh: TetMesh = { nodes: Float64Array.from([0, 0, 0, 10, 0, 0, 0, 5, 0, 0, 0, 3, 10, 5, 3, 4, 1, 2]), tets: Int32Array.from([0, 1, 2, 3, 4, 5, 0, 1, 2, 3]), tris: new Int32Array(), triSurface: new Int32Array() };
const each = (f: (x: number, y: number, z: number) => number[]) => Float64Array.from(Array.from({ length: 6 }, (_, i) => f(mesh.nodes[3 * i]!, mesh.nodes[3 * i + 1]!, mesh.nodes[3 * i + 2]!)).flat());
const result = (hz: number[], more: Partial<VibrationResult> = {}): VibrationResult => ({ schemaVersion: 1, body: "b", at: "", by: "Ben", madeFrom: { step: "", setup: "" }, passes: [], shapes: hz.map((x) => ({ hz: x, changed: 0.001, at: [1, 2, 3], along: "Z" })), wholeBody: [], material: { source: "", gaps: [] }, field: "", programs: "", notes: [], ...more });

describe("reading CalculiX's frequencies", () => {
  it("the table, a motion of nothing just below zero included; an answer without one is an error", () => {
    expect(parseModes(DAT)).toEqual([-0.1566297e-3, 0.2597143e8]);
    expect(hzOf(0.2597143e8)).toBeCloseTo(811.088, 2);
    expect(hzOf(-1)).toBe(0);
    expect(() => parseModes("nothing")).toThrow(/no frequencies/);
  });
  it("the deck: free needs no holds, and only numbers go in", () => {
    const d = writeModesDeck({ mesh, holds: new Map(), youngs: 1, poisson: 0.3, density: 1e-9, count: 14 });
    expect(d).toContain("*FREQUENCY\n14\n");
    expect(d).toContain("*DENSITY\n1.000000000e-9");
    expect(d).not.toContain("HELD");
  });
});

describe("the whole body's motions and the part's own", () => {
  const slide = each(() => [1, 2, 3]), turn = each((x, y, z) => [2 * z - y, x, -2 * x + 7]), bend = each((x) => [0, 0, x * x]);
  it("told apart by shape", () => {
    expect(ownShare(mesh, slide)).toBeLessThan(1e-9);
    expect(ownShare(mesh, turn)).toBeLessThan(1e-9);
    expect(ownShare(mesh, bend)).toBeGreaterThan(0.05);
    expect(splitModes(mesh, [-1e-4, 1e-4, 1e8], [slide, turn, bend], 2).own).toEqual([2]);
    expect(() => splitModes(mesh, [-1e-4, 1e-4, 1e8], [slide, turn, bend], 1)).toThrow(/can't be told/);
    expect(() => splitModes(mesh, [1e-4, 1e8, 2e8], [slide, bend, bend], 2)).toThrow(/can't be told/);
    expect(() => splitModes(mesh, [-5, 1], [bend, bend], 0)).toThrow(/isn't one/);
  });
  it("a shape: the largest movement is 1, where it is, which way", () => {
    const s = shapeOf(mesh, each((x) => [0, 0, -3 * x]), [0, 1, 2, 3, 5]);
    expect(s).toMatchObject({ at: [10, 0, 0], along: "Z" });
    expect(s.move.slice(3, 6)).toEqual([0, 0, 1]);
    expect(shapeOf(mesh, each((x) => [x, x, 0]), [0, 1]).along).toBeUndefined();
  });
});

describe("in words", () => {
  it("a motor's speed only when given; how much a push near a frequency builds up", () => {
    expect(vibrationLines(result([50, 200])).join("\n")).not.toMatch(/turns a minute/);
    expect(magnified(50, 100)).toBeCloseTo(4 / 3, 9);
    const w = speedWords([60, 200], { rpm: 3000, what: "the fan" }).join("\n");
    expect(w).toContain("the fan, 3000 turns a minute: something out of balance on it pushes 50 Hz, once a turn. Of those worked out it builds up most at frequency 1, 60 Hz, 20 % above it.");
    expect(w).toContain("about 3.3 times as far");
    expect(w).not.toMatch(/passes/);
    expect(speedWords([10, 48, 200], { rpm: 3000 }).join("\n")).toContain("it passes 2 frequencies on the way");
    expect(speedWords([50], { rpm: 3000 }).join("\n")).toMatch(/50 Hz, the same\.\n.*over 100 times/);
  });
  it("the frequency a push builds up most, not the nearest one; above the list there are more", () => {
    const hz = [100, 180, 260, 330, 400, 480];
    const w = speedWords(hz, { rpm: 8400 }).join("\n"); // 140 Hz, between 100 and 180
    expect(w).toContain("builds up most at frequency 2, 180 Hz, 29 % above it.");
    expect(w).toContain("about 2.5 times as far");
    expect(w).toContain("it passes one frequency on the way");
    expect(w).not.toMatch(/more above/);
    const above = speedWords(hz, { rpm: 60_000 }).join("\n");
    expect(above).toContain("That is above the highest frequency worked out here. There are more above it, and one of them may be near");
    expect(above).toContain("it passes at least 6 frequencies on the way");
  });
  it("floating free, nothing is compared with a push held still", () => {
    const l = vibrationLines(result([60], { wholeBody: ["sliding along X"] }), undefined, { rpm: 3000 }).join("\n");
    expect(l).toContain("builds up most at frequency 1");
    expect(l).not.toMatch(/times as far/);
  });
  it("that only one mesh was solved comes first", () => {
    const pass = { size: 1, points: 1, elements: 1, hz: [50] };
    expect(vibrationLines(result([50], { passes: [pass], notes: ["Only one mesh was solved."] }), undefined, { rpm: 3000 })[0]).toBe("Only one mesh was solved.");
  });
  it("two of nearly the same, the ones left out, one mesh only, not settled, out of date", () => {
    const l = vibrationLines(result([811.09, 811.1, 4000], { wholeBody: ["sliding along X"] }), "the part has changed").join("\n");
    expect(l).toMatch(/^OUT OF DATE: the part has changed/);
    expect(l).toContain("1 and 2 are nearly the same frequency");
    expect(l).toContain("Left out, because nothing springs back: the motion of the whole body, sliding along X.");
    expect(vibrationLines(result([1], { shapes: [{ hz: 1, at: [0, 0, 0] }] })).join("\n")).not.toMatch(/finer mesh/);
    expect(vibrationLines(result([1], { shapes: [{ hz: 1, changed: 0.05, at: [0, 0, 0] }] })).join("\n")).toMatch(/not settled/);
  });
});
