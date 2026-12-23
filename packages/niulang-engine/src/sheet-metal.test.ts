/**
 * Sheet metal in the engine (batch 21 item G, Niulang D0184–D0187): an L-bracket (a plate and an edge flange) and a
 * U-channel (an open sketch with two bends), built and unfolded. Volumes against the panels' and bends' formulas; flat
 * lengths against the bend allowance formula BA = θ·(R + K·T) and, the other way round, against the outside / inside
 * dimensions less the bend deductions.
 */
import { type BuildStep, type Engine, baseFlange, bendAllowance, edgeFlange, flatDxf, flatPieces, outsideSetback, readDxf, type SheetModel } from "@niulang/core";
import { JobRunner } from "@zhinu/server/jobs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testEngine } from "./test-engine.ts";
import { base, flange, type P, polyline, rect } from "./test-sheet.ts";

describe("batch 21 item G: sheet metal (engine)", () => {
  const runner = new JobRunner();
  let e: Engine;
  beforeAll(() => {
    e = testEngine({ runner, name: "engine:sheet-metal" });
  });
  afterAll(() => e.close());
  const build = async (steps: BuildStep[]) => {
    const r = await e.call("build", { steps });
    if (process.env.SHEET_DEBUG && r.unnamed) {
      const m = await e.call("tessellate", { shape: r.shape! });
      void m;
      console.log(JSON.stringify(r.names.map((n) => [n.ref, n.faces.map((f) => [f.surface, +f.area.toFixed(3), f.centroid.map((x) => +x.toFixed(2)), f.normal])])));
    }
    expect(r.steps.map((s) => `${s.feature}:${s.status}${s.error ? ` ${s.error}` : ""}`)).toEqual(steps.map((s) => `${s.id}:ok`));
    expect(r.unnamed).toBe(0);
    return r;
  };
  const flat = (m: SheetModel) => {
    const p = flatPieces(m);
    return e.call("flatPattern", { add: p.add, cut: p.cut }).then((r) => ({ ...r, bends: p.bends, size: [r.bbox[1][0] - r.bbox[0][0], r.bbox[1][1] - r.bbox[0][1]] as P }));
  };

  it("an L-bracket: a 50 × 30 × 2 plate, a 20 mm flange (to the outside corner) up from its x = 50 side, R 2, K 0.4", async () => {
    const T = 2, R = 2, K = 0.4;
    const b = base("bf", rect("plate", [0, 0], [50, 30]), { thickness: T, radius: R, kFactor: K });
    const f = flange(b.model, "fl", { edge: "ref-bf-side-b", length: 20 });
    const r = await build([b.step, f.step]);
    const leg = 20 - outsideSetback(90, R, T); // 16
    expect(leg).toBeCloseTo(16, 9);
    expect(r.props!.volume).toBeCloseTo(50 * 30 * T + (Math.PI / 4) * ((R + T) ** 2 - R ** 2) * 30 + leg * 30 * T, 4);
    // Material outside: the plate keeps its 50 mm; the flange's outside face is R + T beyond it, its tip 20 up.
    expect(r.props!.bbox[0].map((x) => +x.toFixed(6) + 0)).toEqual([0, 0, 0]);
    expect(r.props!.bbox[1].map((x) => +x.toFixed(6))).toEqual([54, 30, 20]);
    for (const n of ["a", "b", "tip", "left", "right", "bend-in", "bend-out"]) expect(r.names.some((x) => x.ref === `ref-fl-side-${n}`), n).toBe(true);
    expect(r.names.find((x) => x.ref === "ref-fl-side-bend-in")?.geometry).toMatchObject({ type: "axis", radius: R });
    expect(r.names.find((x) => x.ref === "ref-fl-side-tip")?.geometry).toMatchObject({ type: "plane", normal: [0, 0, 1] });

    const fp = await flat(f.model);
    const BA = bendAllowance(90, R, K, T);
    expect(BA).toBeCloseTo((Math.PI / 2) * (R + K * T), 12);
    expect(fp.size[0]).toBeCloseTo(50 + BA + leg, 6); // 70.398…
    // The same from the outside dimensions: 54 + 20 less the bend deduction 2·OSSB − BA.
    expect(fp.size[0]).toBeCloseTo(54 + 20 - (2 * outsideSetback(90, R, T) - BA), 6);
    expect(fp.size[1]).toBeCloseTo(30, 6);
    expect(fp.area).toBeCloseTo((50 + BA + leg) * 30, 4);
    expect(fp.wires.length).toBe(1);
    expect(fp.bends).toHaveLength(1);
    expect(fp.bends[0]).toMatchObject({ angle: 90, radius: R, up: true, kFactor: K });
    // The DXF reads back: its outline's lines, the bend line on THIN.
    const dxf = flatDxf(fp.wires, fp.bends, "test");
    const back = readDxf(dxf);
    expect(back.version).toBe("AC1009");
    expect(back.entities.some((x) => x.layer === "THIN" && x.type === "LINE")).toBe(true);
    expect(back.entities.some((x) => x.layer === "TEXT" && /^UP 90.+ R2$/.test(x.codes[1]?.[0] ?? ""))).toBe(true);
    const xs = back.entities.filter((x) => x.layer === "VISIBLE" && x.type === "LINE").flatMap((x) => [Number(x.codes[10]![0]), Number(x.codes[11]![0])]);
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(50 + BA + leg, 3);
  }, 120_000);

  it("a U-channel from an open sketch: 40, 60, 40 mm lines (inside sizes), 30 mm long, T 2, R 1, K 0.4", async () => {
    const T = 2, R = 1, K = 0.4;
    // The first line runs down x = 0: the wall's thickness goes to −x, outside the U; both corners bend towards the inside.
    const b = base("ch", polyline("u", [[0, 40], [0, 0], [60, 0], [60, 40]]), { thickness: T, radius: R, kFactor: K, length: 30 });
    const r = await build([b.step]);
    const isb = Math.tan(Math.PI / 4) * R; // inside setback (the sketch is on the inside faces)
    const legs = [40 - isb, 60 - 2 * isb, 40 - isb];
    expect(r.props!.volume).toBeCloseTo(legs.reduce((s, x) => s + x, 0) * 30 * T + 2 * (Math.PI / 4) * ((R + T) ** 2 - R ** 2) * 30, 4);
    expect(r.props!.bbox[0].map((x) => +x.toFixed(6) + 0)).toEqual([-2, -2, 0]);
    expect(r.props!.bbox[1].map((x) => +x.toFixed(6))).toEqual([62, 40, 30]);
    expect(b.model.bends.map((x) => x.up)).toEqual([false, false]);
    const fp = await flat(b.model);
    const BA = bendAllowance(90, R, K, T);
    expect(fp.size[0]).toBeCloseTo(legs[0]! + legs[1]! + legs[2]! + 2 * BA, 6); // 141.655…
    // From the inside dimensions: 40 + 60 + 40 less two inside deductions (2·ISB − BA each).
    expect(fp.size[0]).toBeCloseTo(140 - 2 * (2 * isb - BA), 6);
    expect(fp.size[1]).toBeCloseTo(30, 6);
    expect(fp.bends).toHaveLength(2);
    // Its free ends take flanges; a cap (across the bends) says it can't yet.
    expect(() => edgeFlange(b.model, { id: "x", edge: "ref-ch-side-cap0", length: 10, lengthSpec: "outer", angle: 90, up: true, gap1: 0, gap2: 0, relief: "rect" })).toThrow(/across a bend/);
    const lip = flange(b.model, "lip", { edge: "ref-ch-side-free1", length: 8, up: false });
    const r2 = await build([b.step, lip.step]);
    expect(r2.props!.volume).toBeGreaterThan(r.props!.volume);
    const fp2 = await flat(lip.model);
    expect(fp2.size[0]).toBeCloseTo(fp.size[0] + BA + 8 - outsideSetback(90, R, T), 6);
  }, 120_000);

  it("a flange short of the edge's ends: square reliefs cut beside the bend, in the solid and the flat pattern", async () => {
    const T = 2, R = 2, K = 0.4;
    const b = base("bf", rect("plate", [0, 0], [50, 30]), { thickness: T, radius: R, kFactor: K });
    const f = flange(b.model, "fl", { edge: "ref-bf-side-b", length: 20, gap1: 5, gap2: 5 });
    const r = await build([b.step, f.step]);
    const rw = T, rd = R + T;
    const leg = 16;
    expect(r.props!.volume).toBeCloseTo(50 * 30 * T - 2 * rw * rd * T + (Math.PI / 4) * ((R + T) ** 2 - R ** 2) * 20 + leg * 20 * T, 4);
    expect(r.names.some((x) => x.ref === "ref-fl-side-relief")).toBe(true);
    const fp = await flat(f.model);
    const BA = bendAllowance(90, R, K, T);
    expect(fp.area).toBeCloseTo(50 * 30 - 2 * rw * rd + (BA + leg) * 20, 4);
    expect(fp.size[0]).toBeCloseTo(50 + BA + leg, 6);
    // Round reliefs: half a circle at the end, less area.
    const g = flange(b.model, "fl", { edge: "ref-bf-side-b", length: 20, gap1: 5, gap2: 5, relief: "round" });
    const fr = await flat(g.model);
    expect(fr.area).toBeCloseTo(50 * 30 - 2 * (rw * (rd - rw / 2) + (Math.PI * (rw / 2) ** 2) / 2) + (BA + leg) * 20, 3);
    await build([b.step, g.step]);
  }, 120_000);

  it("says in words what it can't do", () => {
    const b = base("bf", rect("plate", [0, 0], [50, 30]));
    expect(() => edgeFlange(b.model, { id: "x", edge: "ref-bf-side-b", length: 3, lengthSpec: "outer", angle: 90, up: true, gap1: 0, gap2: 0, relief: "rect" })).toThrow(/too short for a 2 mm bend/);
    expect(() => edgeFlange(b.model, { id: "x", edge: "ref-bf-end", length: 10, lengthSpec: "outer", angle: 90, up: true, gap1: 0, gap2: 0, relief: "rect" })).toThrow(/isn't a straight edge/);
    expect(() => edgeFlange(b.model, { id: "x", edge: "ref-bf-side-b", length: 10, lengthSpec: "outer", angle: 180, up: true, gap1: 0, gap2: 0, relief: "rect" })).toThrow(/between 0° and 180°/);
    expect(() => baseFlange({ id: "y", thickness: 2, radius: 1, kFactor: 0.4, length: 10, midplane: false, reversed: false, flip: false }, polyline("z", [[0, 0], [10, 0], [20, 0]]))).toThrow(/in line/);
  });
});
