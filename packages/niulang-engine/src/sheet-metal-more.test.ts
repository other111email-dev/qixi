/**
 * Sheet metal, step 2 (batch 22 item L, Niulang D0207–D0211): cut-outs made after the sheet features unfolded from the
 * finished body, and the new flanges (mitred corners, hems, jogs, bend types). Exact numbers from the formulas.
 */
import { type BuildStep, type Engine, bendAllowance, edgeFlange, flatPieces, hem, jog, kFactorFrom, outsideSetback, parseSketch, type SheetModel, type Vec3 } from "@niulang/core";
import { JobRunner } from "@zhinu/server/jobs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testEngine } from "./test-engine.ts";
import { base, flange, type P, rect } from "./test-sheet.ts";

describe("batch 22 item L: sheet metal, step 2 (engine)", () => {
  const runner = new JobRunner();
  let e: Engine;
  beforeAll(() => {
    e = testEngine({ runner, name: "engine:sheet-metal-more" });
  });
  afterAll(() => e.close());
  const build = async (steps: BuildStep[]) => {
    const r = await e.call("build", { steps });
    expect(r.steps.map((s) => `${s.feature}:${s.status}${s.error ? ` ${s.error}` : ""}`)).toEqual(steps.map((s) => `${s.id}:ok`));
    return r;
  };
  /** The flat pattern from the model alone, or read from the built body (D0207). */
  const flat = async (m: SheetModel, body?: string) => {
    const p = flatPieces(m);
    const r = await e.call("flatPattern", { add: p.add, cut: p.cut, ...(body ? { body, sections: p.sections } : {}) });
    return { ...r, bends: p.bends, size: [r.bbox[1][0] - r.bbox[0][0], r.bbox[1][1] - r.bbox[0][1]] as P };
  };
  const plane = (origin: Vec3, normal: Vec3, xDir: Vec3) => ({ origin, normal, xDir });
  const circle = (id: string, pl: ReturnType<typeof plane>, c: P, r: number) => parseSketch({ id, title: id, plane: pl, elements: [{ id: "c", type: "circle", center: c, radius: r }] });

  it("cut-outs made after the sheet: a hole in the plate, a slot across the bend, a hole in the flange", async () => {
    const T = 2, R = 2, K = 0.4;
    const b = base("bf", rect("plate", [0, 0], [50, 30]), { thickness: T, radius: R, kFactor: K });
    const f = flange(b.model, "fl", { edge: "ref-bf-side-b", length: 20 });
    const above = plane([0, 0, 30], [0, 0, 1], [1, 0, 0]);
    const side = plane([60, 0, 0], [1, 0, 0], [0, 1, 0]); // sketch x = model y, sketch y = model z
    const steps: BuildStep[] = [
      b.step, f.step,
      { id: "h1", op: "pocket", sketch: circle("hole", above, [20, 15], 4), length: 0, type: "through-all" },
      { id: "s1", op: "pocket", sketch: rect("slot", [45, 10], [60, 20]), length: 0, type: "through-all" },
      { id: "h2", op: "pocket", sketch: circle("fhole", side, [25, 12], 3), length: 0, type: "through-all" },
    ];
    // The slot's sketch is on z = 0 cutting through all: put it above the part instead.
    (steps[3] as { sketch: { plane: unknown } }).sketch.plane = above;
    const r = await build(steps);
    const BA = bendAllowance(90, R, K, T), leg = 20 - outsideSetback(90, R, T);
    const plain = await flat(f.model);
    expect(plain.area).toBeCloseTo((50 + BA + leg) * 30, 4);
    const fp = await flat(f.model, r.shape!);
    // The slot takes y 10..20 from x = 45 to the flange's tip; the holes are round.
    expect(fp.area).toBeCloseTo((50 + BA + leg) * 30 - 10 * (5 + BA + leg) - Math.PI * 16 - Math.PI * 9, 3);
    expect(fp.size[0]).toBeCloseTo(50 + BA + leg, 6);
    expect(fp.size[1]).toBeCloseTo(30, 6);
    expect(fp.wires).toHaveLength(3); // the outline (with the slot as a notch) and the two holes
    const circles = fp.wires.flat().filter((x) => x.type === "circle" && !x.from) as { center: P; radius: number }[];
    expect(circles.map((c) => [+c.center[0].toFixed(6), +c.center[1].toFixed(6), +c.radius.toFixed(6)]).sort((a, b) => a[0]! - b[0]!))
      // The flange's hole: 12 up the flange is 12 − (R + T) = 8 into its straight part.
      .toEqual([[20, 15, 4], [+(50 + BA + 8).toFixed(6), 25, 3]]);
    await e.call("release", { shapes: [r.shape!] });
  }, 120_000);

  it("a round hole drilled through the bend unrolls to the neutral line's length", async () => {
    const T = 2, R = 4, K = 0.4;
    const b = base("bf", rect("plate", [0, 0], [50, 30]), { thickness: T, radius: R, kFactor: K });
    const f = flange(b.model, "fl", { edge: "ref-bf-side-b", length: 25 });
    // A 4 mm hole along the bend's 45° line, at y = 15: through the bend only.
    const c = Math.SQRT1_2;
    const diag = plane([50 + 10 * c, 15, T + R - 10 * c], [c, 0, -c], [0, 1, 0]);
    const r = await build([b.step, f.step, { id: "h", op: "pocket", sketch: circle("dh", diag, [0, 0], 2), length: 0, type: "through-all" }]);
    const fp = await flat(f.model, r.shape!);
    const BA = bendAllowance(90, R, K, T), leg = 25 - outsideSetback(90, R, T);
    expect(fp.wires).toHaveLength(2);
    const hole = fp.wires[1]!;
    const pts = hole.flatMap((x) => (x.type === "line" ? [x.from, x.to] : x.type === "polyline" ? x.points : []));
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    // Across the bend (flat x) the hole spans the neutral arc its drill cuts; along it (y) its 4 mm, centred on the bend line.
    expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(4, 2);
    expect((Math.max(...xs) + Math.min(...xs)) / 2).toBeCloseTo(50 + BA / 2, 2);
    // On the neutral cylinder (radius R + K·T) a radial 4 mm drill spans 2·rn·asin(2 / rn) of arc.
    const rn = R + K * T;
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(2 * rn * Math.asin(2 / rn), 2);
    const gone = (50 + BA + leg) * 30 - fp.area;
    expect(gone).toBeGreaterThan(Math.PI * 4);
    expect(gone).toBeLessThan(Math.PI * 4 * 1.1);
    await e.call("release", { shapes: [r.shape!] });
  }, 120_000);
  const sector = (R: number, T: number, deg: number) => (deg / 360) * Math.PI * ((R + T) ** 2 - R ** 2);
  const defaults = { lengthSpec: "outer" as const, angle: 90, up: true, gap1: 0, gap2: 0, relief: "rect" as const };

  it("bend types: material inside and thickness outside cut the sheet back, an offset carries it on (FreeCAD smBend's offsets)", async () => {
    const T = 2, R = 2, K = 0.4;
    const BA = bendAllowance(90, R, K, T), leg = 20 - outsideSetback(90, R, T);
    const b = base("bf", rect("plate", [0, 0], [50, 30]), { thickness: T, radius: R, kFactor: K });
    for (const [bendType, offset, plate] of [["inside", undefined, 46], ["thickness-outside", undefined, 48], ["offset", 3, 53], ["offset", -1, 49]] as const) {
      const f = edgeFlange(b.model, { id: "fl", edge: "ref-bf-side-b", length: 20, ...defaults, bendType, offset });
      const r = await build([b.step, { id: "fl", op: "sheet", pieces: f.pieces }]);
      expect(r.props!.volume, bendType).toBeCloseTo(plate * 30 * T + sector(R, T, 90) * 30 + leg * 30 * T, 3);
      // The flange's outside face: on the old edge (inside), its inside face there (thickness outside), or R + T past where it starts.
      expect(r.props!.bbox[1][0], bendType).toBeCloseTo(plate + R + T, 6);
      for (const fp of [await flat(f.model), await flat(f.model, r.shape!)]) {
        expect(fp.size[0], bendType).toBeCloseTo(plate + BA + leg, 6);
        expect(fp.area, bendType).toBeCloseTo((plate + BA + leg) * 30, 3);
      }
      await e.call("release", { shapes: [r.shape!] });
    }
  }, 120_000);

  it("hems: flat (no radius) and open (radius half the opening), width to the bend's outside (FreeCAD's Hem)", async () => {
    const T = 2, K = 0.4;
    const b = base("bf", rect("plate", [0, 0], [50, 30]), { thickness: T, radius: 2, kFactor: K });
    for (const [hemType, R] of [["flat", 0], ["open", 0.5]] as const) {
      const h = hem(b.model, { id: "hm", edge: "ref-bf-side-b", hemType, width: 10, opening: 1, includeBend: true, up: true, gap1: 0, gap2: 0, relief: "rect" });
      const legH = 10 - (R + T);
      const r = await build([b.step, { id: "hm", op: "sheet", pieces: h.pieces }]);
      expect(r.props!.volume, hemType).toBeCloseTo(50 * 30 * T + sector(R, T, 180) * 30 + legH * 30 * T, 3);
      // Folded back over the top: R + T past the edge, two thicknesses and the opening high.
      expect(r.props!.bbox[1].map((x) => +x.toFixed(6)), hemType).toEqual([50 + R + T, 30, 2 * T + 2 * R]);
      const BA = Math.PI * (R + K * T);
      for (const fp of [await flat(h.model), await flat(h.model, r.shape!)]) {
        expect(fp.size[0], hemType).toBeCloseTo(50 + BA + legH, 6);
        expect(fp.area, hemType).toBeCloseTo((50 + BA + legH) * 30, 3);
      }
      expect(fp0(h.model)).toEqual([{ angle: 180, radius: R }]);
      await e.call("release", { shapes: [r.shape!] });
    }
    expect(() => hem(b.model, { id: "hm", edge: "ref-bf-side-b", hemType: "flat", width: 1.5, opening: 1, includeBend: true, up: true, gap1: 0, gap2: 0, relief: "rect" })).toThrow(/too narrow/);
  }, 120_000);
  const fp0 = (m: SheetModel) => m.bends.map((x) => ({ angle: x.angle, radius: x.radius }));

  it("a jog: the sheet stepped 10 mm by two opposite 90° bends, then 20 mm on", async () => {
    const T = 2, R = 2, K = 0.4;
    const b = base("bf", rect("plate", [0, 0], [50, 30]), { thickness: T, radius: R, kFactor: K });
    const j = jog(b.model, { id: "jg", edge: "ref-bf-side-b", offset: 10, length: 20, angle: 90, up: true, gap1: 0, gap2: 0, relief: "rect" });
    // Face to face the two bends rise 2R + T on their own; the straight step between them makes up the rest.
    expect(j.mid).toBeCloseTo(10 - (2 * R + T), 9);
    const r = await build([b.step, { id: "jg", op: "sheet", pieces: j.pieces }]);
    expect(r.props!.volume).toBeCloseTo(50 * 30 * T + 2 * sector(R, T, 90) * 30 + (j.mid + 20) * 30 * T, 3);
    expect(r.props!.bbox[1].map((x) => +x.toFixed(6))).toEqual([50 + 2 * (R + T) + 20 - T, 30, 10 + T]);
    const BA = bendAllowance(90, R, K, T);
    for (const fp of [await flat(j.model), await flat(j.model, r.shape!)]) {
      expect(fp.size[0]).toBeCloseTo(50 + BA + j.mid + BA + 20, 6);
      expect(fp.bends.map((x) => x.up)).toEqual([true, false]);
    }
    // The jogged part's tip takes a flange.
    expect(Object.keys(j.model.edges)).toEqual(expect.arrayContaining(["ref-jg-side-tip", "ref-jg-side-left", "ref-jg-side-right"]));
    expect(() => jog(b.model, { id: "jg", edge: "ref-bf-side-b", offset: 5, length: 20, angle: 90, up: true, gap1: 0, gap2: 0, relief: "rect" })).toThrow(/too small/);
    await e.call("release", { shapes: [r.shape!] });
  }, 120_000);

  it("mitred corners: two flanges meeting at a plate's corner are carried on and cut on the plane between them, 0.2 mm apart", async () => {
    const T = 2, R = 2, K = 0.4, gap = 0.2;
    const b = base("bf", rect("plate", [0, 0], [50, 30]), { thickness: T, radius: R, kFactor: K });
    const g = edgeFlange(b.model, { id: "g", edge: "ref-bf-side-b", length: 20, ...defaults, mitre: true });
    const f = edgeFlange(g.model, { id: "f", edge: "ref-bf-side-c", length: 20, ...defaults, mitre: true });
    const leg = 20 - outsideSetback(90, R, T), BA = bendAllowance(90, R, K, T);
    const r = await build([b.step, { id: "g", op: "sheet", pieces: g.pieces }, { id: "f", op: "sheet", pieces: f.pieces }]);
    // Each wall carried on into the open corner up to the 45° plane (x − y = 20 at the outside corner), less half the gap.
    const gy = gap / Math.SQRT2;
    const plain = 50 * 30 * T + sector(R, T, 90) * 30 + leg * 30 * T + sector(R, T, 90) * 50 + leg * 50 * T;
    expect(r.props!.volume).toBeCloseTo(plain + 2 * leg * (6 - 2 * gy), 3);
    expect(r.props!.bbox[1].map((x) => +x.toFixed(6))).toEqual([54, 34, 20]);
    // Flat: each wall's mid-plane outline reaches 3 − gap/√2 past the corner.
    for (const fp of [await flat(f.model), await flat(f.model, r.shape!)]) {
      expect(fp.area).toBeCloseTo(1500 + (BA + leg) * 30 + (BA + leg) * 50 + 2 * leg * (3 - gy), 3);
    }
    // Without mitres the corner stays open.
    const f2 = edgeFlange(g.model, { id: "f", edge: "ref-bf-side-c", length: 20, ...defaults, mitre: false });
    const r2 = await build([b.step, { id: "g", op: "sheet", pieces: g.pieces }, { id: "f", op: "sheet", pieces: f2.pieces }]);
    expect(r2.props!.volume).toBeCloseTo(plain, 3);
    for (const x of [r, r2]) await e.call("release", { shapes: [x.shape!] });
  }, 120_000);

  it("K-factor tables: FreeCAD's lookup (the first row whose R / T is at least the bend's, then the last), DIN halved", async () => {
    // SheetMetalLookup.py's own examples (thickness 1, so R / T = R).
    const t = { standard: "ansi" as const, rows: [[1, 0.25], [1.1, 0.28], [3, 0.33], [5, 0.42], [7, 0.5]] as [number, number][] };
    expect([0.1, 0.99, 1, 1.01, 1.09, 1.2, 2.5, 4, 40, 1000].map((r) => kFactorFrom(t, r, 1))).toEqual([0.25, 0.25, 0.25, 0.28, 0.28, 0.33, 0.33, 0.42, 0.5, 0.5]);
    expect(kFactorFrom({ ...t, standard: "din" }, 4, 1)).toBeCloseTo(0.21, 12);
    const T = 2, R = 2;
    const b = base("bf", rect("plate", [0, 0], [50, 30]), { thickness: T, radius: R, kFactor: 0.4, kFactorTable: { standard: "ansi", rows: [[1, 0.3], [2, 0.42]] } });
    const f = edgeFlange(b.model, { id: "fl", edge: "ref-bf-side-b", length: 20, ...defaults });
    const g = edgeFlange(f.model, { id: "g2", edge: "ref-fl-side-tip", length: 10, ...defaults, radius: 3 });
    const h = edgeFlange(g.model, { id: "g3", edge: "ref-g2-side-tip", length: 10, ...defaults, kFactor: 0.5 });
    expect(h.model.bends.map((x) => x.kFactor)).toEqual([0.3, 0.42, 0.5]); // R/T 1, 1.5, own
    const fp = await flat(f.model);
    expect(fp.size[0]).toBeCloseTo(50 + bendAllowance(90, R, 0.3, T) + 20 - outsideSetback(90, R, T), 6);
  }, 120_000);
});
