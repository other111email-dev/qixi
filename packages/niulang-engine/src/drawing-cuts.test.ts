/**
 * The engine's `hlr` with `cuts` (Niulang 0245): a section and a broken-out section of a plate with a hole and a boss,
 * against areas worked out by hand, on both workers (the native one when it is built): the same answers, line by line.
 */
import type { Engine, HlrParams, HlrResult } from "@niulang/core";
import { parseSketch, rectangleSketch, VIEW_DIRS } from "@niulang/core";
import { JobRunner } from "@zhinu/server/jobs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { nativeWorkerPath, routedEngine, wasmEngine } from "./index.ts";
import { compareAnswers } from "./test-engine.ts";

type V = [number, number, number];
const top = { origin: [0, 0, 10] as V, normal: [0, 0, 1] as V, xDir: [1, 0, 0] as V };
/** 40 × 30 × 10, a Ø8 hole through at (10, 15), a Ø12 boss 6 high at (28, 15). */
const plate = [
  { id: "p", op: "pad" as const, sketch: rectangleSketch({ id: "plate", width: 40, height: 30, at: [0, 0] }), length: 10 },
  { id: "h", op: "pocket" as const, sketch: parseSketch({ id: "hole", plane: top, elements: [{ id: "o", type: "circle", center: [10, 15], radius: 4 }] }), length: 0, type: "through-all" as const },
  { id: "b", op: "pad" as const, sketch: parseSketch({ id: "boss", plane: top, elements: [{ id: "o", type: "circle", center: [28, 15], radius: 6 }] }), length: 6 },
];
const F = VIEW_DIRS.front, T = VIEW_DIRS.top;
const VIEWS: HlrParams["views"] = [
  { id: "mid", ...F, cuts: [{ origin: [0, 15, 0], normal: F.dir }] },
  { id: "none", ...F, cuts: [{ origin: [0, 100, 0], normal: F.dir }] }, // everything is on the eye's side
  { id: "miss", ...F, cuts: [{ origin: [0, -5, 0], normal: F.dir }] }, // the plane is in front of the part
  { id: "out", ...T, cuts: [{ origin: [0, 0, 4], normal: T.dir, inside: [[2, 8], [18, 8], [18, 22], [2, 22]] }] },
  // A deeper cut over an earlier one takes its face away too.
  { id: "two", ...T, cuts: [{ origin: [0, 0, 6], normal: T.dir, inside: [[20, 2], [38, 2], [38, 8], [20, 8]] }, { origin: [0, 0, 3], normal: T.dir, inside: [[20, 2], [29, 2], [29, 8], [20, 8]] }] },
];

describe.each([["WebAssembly", false], ["native", true]] as const)("cuts on the %s engine", (_n, native) => {
  const run = !native || !!nativeWorkerPath();
  const runner = new JobRunner();
  let e: Engine, w: Engine | undefined;
  beforeAll(() => {
    if (!run) return;
    e = native ? routedEngine({ runner, name: "engine:cuts-w", nativeName: "engine:cuts-n", mode: "native" }) : wasmEngine({ runner, name: "engine:cuts" });
    if (native) w = wasmEngine({ runner, name: "engine:cuts-ref" });
  });
  afterAll(() => { e?.close(); w?.close(); });

  it.skipIf(!run)("a section and broken-out sections: the material cut, what is left to see", async () => {
    const ask = async (x: Engine): Promise<HlrResult> => {
      const shape = (await x.call("build", { steps: plate })).shape!;
      return x.call("hlr", { shapes: [shape], views: VIEWS, hidden: true });
    };
    const r = await ask(e);
    const v = Object.fromEntries(r.views.map((x) => [x.id, x]));
    const area = (id: string) => v[id]!.faces!.reduce((s, f) => s + f.area, 0);
    // Through both axes: 40 × 10 less the hole's 8 × 10, and the boss's 12 × 6.
    expect(area("mid")).toBeCloseTo(400 - 80 + 72, 3);
    expect(v.mid!.box).toEqual([[0, 0], [40, 16]]);
    // The front half is gone, so the hole's two sides are seen, not hidden.
    expect(v.mid!.lines.filter((l) => l.visible && l.pts.length === 2 && l.pts.every((p) => Math.abs(p[0] - 6) < 1e-6 || Math.abs(p[0] - 14) < 1e-6)).length).toBeGreaterThanOrEqual(2);
    expect(v.none).toEqual({ id: "none", lines: [], box: [[0, 0], [0, 0]], faces: [] });
    expect(area("miss")).toBe(0);
    expect(v.miss!.box).toEqual([[0, 0], [40, 16]]);
    // 16 × 14 less the hole.
    expect(area("out")).toBeCloseTo(16 * 14 - Math.PI * 16, 3);
    // The second cut's 9 × 6 is hatched at its own depth, the first keeps the other 9 × 6.
    expect(v.two!.faces!.map((f) => [f.cut, f.area])).toEqual([[0, 54], [1, 54]]);
    await expect(e.call("hlr", { shapes: [(await e.call("build", { steps: plate })).shape!], views: [{ id: "x", ...T, cuts: [{ origin: [0, 0, 4], normal: T.dir, inside: [[0, 0], [1, 1]] }] }] })).rejects.toThrow("at least three points");
    if (w) expect(compareAnswers(await ask(w), r).diffs).toEqual([]);
  }, 120_000);

  it.skipIf(!run)("awkward parts: a cut along a face, over a pocket's floor, two cuts at one depth, thin walls, several bodies", async () => {
    // A 40 × 30 × 10 plate with a 10 × 10 pocket down to z 4 at (5, 5); a tube Ø20 / Ø19.6 of 30 at (80, 0); a block on the plate's top.
    const steps = [plate[0]!, { id: "k", op: "pocket" as const, sketch: rectangleSketch({ id: "k", width: 10, height: 10, at: [5, 5], plane: top }), length: 6 }];
    const flat = { origin: [0, 0, 0] as V, normal: [0, 0, 1] as V, xDir: [1, 0, 0] as V };
    const tube = [
      { id: "o", op: "pad" as const, sketch: parseSketch({ id: "o", plane: flat, elements: [{ id: "o", type: "circle", center: [80, 0], radius: 10 }] }), length: 30 },
      { id: "i", op: "pocket" as const, sketch: parseSketch({ id: "i", plane: { ...flat, origin: [0, 0, 30] }, elements: [{ id: "o", type: "circle", center: [80, 0], radius: 9.8 }] }), length: 0, type: "through-all" as const },
    ];
    const block = [{ id: "b", op: "pad" as const, sketch: rectangleSketch({ id: "b", width: 5, height: 5, at: [30, 20], plane: top }), length: 5 }];
    const sq = (x: number, y: number, w: number, h: number): [number, number][] => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
    const views: HlrParams["views"] = [
      { id: "front-face", ...F, cuts: [{ origin: [0, 0, 0], normal: F.dir }] },
      { id: "back-face", ...F, cuts: [{ origin: [0, 30, 0], normal: F.dir }] },
      { id: "pocket-wall", ...F, cuts: [{ origin: [0, 5, 0], normal: F.dir }] },
      { id: "floor", ...T, cuts: [{ origin: [0, 0, 4], normal: T.dir, inside: sq(2, 2, 20, 20) }] },
      { id: "same-depth", ...T, cuts: [{ origin: [0, 0, 6], normal: T.dir, inside: sq(20, 2, 10, 10) }, { origin: [0, 0, 6], normal: T.dir, inside: sq(25, 2, 10, 10) }] },
      { id: "shallower-after", ...T, cuts: [{ origin: [0, 0, 3], normal: T.dir, inside: sq(20, 2, 10, 10) }, { origin: [0, 0, 6], normal: T.dir, inside: sq(25, 2, 10, 10) }] },
      { id: "tube", ...F, cuts: [{ origin: [0, 0, 0], normal: F.dir }] },
      { id: "between", ...T, cuts: [{ origin: [0, 0, 10], normal: T.dir }] },
    ];
    const ask = async (x: Engine): Promise<HlrResult> => {
      const shapes = [];
      for (const s of [steps, tube, block]) shapes.push((await x.call("build", { steps: s })).shape!);
      const one = await x.call("hlr", { shapes: [shapes[0]!], views: views.slice(0, 6), hidden: true });
      const all = await x.call("hlr", { shapes, views: views.slice(6), hidden: true });
      return { ...one, views: [...one.views, ...all.views] };
    };
    const r = await ask(e), v = Object.fromEntries(r.views.map((x) => [x.id, x]));
    const area = (id: string, shape?: number) => v[id]!.faces!.filter((f) => shape === undefined || f.shape === shape).reduce((s, f) => s + f.area, 0);
    // The plane lies on the part's own face: it goes through no material, on whichever side the part is.
    expect(area("front-face")).toBe(0);
    expect(v["front-face"]!.box).toEqual([[0, 0], [40, 10]]);
    expect(v["back-face"]).toMatchObject({ lines: [], faces: [] });
    // Along the pocket's wall: the pocket is behind it, the material before it is gone; the wall itself isn't cut.
    expect(area("pocket-wall")).toBeCloseTo(40 * 10 - 10 * 6, 3);
    // Down to the pocket's floor: the floor was there before, only what is round it is cut.
    expect(area("floor")).toBeCloseTo(20 * 20 - 10 * 10, 3);
    expect(area("same-depth")).toBeCloseTo(15 * 10, 3); // together, no part of it twice or missing
    expect(area("shallower-after")).toBeCloseTo(10 * 10 + 5 * 10, 3);
    // Three bodies: the tube's two thin walls (and the plate and block behind the plane uncut).
    expect(area("tube", 1)).toBeCloseTo(2 * 0.2 * 30, 3);
    expect(area("tube")).toBeCloseTo(2 * 0.2 * 30, 3);
    // On the plate's top, where the block stands on it: only the tube is cut there, the block is gone, the plate whole.
    expect(area("between", 1)).toBeCloseTo(Math.PI * (100 - 9.8 * 9.8), 2);
    expect(area("between")).toBeCloseTo(Math.PI * (100 - 9.8 * 9.8), 2);
    if (w) expect(compareAnswers(await ask(w), r).diffs).toEqual([]);
  }, 120_000);
});
