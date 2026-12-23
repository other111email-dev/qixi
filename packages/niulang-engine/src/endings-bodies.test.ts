/**
 * Batch 43 n9 through the engine interface (Niulang 0240): pads and pockets to the next or a chosen face, tapered pads,
 * the whole body moved, turned, scaled and mirrored, planes and axes picked on the body, a pattern of the whole body, a body
 * started as a copy of another, and failures that name the edge or face. By hand here; against FreeCAD in
 * endings-bodies-freecad.test.ts; both engines alike with NIULANG_TEST_ENGINE=twin.
 */
import { type BuildResult, type BuildStep, type Engine, parseSketch, rectangleSketch, type Sketch, type Vec3 } from "@niulang/core";
import { JobRunner } from "@zhinu/server/jobs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testEngine } from "./test-engine.ts";

const xy = (z = 0) => ({ origin: [0, 0, z] as Vec3, normal: [0, 0, 1] as Vec3, xDir: [1, 0, 0] as Vec3 });
const rect = (id: string, x0: number, y0: number, x1: number, y1: number, z = 0): Sketch => rectangleSketch({ id, width: x1 - x0, height: y1 - y0, at: [x0, y0], plane: xy(z) });
const circle = (id: string, x: number, y: number, r: number, z = 0): Sketch => parseSketch({ id, title: id, plane: xy(z), elements: [{ id: "c", type: "circle", center: [x, y], radius: r }] });
const pad = (id: string, sketch: Sketch, length: number, more: object = {}): BuildStep => ({ id, op: "pad", sketch, length, ...more }) as BuildStep;
const box = pad("b", rect("box", 0, 0, 40, 20), 10);
const names = (r: BuildResult) => new Map(r.names.map((n) => [n.ref, n] as const));

describe("ends, tapers and whole bodies (Niulang 0240)", () => {
  const runner = new JobRunner();
  let e: Engine;
  beforeAll(() => { e = testEngine({ runner, name: "engine:endings-bodies" }); });
  afterAll(() => e.close());
  const build = async (...steps: BuildStep[]) => {
    const r = await e.call("build", { steps });
    if (r.shape) await e.call("release", { shapes: [r.shape] });
    return r;
  };
  const ok = async (...steps: BuildStep[]) => {
    const r = await build(...steps);
    expect(r.steps.map((s) => `${s.feature} ${s.status}${s.error ? `: ${s.error}` : ""}`)).toEqual(steps.map((s) => `${s.id} ok`));
    expect(r.props!.valid).toBe(true);
    expect(r.unnamed).toBe(0);
    return r;
  };
  const fails = async (...steps: BuildStep[]) => {
    const r = await build(...steps);
    const last = r.steps.at(-1)!;
    expect(last.status).toBe("failed");
    return { error: last.error!, r };
  };

  it("a pad up to a chosen face: a post under a slanted roof ends on the roof's plane", async () => {
    // A wall 40 high with a wedge on it: its underside slants. A post beside it goes up to that plane.
    const wedge = parseSketch({ id: "w", title: "w", plane: { origin: [0, 0, 0], normal: [0, -1, 0], xDir: [1, 0, 0] }, elements: [
      { id: "l1", type: "line", from: [0, 0], to: [60, 0] }, { id: "l2", type: "line", from: [60, 0], to: [60, 5] }, { id: "l3", type: "line", from: [60, 5], to: [10, 5] },
      { id: "l4", type: "line", from: [10, 5], to: [10, 20] }, { id: "slope", type: "line", from: [10, 20], to: [60, 45] }, { id: "l6", type: "line", from: [60, 45], to: [60, 50] },
      { id: "l7", type: "line", from: [60, 50], to: [0, 50] }, { id: "l8", type: "line", from: [0, 50], to: [0, 0] }] });
    const r = await ok({ id: "c", op: "pad", sketch: wedge, length: 20, reversed: true }, pad("post", rect("post", 30, 5, 40, 15, 5), 0, { type: "up-to-face", upTo: "ref-c-side-slope" }));
    // Under the slope z = 15 + x/2: over x 30..40 its mean height is 32.5, from z = 5.
    expect(r.steps[1]!.delta).toBeCloseTo(100 * 27.5, 5);
    expect(names(r).get("ref-post-side-bottom") ?? names(r).get("ref-post-side-l1") ?? [...names(r).keys()].some((k) => k.startsWith("ref-post-side"))).toBeTruthy();
  }, 120_000);

  it("a pad to the next face fills the gap; a pocket to the next face takes one wall only", async () => {
    // A 40 × 20 × 30 box with a tunnel through it (z 10..20): a pad from the tunnel's floor up to its roof.
    const tunnel: BuildStep = { id: "t", op: "pocket", sketch: { ...rect("t", 5, 10, 35, 20), plane: { origin: [0, 0, 0], normal: [0, -1, 0], xDir: [1, 0, 0] } }, length: 0, type: "through-all", sideType: "two-sides", length2: 0 };
    const tall = pad("b", rect("box", 0, 0, 40, 20), 30);
    const p = await ok(tall, tunnel, pad("post", rect("p", 15, 5, 25, 15, 10), 0, { type: "to-next" }));
    expect(p.steps[1]!.delta).toBeCloseTo(-30 * 20 * 10, 5);
    expect(p.steps[2]!.delta).toBeCloseTo(100 * 10, 5);
    const h = await ok(tall, tunnel, { id: "h", op: "pocket", sketch: circle("h", 20, 10, 3, 30), length: 0, type: "to-next" });
    expect(h.steps[2]!.delta).toBeCloseTo(-Math.PI * 9 * 10, 4);
    expect(names(h).get("ref-h-side-c")!.geometry).toMatchObject({ type: "axis", radius: 3 });
  }, 120_000);

  it("a pocket up to a face; up to a round face", async () => {
    const step = pad("s", rect("s", 0, 0, 20, 20, 10), 10);
    const r = await ok(box, step, { id: "k", op: "pocket", sketch: rect("k", 5, 5, 15, 15, 20), length: 0, type: "up-to-face", upTo: "ref-b-end" });
    expect(r.steps[2]!.delta).toBeCloseTo(-100 * 10, 5);
    expect(names(r).get("ref-k-end")!.geometry).toMatchObject({ type: "plane", normal: [0, 0, 1] });
    const post = pad("post", circle("post", 0, 0, 10), 30);
    const arm: BuildStep = { id: "arm", op: "pad", length: 0, type: "up-to-face", upTo: "ref-post-side-c", sketch: { ...rect("arm", -4, -18, 4, -10), plane: { origin: [30, 0, 0], normal: [-1, 0, 0], xDir: [0, 1, 0] } } };
    // 8 × 8 from x = 30 to the cylinder: 64·30 − 8·∫√(100 − y²) dy over ±4
    const a = await ok(post, arm);
    const under = 4 * Math.sqrt(84) + 100 * Math.asin(0.4);
    expect(a.steps[1]!.delta).toBeCloseTo(64 * 30 - 8 * under, 3);
  }, 120_000);

  it("says why an end can't be found", async () => {
    expect((await fails(box, pad("p", rect("p", 5, 5, 10, 10, 10), 0, { type: "to-next" }))).error).toMatch(/meets nothing that way/);
    expect((await fails(box, pad("p", rect("p", 5, 5, 10, 10, 10), 0, { type: "up-to-face", upTo: "ref-b-start" }))).error).toMatch(/doesn't reach ref-b-start/);
    const side = (await e.call("build", { steps: [box] })).names.find((n) => n.geometry.type === "plane" && n.ref.includes("side"))!.ref;
    expect((await fails(box, pad("p", rect("p", 5, 5, 10, 10, 10), 0, { type: "up-to-face", upTo: side }))).error).toMatch(/runs alongside/);
    expect((await fails(box, pad("p", rect("p", 5, 5, 10, 10, 10), 0, { type: "to-next", taper: 5 }))).error).toMatch(/can't be tapered yet/);
    expect((await fails(pad("p", rect("p", 5, 5, 10, 10, 10), 0, { type: "to-next" }))).error).toMatch(/needs a body to reach/);
  }, 120_000);

  it("a tapered pad: wider away from the sketch, its hole too; symmetric and two-sided from the sketch", async () => {
    const t = Math.tan((10 * Math.PI) / 180);
    const frustum = (w: number, h: number, L: number, k: number) => { const g = k * L; return (L / 3) * (w * h + (w + 2 * g) * (h + 2 * g) + Math.sqrt(w * h * (w + 2 * g) * (h + 2 * g))); };
    const prismoid = (w: number, h: number, L: number, k: number) => (L / 6) * (w * h + 4 * (w + k * L) * (h + k * L) + (w + 2 * k * L) * (h + 2 * k * L));
    void frustum;
    const s = rect("s", 0, 0, 40, 20);
    const out = await ok(pad("p", s, 10, { taper: 10 }));
    expect(out.props!.volume).toBeCloseTo(prismoid(40, 20, 10, t), 5);
    expect(out.props!.bbox[1][0]).toBeCloseTo(40 + 10 * t, 6);
    const inn = await ok(pad("p", s, 10, { taper: -10 }));
    expect(inn.props!.volume).toBeCloseTo(prismoid(40, 20, 10, -t), 5);
    const sym = await ok(pad("p", s, 10, { taper: -10, sideType: "symmetric" }));
    expect(sym.props!.volume).toBeCloseTo(2 * prismoid(40, 20, 5, -t), 5);
    expect(names(sym).get("ref-p-start")!.geometry).toMatchObject({ type: "plane", normal: [0, 0, -1] });
    expect([...names(sym)].filter(([k]) => k.includes("side")).map(([, n]) => n.faces.length)).toEqual([2, 2, 2, 2]);
    const two = await ok(pad("p", s, 10, { taper: -10, taper2: 0, length2: 5, sideType: "two-sides" }));
    expect(two.props!.volume).toBeCloseTo(prismoid(40, 20, 10, -t) + 40 * 20 * 5, 5);
    const ring = rectangleSketch({ id: "r", width: 40, height: 40, holes: [{ center: [20, 20], diameter: 20 }] });
    const holed = await ok(pad("p", ring, 10, { taper: 10 }));
    const r1 = 10 + 10 * t;
    expect(holed.props!.volume).toBeCloseTo(prismoid(40, 40, 10, t) - ((Math.PI * 10) / 3) * (100 + 10 * r1 + r1 * r1), 4);
    const pk = await ok(box, { id: "k", op: "pocket", sketch: circle("k", 20, 10, 5, 10), length: 6, taper: -10 });
    const r2 = 5 - 6 * t;
    expect(pk.steps[1]!.delta).toBeCloseTo(-((Math.PI * 6) / 3) * (25 + 5 * r2 + r2 * r2), 4);
  }, 120_000);

  it("a taper with no room says which sides meet and what fits", async () => {
    const { error } = await fails(pad("p", rect("s", 0, 0, 40, 10), 20, { taper: -20 }));
    expect(error).toMatch(/the sides meet before the end: .* no room left at 20 mm with -20°\. Less than 14\.036° fits this length, or less than 13\.737 mm this taper\./);
    const sp = parseSketch({ id: "s", title: "s", plane: xy(), elements: [{ id: "wave", type: "spline", from: [0, 0], to: [20, 0], poles: [[10, 12]] }, { id: "l", type: "line", from: [20, 0], to: [0, 0] }] });
    expect((await fails(pad("p", sp, 5, { taper: 3 }))).error).toMatch(/can't lean the side of wave: it's a spline/);
  }, 120_000);

  it("moves, turns, scales and mirrors the whole body, its names with it; a later pattern repeats the moved feature", async () => {
    const boss = pad("s", rect("s", 0, 0, 10, 10, 10), 5);
    const v = 8000 + 500;
    const d = (kind: string, params: object): BuildStep => ({ id: "m", op: "direct", kind, faces: [], params }) as BuildStep;
    const mv = await ok(box, boss, d("move-body", { by: [100, 0, 5] }));
    expect(mv.props!.volume).toBeCloseTo(v, 6);
    expect(mv.props!.bbox[0].map((x) => +x.toFixed(6) || 0)).toEqual([100, 0, 5]);
    expect(names(mv).get("ref-s-end")!.geometry).toMatchObject({ origin: [105, 5, 20] });
    const rt = await ok(box, boss, d("rotate-body", { axis: { dir: [0, 0, 1] }, angle: 90 }));
    expect(rt.props!.bbox[0].map((x) => +x.toFixed(6) || 0)).toEqual([-20, 0, 0]);
    const sc = await ok(box, boss, d("scale-body", { factor: 0.5, about: [40, 20, 0] }));
    expect(sc.props!.volume).toBeCloseTo(v / 8, 6);
    expect(sc.props!.bbox[1].map((x) => +x.toFixed(6) || 0)).toEqual([40, 20, 7.5]);
    const mi = await ok(box, boss, d("mirror-body", { plane: { normal: [1, 0, 0] } }));
    expect(mi.props!.volume).toBeCloseTo(v, 6);
    expect(names(mi).get("ref-s-end")!.geometry).toMatchObject({ origin: [-5, 5, 15], normal: [0, 0, 1] });
    const side = names(await build(box)).get("ref-b-end")!;
    expect(side).toBeTruthy();
    const across = await ok(box, boss, d("mirror-body", { planeRef: "ref-b-end" }));
    expect(across.props!.bbox.map((p) => +p[2].toFixed(6))).toEqual([5, 20]);
    const patterned = await ok(box, boss, d("move-body", { by: [0, 0, 50] }), { id: "l", op: "pattern", pattern: "linear", features: ["s"], occurrences: 2, direction: [1, 0, 0], length: 20 });
    expect(patterned.props!.volume).toBeCloseTo(v + 500, 6);
    expect(names(patterned).get("ref-l-2-s-end")!.geometry).toMatchObject({ origin: [25, 5, 65] });
    expect((await fails(box, { id: "m", op: "direct", kind: "move-body", faces: ["ref-b-end"], params: { by: [1, 0, 0] } })).error).toMatch(/takes the whole body, not faces/);
  }, 180_000);

  it("a mirror of the whole body across a picked face keeps both halves", async () => {
    const boss = pad("s", rect("s", 0, 0, 10, 10, 10), 5);
    const first = await build(box);
    const end = first.names.find((n) => n.geometry.type === "plane" && n.geometry.normal[0] === 1)!.ref; // x = 40
    const r = await ok(box, boss, { id: "m", op: "pattern", pattern: "mirror", features: [], whole: true, occurrences: 2, planeRef: end });
    expect(r.props!.volume).toBeCloseTo(2 * 8500, 6);
    expect(names(r).get("ref-m-2-s-end")!.geometry).toMatchObject({ origin: [75, 5, 15] });
    const { error, r: apart } = await fails(box, boss, { id: "m", op: "pattern", pattern: "mirror", features: [], whole: true, occurrences: 2, plane: { origin: [50, 0, 0], normal: [1, 0, 0] } });
    expect(error).toMatch(/^Result has multiple solids: 2 separate pieces.*with ref-m-2-.*must touch or overlap/);
    expect(apart.failedEdges!.feature).toBe("m");
    expect(apart.failedEdges!.lines.length).toBeGreaterThan(10);
  }, 120_000);

  it("turns about a picked edge or a hole's face", async () => {
    const hole: BuildStep = { id: "h", op: "pocket", sketch: circle("h", 30, 10, 3, 10), length: 0, type: "through-all" };
    const r = await ok(box, hole, { id: "m", op: "direct", kind: "rotate-body", faces: [], params: { axisRef: "ref-h-side-c", angle: 180 } });
    expect(r.props!.bbox[0].map((x) => +x.toFixed(6) || 0)).toEqual([20, 0, 0]);
    const rim = await ok(box, hole, { id: "m", op: "direct", kind: "rotate-body", faces: [], params: { axisEdge: { between: ["ref-h-side-c", "ref-b-end"] }, angle: 180 } });
    expect(rim.props!.bbox[0].map((x) => +x.toFixed(6) || 0)).toEqual([20, 0, 0]);
    const near = (await build(box)).names.find((n) => n.geometry.type === "plane" && n.geometry.normal[1] === -1)!.ref; // y = 0
    const hinge = await ok(box, { id: "m", op: "direct", kind: "rotate-body", faces: [], params: { axisEdge: { between: [near, "ref-b-end"] }, angle: 90 } });
    // About the edge along +x at y 0, z 10: +y turns to +z.
    expect(hinge.props!.bbox.map((p) => p.map((x) => +x.toFixed(6) || 0))).toEqual([[0, 0, 10], [40, 10, 30]]);
    const boss = pad("s", rect("s", 25, 8, 27, 12, 10), 5);
    const polar = await ok(box, hole, boss, { id: "p", op: "pattern", pattern: "polar", features: ["s"], occurrences: 4, angle: 360, axisEdge: { between: ["ref-h-side-c", "ref-b-end"] } });
    expect(polar.props!.volume).toBeCloseTo(8000 - Math.PI * 90 + 4 * 40, 3);
  }, 120_000);

  it("a body started as a copy of another, its refs found on it", async () => {
    const src = await e.call("build", { steps: [box, pad("s", rect("s", 0, 0, 10, 10, 10), 5)] });
    const { step } = await e.call("exportStep", { shape: src.shape! });
    await e.call("release", { shapes: [src.shape!] });
    const r = await ok({ id: "c", op: "boolean", operation: "join", tools: [step], names: Object.fromEntries(src.names.map((n) => [n.ref, n.faces])) }, { id: "m", op: "direct", kind: "mirror-body", faces: [], params: { planeRef: "ref-c-s-end" } });
    expect(r.props!.volume).toBeCloseTo(8500, 6);
    expect(names(r).get("ref-c-b-start")!.geometry).toMatchObject({ normal: [0, 0, 1], origin: [20, 10, 30] });
  }, 120_000);

  it("a fillet that doesn't fit names its edge and says what does", async () => {
    const b = pad("b", rect("b", 0, 0, 40, 20), 10);
    const one = await build(b);
    const sides = one.names.filter((n) => n.ref.includes("side")).map((n) => n.ref);
    const { error, r } = await fails(b, { id: "f", op: "fillet", edges: [{ between: ["ref-b-end", sides[0]!] }], radius: 24 });
    expect(error).toMatch(new RegExp(`^Fillet operation failed: 24 mm doesn't fit on the edge between ref-b-end and ${sides[0]}, at \\(.*\\)\\. [\\d.]+ mm works, [\\d.]+ mm doesn't\\.$|^Fillet operation failed: 24 mm doesn't fit on the edge between ${sides[0]} and ref-b-end, at \\(.*\\)\\. [\\d.]+ mm works, [\\d.]+ mm doesn't\\.$`));
    expect(r.failedEdges!.lines).toHaveLength(1);
    const c = await fails(b, { id: "f", op: "chamfer", edges: [{ between: ["ref-b-end", sides[0]!] }, { between: [sides[0]!, sides[1]!] }], chamferType: "equal", size: 60 });
    expect(c.error).toMatch(/^Failed to create chamfer: 60 mm doesn't fit on the edge between/);
    // Far too big: the size that works is still found, not called "the size isn't what's wrong" (rn2).
    const far = await fails(b, { id: "f", op: "fillet", edges: [{ between: ["ref-b-end", sides[0]!] }], radius: 400 });
    const [, works, not] = /([\d.]+) mm works, ([\d.]+) mm doesn't\.$/.exec(far.error)!;
    expect(Number(works)).toBeGreaterThan(7);
    expect(Number(not)).toBeLessThan(11);
  }, 180_000);

  it("a tapered pocket through the whole body goes as far as the body, not until its sides meet (rn2)", async () => {
    const b = pad("b", rect("b", 0, 0, 40, 20), 10), T = Math.tan((5 * Math.PI) / 180);
    const hole = parseSketch({ id: "k", title: "k", plane: { origin: [0, 0, 10], normal: [0, 0, 1], xDir: [1, 0, 0] }, elements: [{ id: "c", type: "circle", center: [20, 10], radius: 3 }] });
    const r = await ok(b, { id: "k", op: "pocket", sketch: hole, length: 0, type: "through-all", taper: -5 } as BuildStep);
    const r2 = 3 - 10 * T;
    expect(r.props!.volume).toBeCloseTo(8000 - ((Math.PI * 10) / 3) * (9 + 3 * r2 + r2 * r2), 5);
  }, 120_000);

  it("a drafted face keeps its name (it had lost it since the draft feature, D0148), and a fillet finds it after", async () => {
    const b = pad("b", rect("b", 0, 0, 40, 20), 10);
    const sides = (await build(b)).names.filter((n) => n.ref.includes("side")).map((n) => n.ref);
    const dr: BuildStep = { id: "d", op: "draft", faces: [sides[0]!, sides[1]!], angle: 5, pull: [0, 0, 1], neutral: { origin: [0, 0, 0], normal: [0, 0, 1] } };
    const r = await ok(b, dr); // ok: no face without a name
    expect(Math.abs((names(r).get(sides[0]!)!.geometry as { normal: Vec3 }).normal[2])).toBeCloseTo(Math.sin((5 * Math.PI) / 180), 6);
    await ok(b, dr, { id: "f", op: "fillet", edges: [{ between: [sides[0]!, "ref-b-end"] }], radius: 1 });
  }, 120_000);

  it("a shell thicker than a rounding names the round face; a draft names the face", async () => {
    const b = pad("b", rect("b", 0, 0, 40, 20), 10);
    const sides = (await build(b)).names.filter((n) => n.ref.includes("side")).map((n) => n.ref);
    const f: BuildStep = { id: "f", op: "fillet", edges: [{ between: [sides[0]!, sides[1]!] }], radius: 3 };
    // OCCT gives this body back unhollowed and says it's done: that is a failure too, not a shell.
    const sh = await fails(b, f, { id: "s", op: "shell", faces: ["ref-b-end"], thickness: 5 });
    expect(sh.error).toMatch(/^Shell failed: a 5 mm wall doesn't fit this body from the inside\. It is thicker than ref-f-\S+ is round \(R 3 mm\).* A [\d.]+ mm wall works, a [\d.]+ mm wall doesn't/);
    await ok(b, f, { id: "s", op: "shell", faces: ["ref-b-end"], thickness: 2 });
    const d = await fails(b, { id: "d", op: "draft", faces: [sides[0]!, "ref-b-end"], angle: 5, pull: [0, 0, 1], neutral: { origin: [0, 0, 0], normal: [0, 0, 1] } });
    expect(d.error).toMatch(/^Draft: ref-b-end can't be tilted/);
    expect(d.r.failedEdges!.lines).toHaveLength(4);
  }, 180_000);
});
