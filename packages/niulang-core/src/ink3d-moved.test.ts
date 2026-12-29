/**
 * Ink drawn on a part that is moved for show (a joint driven, a walkthrough, a run; batch 52): kept where the assembly
 * has the part, whatever way it was turned, with a named face or none. A made-up arm and base, no STEP, no model.
 */
import { describe, expect, it } from "vitest";
import type { StepMesh } from "./faces.ts";
import type { Transform, Vec3 } from "./format.ts";
import { type DrawCamera, projectPoint } from "./draw.ts";
import { applyPoint, inverse } from "./geom.ts";
import { embedStroke, embedText, type InkBody } from "./ink3d.ts";
import { dragInk } from "./ink3d-drag.ts";
import { followWorld, readMoved, showMoved } from "./ink3d-anchor.ts";

const SIZE: [number, number] = [800, 600];
const CAM: DrawCamera = { position: [10, -40, 120], target: [10, 0, 0], up: [0, 0, 1], fov: 40 };
const deg = Math.PI / 180;
const turn = (axis: Vec3, a: number, translate: Vec3 = [0, 0, 0]): Transform => ({ translate, rotate: [axis[0] * Math.sin(a / 2), axis[1] * Math.sin(a / 2), axis[2] * Math.sin(a / 2), Math.cos(a / 2)] });

/** A box from `lo` to `hi` with its six faces (0: top), its corners put where `t` has them. */
function box(id: string, lo: Vec3, hi: Vec3, t: Transform | undefined, refs: boolean): InkBody {
  const c = (x: number, y: number, z: number): Vec3 => [x ? hi[0] : lo[0], y ? hi[1] : lo[1], z ? hi[2] : lo[2]];
  const quads: Vec3[][] = [
    [c(0, 0, 1), c(1, 0, 1), c(1, 1, 1), c(0, 1, 1)], [c(0, 1, 0), c(1, 1, 0), c(1, 0, 0), c(0, 0, 0)],
    [c(0, 0, 0), c(1, 0, 0), c(1, 0, 1), c(0, 0, 1)], [c(1, 0, 0), c(1, 1, 0), c(1, 1, 1), c(1, 0, 1)],
    [c(1, 1, 0), c(0, 1, 0), c(0, 1, 1), c(1, 1, 1)], [c(0, 1, 0), c(0, 0, 0), c(0, 0, 1), c(0, 1, 1)],
  ];
  const pos = quads.flat().flatMap((p) => (t ? applyPoint(t, p) : p));
  const mesh: StepMesh = { attributes: { position: { array: pos } }, index: { array: quads.flatMap((_, i) => [0, 1, 2, 0, 2, 3].map((k) => 4 * i + k)) }, brep_faces: quads.map((_, i) => ({ first: 2 * i, last: 2 * i + 1 })) };
  return { id, meshes: [mesh], ...(refs ? { refOfFace: new Map([[0, { id: `${id}-top`, name: "Top" }]]) } : {}) };
}
const arm = (t?: Transform, refs = false) => box("arm", [0, -5, 0], [40, 5, 5], t, refs);
/** A square wheel's block about its axis: its top's centre stays where it is while it turns. */
const wheel = (t?: Transform) => box("arm", [-20, -20, 0], [20, 20, 5], t, false);
const dist = (a: readonly number[], b: readonly number[]) => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!);
/** A wavy line on the part's top (its own places), and the same on screen where `t` has the part. */
const own: Vec3[] = Array.from({ length: 24 }, (_, i) => [28 + i * 0.4, 2 * Math.sin(i / 4), 5]);
const px = (p: Vec3) => projectPoint(CAM, SIZE, p)!;
const read = (t: Transform, bodies: InkBody[], path = own) => embedStroke("s", path.map((p) => px(applyPoint(t, p))), CAM, SIZE, bodies);
const back = (t: Transform) => new Map([["arm", inverse(t)]]);

describe("ink drawn on a part moved for show", () => {
  const cases: [string, Transform, boolean][] = [
    ["turned 60° about the face's own normal", turn([0, 0, 1], 60 * deg), false],
    ["the same, on a named face", turn([0, 0, 1], 60 * deg), true],
    ["tilted 20°, on a named face", turn([0, 1, 0], -20 * deg), true],
    ["tilted 20°, on a face with no name", turn([0, 1, 0], -20 * deg), false],
    ["turned and moved away", turn([0, 0, 1], -35 * deg, [6, 9, 12]), false],
  ];
  it.each(cases)("%s: it is kept where it was drawn on the part, and nothing is left to follow", (_, t, refs) => {
    const w = read(t, [arm(t, refs)]);
    expect(w.kind).toBe("surface");
    const kept = readMoved(w, [arm(t, refs)], [arm(undefined, refs)], back(t));
    for (const [i, p] of kept.points.entries()) expect(dist(p, own[i]!)).toBeLessThan(0.02);
    expect(kept.lost).toBeUndefined();
    expect(kept.words).toContain("from (28, 0, 5)");
    expect(followWorld(kept, [arm(undefined, refs)])).toMatchObject({ changed: false, world: { points: kept.points } });
    // Drawn with the part again, it is where the pen was.
    const seen = showMoved(kept, new Map([["arm", t]]));
    for (const [i, p] of seen.points.entries()) expect(dist(p, applyPoint(t, own[i]!))).toBeLessThan(0.02);
  });
  it("a face centred on the axis it turns about", () => {
    const t = turn([0, 0, 1], 60 * deg), path: Vec3[] = own.map((p) => [p[0] - 24, p[1], 5]);
    const kept = readMoved(read(t, [wheel(t)], path), [wheel(t)], [wheel()], back(t));
    for (const [i, p] of kept.points.entries()) expect(dist(p, path[i]!)).toBeLessThan(0.02);
  });
  it("a text turns with the part too", () => {
    const t = turn([0, 0, 1], 60 * deg), at = px(applyPoint(t, [20, 0, 5]));
    const w = embedText("t", at, { w: 6, h: 6, centre: true }, CAM, SIZE, [arm(t)]);
    const kept = readMoved(w, [arm(t)], [arm()], back(t));
    expect(dist(kept.text!.at, [20, 0, 5])).toBeLessThan(0.02);
    expect(dist(showMoved(kept, new Map([["arm", t]])).text!.right, w.text!.right)).toBeLessThan(0.01);
  });
  it("a stroke over two parts: each point goes with the part it is on", () => {
    const t = turn([0, 0, 1], 30 * deg);
    const base = box("base", [-30, -20, 0], [60, 40, 4.9], undefined, false);
    const path: Vec3[] = Array.from({ length: 30 }, (_, i) => [-10 + i, 0.5 * Math.sin(i), 5]);
    const w = embedStroke("s", path.map(px), CAM, SIZE, [arm(t), base]);
    expect(new Set(w.anchors!.map((a) => a.body))).toEqual(new Set(["arm", "base"]));
    const kept = readMoved(w, [arm(t), base], [arm(), base], back(t));
    for (const [i, p] of kept.points.entries()) {
      const onArm = w.anchors![w.on![i]!]!.body === "arm";
      expect(dist(p, onArm ? applyPoint(inverse(t), w.points[i] as Vec3) : w.points[i]!)).toBeLessThan(0.01);
    }
    const seen = showMoved(kept, new Map([["arm", t]]));
    for (const [i, p] of seen.points.entries()) expect(dist(p, w.points[i]!)).toBeLessThan(0.01);
  });
  it("a note in the air stays where it was drawn", () => {
    const t = turn([0, 0, 1], 60 * deg);
    const w = embedStroke("s", own.map((p) => px([p[0] + 5, p[1] - 30, 5])), CAM, SIZE, [arm(t)]);
    expect(w.kind).toBe("hung");
    expect(readMoved(w, [arm(t)], [arm()], back(t))).toBe(w);
  });
});

describe("a stroke dragged on a part moved for show", () => {
  const t = turn([0, 0, 1], 60 * deg), rest = [arm()];
  const kept = readMoved(read(t, [arm(t)]), [arm(t)], rest, back(t));
  /** Dropped `by` further along the arm, as the camera sees it with the arm at `pose`. */
  const drop = (pose: Transform, by: number, others: InkBody[] = []) => dragInk({ strokes: [{ id: "s", points: own.map((p) => px(applyPoint(pose, [p[0] - by, p[1], p[2]]))) }], camera: CAM, size: SIZE }, kept, [arm(pose), ...others], [...rest, ...others], new Map([["arm", pose]]));
  const on = (w: ReturnType<typeof drop>, pose: Transform, by: number) => { for (const [i, p] of w.points.entries()) expect(dist(p, applyPoint(pose, [own[i]![0] - by, own[i]![1], own[i]![2]]))).toBeLessThan(0.05); expect(w.anchors![0]!.body).toBe("arm"); };
  it("it is on the part where it was dropped", () => on(drop(t, 10), t, 10));
  it("something stands in front: it stays on its part, not on that", () => {
    const lid = box("lid", [-60, -60, 20], [60, 60, 22], undefined, false);
    expect(read(t, [arm(t), lid]).anchors![0]!.body).toBe("lid"); // a new stroke there would be on the lid
    on(drop(t, 10, [lid]), t, 10);
  });
  it("its face is turned away: it slides in the face's plane", () => {
    const over = turn([1, 0, 0], Math.PI);
    on(drop(over, 10), over, 10);
  });
  it("back in the assembly's places it is that much further along the arm", () => {
    const w = readMoved(drop(t, 10), [arm(t)], rest, back(t));
    for (const [i, p] of w.points.entries()) expect(dist(p, [own[i]![0] - 10, own[i]![1], own[i]![2]])).toBeLessThan(0.05);
  });

  // At rest, on a plate well under the arm.
  const base = box("base", [-60, -60, -10], [60, 60, -6], undefined, false);
  const still = read(turn([0, 0, 1], 0), rest);
  const put = (was: typeof still, pts: { x: number; y: number }[], shown: InkBody[], all: InkBody[], moves = new Map<string, Transform>()) => dragInk({ strokes: [{ id: "s", points: pts }], camera: CAM, size: SIZE }, was, shown, all, moves);
  const further = own.map((p): Vec3 => [p[0] - 10, p[1], p[2]]);
  const near = (w: ReturnType<typeof put>, want: Vec3[]) => { expect(w.points).toHaveLength(want.length); for (const [i, p] of w.points.entries()) expect(dist(p, want[i]!)).toBeLessThan(0.05); };
  const bodies = (w: ReturnType<typeof put>) => w.anchors?.map((a) => a.body);

  it("its part hidden: it slides on that part, also where a joint has turned it", () => {
    const w = put(still, further.map(px), [base], [...rest, base]);
    near(w, further);
    expect(bodies(w)).toEqual(["arm"]);
    const at = further.map((p) => applyPoint(t, p));
    const turned = put(kept, at.map(px), [base], [...rest, base], new Map([["arm", t]]));
    near(turned, at);
    near(readMoved(turned, [arm(t), base], [...rest, base], back(t)), further);
  });
  it("its part deleted: it is read against what is shown", () => {
    const w = put(still, further.map(px), [base], [base]);
    expect(w.kind).toBe("surface");
    expect(bodies(w)).toEqual(["base"]);
  });
  it("dragged onto another part with nothing moved or hidden, it is that part's; beside every part, it stays its own", () => {
    const side = own.map((p): Vec3 => [p[0] - 20, p[1] + 30, -6]);
    const w = put(still, side.map(px), [...rest, base], [...rest, base]);
    near(w, side);
    expect(bodies(w)).toEqual(["base"]);
    const small = box("base", [-60, -60, -10], [60, -40, -6], undefined, false);
    const off = own.map((p): Vec3 => [p[0], p[1] + 25, 5]);
    const beside = put(still, off.map(px), [...rest, small], [...rest, small]);
    near(beside, off);
    expect(bodies(beside)).toEqual(["arm"]);
    // Its own part moved for show: on the plate it is still the arm's.
    const m = new Map([["arm", t]]);
    expect(bodies(put(kept, side.map(px), [arm(t), base], [...rest, base], m))).toEqual(["arm"]);
  });
  it("dropped on its part where another covers it, and where it was covered before: it stays its own", () => {
    const lid = box("lid", [-60, -60, 20], [23, 60, 22], undefined, false), all = [...rest, lid];
    const there = own.map((p): Vec3 => [p[0] - 20, p[1], p[2]]);
    expect(bodies(put(still, there.map(px), all, all))).toEqual(["arm"]);
    const under = put(still, there.map(px), rest, rest);
    near(under, there);
    expect(bodies(put(under, further.map(px), all, all))).toEqual(["arm"]);
  });
  it("a straight stroke over two parts, one of them turned: each point slides on its own part, and it stays what it was", () => {
    const plate = box("base", [-60, -60, -10], [60, 60, 4.9], undefined, false), pose = turn([1, 0, 0], Math.PI, [0, 0, 30]);
    const path = Array.from({ length: 40 }, (_, i): Vec3 => [20, -12 + i * 0.6, i > 11 && i < 29 ? 5 : 4.9]);
    const was = embedStroke("s", path.map(px), CAM, SIZE, [...rest, plate]);
    expect(new Set(bodies(was))).toEqual(new Set(["arm", "base"]));
    for (const to of [turn([0, 0, 1], 25 * deg), pose]) {
      const moves = new Map([["arm", to]]), seen = showMoved(was, moves);
      const w = put(was, seen.points.map((p) => px([p[0]! + 2, p[1]!, p[2]!])), [arm(to), plate], [...rest, plate], moves);
      expect(w.kind).toBe("surface");
      expect(w.on).toEqual(was.on);
      near(w, seen.points.map((p): Vec3 => [p[0]! + 2, p[1]!, p[2]!]));
    }
  });
});
