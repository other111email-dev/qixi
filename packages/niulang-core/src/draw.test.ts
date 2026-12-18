import { describe, expect, it } from "vitest";
import { cameraRay, checkCandidate, findArrows, projectPoint, readDrawing, recogniseStroke, snapNice } from "./draw.ts";
import { BOX_CASES, boxBody, caseCamera, caseFace, NOISE, renderCase, scoreAnswer, VIEW_SIZE, type DrawCase, type Noise } from "./draw-testset.ts";

const circlePts = (cx: number, cy: number, r: number, n = 40) => Array.from({ length: n + 1 }, (_, i) => [cx + r * Math.cos((i / n) * 2 * Math.PI), cy + r * Math.sin((i / n) * 2 * Math.PI)] as [number, number]);

function run(c: DrawCase, noise: Noise, seed: number) {
  const body = boxBody("blk", c.box!.min, c.box!.max);
  const { plane, centre } = caseFace(body, c.face);
  const cam = caseCamera(c, centre);
  const strokes = renderCase(c, plane, cam, noise, seed);
  return readDrawing({ strokes, camera: cam, size: VIEW_SIZE }, [body]);
}

describe("draw to model: pieces", () => {
  it("rays and projection agree", () => {
    const cam = { position: [100, -80, 60], target: [0, 0, 0], up: [0, 0, 1], fov: 40 };
    const p = projectPoint(cam, VIEW_SIZE, [10, 5, 3])!;
    const r = cameraRay(cam, VIEW_SIZE, p);
    // The point lies on the ray.
    const t = (10 - r.o[0]) / r.d[0];
    expect(r.o[1] + t * r.d[1]).toBeCloseTo(5, 6);
    expect(r.o[2] + t * r.d[2]).toBeCloseTo(3, 6);
  });
  it("recognises circles, rectangles and lines", () => {
    expect(recogniseStroke(circlePts(3, 4, 5), 0)).toMatchObject({ kind: "circle" });
    const c = recogniseStroke(circlePts(3, 4, 5), 0) as { center: number[]; radius: number };
    expect(c.radius).toBeCloseTo(5, 1);
    const rect = [[0, 0], [20, 0], [20, 10], [0, 10], [0, 0.3]].flatMap((p, i, a) => (i ? Array.from({ length: 10 }, (_, k) => [a[i - 1]![0]! + ((p[0]! - a[i - 1]![0]!) * k) / 10, a[i - 1]![1]! + ((p[1]! - a[i - 1]![1]!) * k) / 10] as [number, number]) : []));
    expect(recogniseStroke(rect, 0)).toMatchObject({ kind: "rectangle" });
    const r = recogniseStroke(rect, 0) as { width: number; height: number };
    expect([r.width, r.height].sort((a, b) => a - b)[1]).toBeCloseTo(20, 0);
    expect(recogniseStroke([[0, 0], [5, 0.05], [10, 0]], 0)).toMatchObject({ kind: "line" });
  });
  it("finds arrows drawn in one stroke or two", () => {
    const one = [...Array.from({ length: 10 }, (_, i) => ({ x: 100, y: 300 - 10 * i })), { x: 108, y: 222 }, { x: 100, y: 210 }, { x: 92, y: 222 }];
    expect(findArrows([one])).toEqual([expect.objectContaining({ tip: { x: 100, y: 210 } })]);
    const shaft = Array.from({ length: 10 }, (_, i) => ({ x: 200 + 10 * i, y: 100 }));
    const head = [{ x: 280, y: 92 }, { x: 290, y: 100 }, { x: 280, y: 108 }];
    expect(findArrows([shaft, head])[0]).toMatchObject({ tail: { x: 200, y: 100 }, tip: { x: 290, y: 100 } });
    // A rectangle is not an arrow.
    expect(findArrows([[{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 50, y: 30 }, { x: 0, y: 30 }, { x: 0, y: 1 }]])).toEqual([]);
  });
  it("snaps to round sizes", () => {
    expect(snapNice(5.8)).toBe(6);
    expect(snapNice(2.3)).toBe(2.5);
    expect(snapNice(23.4)).toBe(23);
    expect(snapNice(57)).toBe(55);
    expect(snapNice(-4.9)).toBe(-5);
  });
});

describe("draw to model: the done cases (no model)", () => {
  it("a rectangle on the top face + an arrow out → a boss with inferred numbers", () => {
    const a = run(BOX_CASES[0]!, NOISE.clean, 1);
    expect(a.face?.name).toBe("Top face");
    const r = a.readings[0]!;
    expect(r.op).toBe("pad");
    expect(r.feature).toMatchObject({ feature: "pad", length: 6 });
    expect(r.inferred).toContain("length");
    expect(r.values.find((v) => v.name === "r1.width")).toMatchObject({ value: 20, inferred: true });
    expect(r.checks.every((c) => c.ok)).toBe(true);
    // The sketch says what it inferred, as v2 constraints from snapping.
    const sk = (r.feature as { sketch: { constraints: { type: string; source?: string }[] } }).sketch;
    expect(sk.constraints.some((c) => c.type === "horizontal" && c.source === "snap")).toBe(true);
    expect(a.text).toMatch(/Reading 1: Pad 20 × 10 mm rectangle 6 mm out of Top face/);
  });
  it("a circle + an arrow in → a hole through, a blind pocket second", () => {
    const a = run(BOX_CASES[1]!, NOISE.rough, 2);
    expect(a.face?.thickness).toBeCloseTo(8, 3);
    expect(a.readings[0]!.feature).toMatchObject({ feature: "pocket", type: "through-all" });
    expect(a.readings[1]!.feature).toMatchObject({ feature: "pocket", type: "length" });
  });
  it("a bare face + an arrow → push/pull of the face (direct edit)", () => {
    const a = run(BOX_CASES.find((c) => c.expect.op === "push-pull")!, NOISE.clean, 3);
    expect(a.readings[0]).toMatchObject({ op: "push-pull", feature: { feature: "direct", op: "push-pull", params: { distance: 5 } } });
  });
  it("strokes without an arrow are only read, nothing proposed", () => {
    const c = { ...BOX_CASES[0]! };
    const body = boxBody("blk", c.box!.min, c.box!.max);
    const { plane, centre } = caseFace(body, c.face);
    const cam = caseCamera(c, centre);
    const strokes = renderCase(c, plane, cam, NOISE.clean, 1).slice(0, 1);
    const a = readDrawing({ strokes, camera: cam, size: VIEW_SIZE }, [body]);
    expect(a.readings).toEqual([]);
    expect(a.notes.join(" ")).toMatch(/no arrow yet/);
  });
  it("an arrow along the face is a direction, not a failed pad (Niulang D0097)", () => {
    const body = boxBody("blk", [-40, -25, 0], [40, 25, 8]);
    const cam = { position: [0, -120, 140], target: [0, 0, 8], up: [0, 0, 1], fov: 40 };
    const px = (x: number, y: number, z = 8) => projectPoint(cam, VIEW_SIZE, [x, y, z])!;
    const run3 = (...pts: [number, number, number?][]) => pts.map(([x, y, z]) => px(x, y, z));
    const along = (from: number, to: number, y: number) => Array.from({ length: 12 }, (_, i) => from + ((to - from) * i) / 11).map((x) => [x, y] as [number, number]);
    // A single arrow along +X on the top face, head in the stroke.
    const single = readDrawing({ strokes: [[...run3(...along(-20, 20, 0)), ...run3([16, 4], [20, 0], [16, -4])]], camera: cam, size: VIEW_SIZE }, [body]);
    expect(single.readings).toEqual([]);
    expect(single.notes).toEqual([]);
    expect(single.directions).toEqual([expect.objectContaining({ double: false, through: false, world: [1, 0, 0], words: "an arrow along Top face, toward +X" })]);
    expect(single.text).toMatch(/Direction: an arrow along Top face, toward \+X\./);
    expect(single.text).not.toMatch(/Note:/);
    // A double arrow along X, heads apart: a direction both ways. (Along Y it would run up the screen as the
    // normal does from this camera; the reader then can't tell along from through, as with any screen arrow.)
    const double = readDrawing({ strokes: [run3(...along(-15, 15, 10)), run3([11, 14], [15, 10], [11, 6]), run3([-11, 14], [-15, 10], [-11, 6])], camera: cam, size: VIEW_SIZE }, [body]);
    expect(double.directions).toEqual([expect.objectContaining({ double: true, through: false, words: "a double arrow along Top face, along X (both ways)" })]);
    // A double arrow out of the face: through the part, along its normal, never a pad.
    const through = readDrawing({ strokes: [run3([0, 0, 8], [0, 0, 12], [0, 0, 16], [0, 0, 20], [0, 0, 24], [0, 0, 28]), run3([-3, 0, 25], [0, 0, 28], [3, 0, 25]), run3([-3, 0, 11], [0, 0, 8], [3, 0, 11])], camera: cam, size: VIEW_SIZE }, [body]);
    expect(through.readings).toEqual([]);
    expect(through.directions?.[0]).toMatchObject({ double: true, through: true, words: "a double arrow through Top face, along Z (both ways)" });
  });
  it("lists what it couldn't use in one short note", () => {
    const body = boxBody("blk", [-40, -25, 0], [40, 25, 8]);
    const cam = { position: [0, -120, 140], target: [0, 0, 8], up: [0, 0, 1], fov: 40 };
    const px = (x: number, y: number) => projectPoint(cam, VIEW_SIZE, [x, y, 8])!;
    // An open wavy line and an arrow pointing up out of the face from it.
    const wave = Array.from({ length: 20 }, (_, i) => px(-30 + i * 2, 10 + 4 * Math.sin(i / 2)));
    const arrow = [px(0, -5), projectPoint(cam, VIEW_SIZE, [0, -5, 18])!, projectPoint(cam, VIEW_SIZE, [-2, -5, 15])!, projectPoint(cam, VIEW_SIZE, [0, -5, 18])!, projectPoint(cam, VIEW_SIZE, [2, -5, 15])!];
    const a = readDrawing({ strokes: [wave, arrow], camera: cam, size: VIEW_SIZE }, [body]);
    expect(a.notes).toHaveLength(1);
    expect(a.notes[0]).toMatch(/^not used: stroke 1 \(.*\), not a closed outline$/);
  });
  it("checks an agent's candidates against the strokes", () => {
    const a = run(BOX_CASES[0]!, NOISE.rough, 1);
    const good = a.readings[0]!.feature;
    expect(checkCandidate(a, good).ok).toBe(true);
    const wrongWay = { ...(good as object), feature: "pocket", type: "length", length: 6 } as typeof good;
    expect(checkCandidate(a, wrongWay)).toMatchObject({ ok: false });
    const tooBig = JSON.parse(JSON.stringify(good));
    for (const e of tooBig.sketch.elements) { e.from = [e.from[0] * 3, e.from[1] * 3]; e.to = [e.to[0] * 3, e.to[1] * 3]; }
    expect(checkCandidate(a, tooBig).checks.find((c) => c.name === "matches strokes")?.ok).toBe(false);
  });
});

describe("draw to model: the scored test set (no model)", () => {
  // Top-1 and top-3 over every case × noise level × 5 seeds. The design note (apps/niulang/docs/design/draw-to-model.md)
  // records the first scores; this test holds the floor so a change that reads worse fails.
  const levels = ["clean", "rough", "sloppy"] as const;
  const table: Record<string, { top1: number; top3: number; n: number }> = {};
  for (const lv of levels) {
    let top1 = 0, top3 = 0, n = 0;
    for (const c of BOX_CASES) for (let seed = 1; seed <= 5; seed++) {
      const rank = scoreAnswer(run(c, NOISE[lv], seed * 101 + c.name.length), c.expect);
      n++;
      if (rank === 1) top1++;
      if (rank >= 1) top3++;
    }
    table[lv] = { top1, top3, n };
  }
  // The scores are in the test's name, so a run prints them (portable code has no console).
  it(`scores (no model): ${levels.map((l) => `${l} top-1 ${table[l]!.top1}/${table[l]!.n}, top-3 ${table[l]!.top3}/${table[l]!.n}`).join("; ")}`, () => expect(table.clean!.n).toBe(BOX_CASES.length * 5));
  it("reads every clean drawing right first", () => expect(table.clean!.top1).toBe(table.clean!.n));
  it("reads rough drawings right in the top three", () => expect(table.rough!.top3 / table.rough!.n).toBeGreaterThanOrEqual(0.9));
  it("reads most sloppy drawings right in the top three", () => expect(table.sloppy!.top3 / table.sloppy!.n).toBeGreaterThanOrEqual(0.55));
});
