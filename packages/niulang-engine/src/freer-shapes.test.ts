/**
 * Batch 43 n10 through the engine interface (Niulang 0241): lofts to a point, along guides and leaving their sections
 * square; sweeps along several sketches or points, twisting, growing or following a guide, with mitred corners; pads and
 * pockets laid on a curved face; loose surfaces thickened, offset and extended; and the words of what can't be made.
 * Against closed forms here; against FreeCAD in freer-shapes-freecad.test.ts; both engines alike with
 * NIULANG_TEST_ENGINE=twin.
 */
import { type BuildResult, type BuildStep, type Engine, parseSketch, type Sketch, type Vec3 } from "@niulang/core";
import { JobRunner } from "@zhinu/server/jobs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testEngine } from "./test-engine.ts";

type P = [number, number];
type Plane = { origin: Vec3; normal: Vec3; xDir: Vec3 };
const xy = (z = 0): Plane => ({ origin: [0, 0, z], normal: [0, 0, 1], xDir: [1, 0, 0] });
/** The XZ plane at y: a sketch's x is x, its y is z. */
const xz = (y = 0): Plane => ({ origin: [0, y, 0], normal: [0, -1, 0], xDir: [1, 0, 0] });
const sk = (id: string, plane: Plane, elements: unknown[]): Sketch => parseSketch({ id, title: id, plane, elements });
const poly = (id: string, plane: Plane, p: P[]) => sk(id, plane, p.map((a, i) => ({ id: `l${i}`, type: "line", from: a, to: p[(i + 1) % p.length] })));
const rect = (id: string, plane: Plane, w: number, h: number, x = 0, y = 0) => poly(id, plane, [[x - w / 2, y - h / 2], [x + w / 2, y - h / 2], [x + w / 2, y + h / 2], [x - w / 2, y + h / 2]]);
const circle = (id: string, plane: Plane, r: number, c: P = [0, 0]) => sk(id, plane, [{ id: "c", type: "circle", center: c, radius: r }]);
const ring = (id: string, plane: Plane, R: number, r: number) => sk(id, plane, [{ id: "o", type: "circle", center: [0, 0], radius: R }, { id: "i", type: "circle", center: [0, 0], radius: r }]);
const point = (id: string, plane: Plane) => sk(id, plane, [{ id: "p", type: "point", at: [0, 0] }]);
const line = (id: string, plane: Plane, a: P, b: P) => sk(id, plane, [{ id: "p", type: "line", from: a, to: b }]);
/** A guide bulging from ±10 out to ±13 half-way (a cubic with poles at ±14). */
const bulge = (s: 1 | -1) => sk(`g${s}`, xz(), [{ id: "g", type: "spline", from: [s * 10, 0], to: [s * 10, 30], poles: [[s * 14, 10], [s * 14, 20]] }]);
const step = (s: object) => s as BuildStep;

describe("freer shapes (Niulang 0241)", { timeout: 60_000 }, () => {
  const runner = new JobRunner();
  let e: Engine;
  beforeAll(() => { e = testEngine({ runner, name: "engine:freer-shapes" }); });
  afterAll(() => e.close());
  const build = async (...steps: BuildStep[]) => {
    const r = await e.call("build", { steps });
    if (r.shape) await e.call("release", { shapes: [r.shape] });
    return r;
  };
  const ok = async (...steps: BuildStep[]) => {
    const r = await build(...steps);
    expect(r.steps.map((s) => `${s.feature} ${s.status}${s.error ? `: ${s.error}` : ""}`)).toEqual(steps.map((s) => `${s.id} ok`));
    expect(r.unnamed).toBe(0);
    if (r.props) expect(r.props.valid).toBe(true);
    return r;
  };
  const fails = async (...steps: BuildStep[]) => {
    const last = (await build(...steps)).steps.at(-1)!;
    expect(last.status).toBe("failed");
    return last.error!;
  };
  const refs = (r: BuildResult) => r.names.map((n) => n.ref);
  /** Within a relative error: B-spline sides are measured by OCCT to about 2e-4 (record 0241). */
  const near = (v: number, want: number, rel = 3e-4) => expect(Math.abs(v / want - 1), `${v} against ${want}`).toBeLessThan(rel);

  it("a sweep that would fold over or run into itself is refused with the place (rn2)", async () => {
    const across: Plane = { origin: [0, 0, 0], normal: [1, 0, 0], xDir: [0, 1, 0] };
    const loop = sk("p", xy(), [{ id: "a", type: "line", from: [0, 0], to: [30, 0] }, { id: "b", type: "arc", from: [30, 0], to: [20, 10], center: [30, 10], ccw: true }, { id: "e", type: "line", from: [20, 10], to: [20, -20] }]);
    const cornered = sk("p", xy(), [{ id: "a", type: "line", from: [0, 0], to: [30, 0] }, { id: "b", type: "line", from: [30, 0], to: [20, 15] }, { id: "e", type: "line", from: [20, 15], to: [15, -20] }]);
    expect(await fails(step({ id: "s", op: "sweep", profile: circle("c", across, 2), path: cornered }))).toMatch(/comes back through itself near/);
    const stub = sk("p", xz(), [{ id: "a", type: "line", from: [0, 0], to: [0, 20] }, { id: "b", type: "line", from: [0, 20], to: [30, 20] }, { id: "e", type: "line", from: [30, 20], to: [30, 17] }]);
    expect(await fails(step({ id: "s", op: "sweep", profile: rect("c", xy(), 12, 12), path: stub }))).toMatch(/shorter than the profile reaches/);
    expect(await fails(step({ id: "s", op: "sweep", profile: circle("c", across, 2), path: loop }))).toMatch(/comes back through itself near \((19|20)/);
    const bend = (r: number) => sk("p", xz(), [{ id: "a", type: "line", from: [0, 0], to: [0, 20] }, { id: "b", type: "arc", from: [0, 20], to: [r, 20 + r], center: [r, 20], ccw: false }]);
    expect(await fails(step({ id: "s", op: "sweep", profile: circle("c", xy(), 6), path: bend(3) }))).toMatch(/bends too tightly .* R 3 mm there and the profile reaches 6 mm/);
    const fits = await ok(step({ id: "s", op: "sweep", profile: circle("c", xy(), 6), path: bend(7) }));
    near(fits.props!.volume, 36 * Math.PI * (20 + 3.5 * Math.PI));
  });

  describe("loft", () => {
    const loft = (sections: Sketch[], more: object = {}) => step({ id: "l", op: "loft", sections, ...more });
    it("sections in one plane, guides that cross and ends thrown out too far are refused, not made into nothing (rn2)", async () => {
      expect(await fails(loft([circle("a", xy(), 10), point("b", xy(0))]))).toMatch(/all lie in one plane/);
      expect(await fails(loft([circle("a", xy(), 10), circle("b", xy(0), 5)]))).toMatch(/all lie in one plane/);
      const x = (id: string, s: 1 | -1) => line(id, xz(), [s * 10, 0], [-s * 10, 20]);
      expect(await fails(loft([circle("a", xy(), 10), circle("b", xy(20), 10)], { guides: [x("g", 1), x("h", -1)] }))).toMatch(/the guides squeeze it to nothing near .*mustn't cross/);
      const beside = (z: number): Plane => ({ origin: [15, 0, z], normal: [0, 0, 1], xDir: [1, 0, 0] });
      expect(await fails(loft([circle("a", xy(), 10), circle("b", beside(5), 10)], { squareStart: 10, squareEnd: 10 }))).toMatch(/comes back through itself near .*less strongly/);
    });

    it("ends or starts in a point: a cone and a pyramid, the pointed end without a face", async () => {
      const cone = await ok(loft([circle("a", xy(), 10), point("b", xy(20))]));
      expect(cone.props!.volume).toBeCloseTo((Math.PI * 100 * 20) / 3, 4);
      const up = await ok(loft([rect("a", xy(), 20, 20), point("b", xy(20))]));
      expect(up.props!.volume).toBeCloseTo((400 * 20) / 3, 4);
      expect(up.props!.faces).toBe(5);
      expect(refs(up)).toContain("ref-l-start");
      expect(refs(up)).not.toContain("ref-l-end");
      const down = await ok(loft([point("a", xy()), rect("b", xy(20), 20, 20)]));
      expect(down.props!.volume).toBeCloseTo((400 * 20) / 3, 4);
    });

    it("square ends leave a section straight: a dome from a circle to a point is fuller than the cone, equal circles stay a cylinder", async () => {
      const dome = await ok(loft([circle("a", xy(), 10), point("b", xy(10))], { squareStart: 1, squareEnd: 1 }));
      expect(dome.props!.volume).toBeGreaterThan(1.8 * ((Math.PI * 100 * 10) / 3)); // a half ball holds twice the cone
      near(dome.props!.volume, (2 / 3) * Math.PI * 1000, 2e-2);
      const cyl = await ok(loft([circle("a", xy(), 10), circle("b", xy(20), 10)], { squareStart: 1, squareEnd: 1 }));
      near(cyl.props!.volume, Math.PI * 100 * 20);
    });

    it("follows guide curves, and joins the body or cuts it", async () => {
      const guided = loft([circle("a", xy(), 10), circle("b", xy(30), 10)], { guides: [bulge(1), bulge(-1)] });
      // The section at height t is a circle of radius 10 + 12 t (1 - t): the integral of its square over 30 mm.
      const want = Math.PI * 30 * (100 + 240 / 6 + 144 / 30);
      const r = await ok(guided);
      near(r.props!.volume, want);
      const cut = await ok(step({ id: "b", op: "pad", sketch: rect("b", xy(), 40, 40), length: 30 }), { ...guided, subtractive: true } as BuildStep);
      near(cut.props!.volume, 48000 - want);
      expect(await fails(loft([circle("a", xy(), 10), circle("b", xy(30), 10)], { guides: [line("g", xz(), [18, 0], [18, 30])] }))).toMatch(/guide/i);
    });
  });

  describe("sweep", () => {
    const sweep = (more: object) => step({ id: "s", op: "sweep", ...more });
    const up = line("up", xz(), [0, 0], [0, 40]);
    it("twists and grows along a straight path", async () => {
      near((await ok(sweep({ profile: rect("r", xy(), 20, 10), path: up, twist: 180 }))).props!.volume, 8000);
      near((await ok(sweep({ profile: rect("r", xy(), 20, 10), path: up, endScale: 0.5 }))).props!.volume, 200 * 40 * ((1 + 0.5 + 0.25) / 3));
    });

    it("a tube grows along a bend, its hole too", async () => {
      const bend = sk("bend", xz(), [{ id: "a", type: "line", from: [0, 0], to: [0, 20] }, { id: "b", type: "arc", from: [0, 20], to: [30, 50], center: [30, 20], ccw: false }]);
      const L = 20 + 15 * Math.PI;
      near((await ok(sweep({ profile: ring("t", xy(), 4, 2), path: bend, endScale: 1.5 }))).props!.volume, Math.PI * 12 * L * ((1 + 1.5 + 2.25) / 3), 1e-3);
    });

    it("follows a guide with its size", async () => {
      near((await ok(sweep({ profile: circle("c", xy(), 10), path: line("p", xz(), [0, 0], [0, 30]), guide: bulge(1) }))).props!.volume, Math.PI * 30 * (100 + 40 + 4.8));
    });

    it("sharp corners are mitred, in one sketch and across three planes", async () => {
      const el = sk("el", xz(), [{ id: "a", type: "line", from: [0, 0], to: [0, 20] }, { id: "b", type: "line", from: [0, 20], to: [20, 20] }]);
      expect((await ok(sweep({ profile: rect("r", xy(), 4, 4), path: el }))).props!.volume).toBeCloseTo(16 * 40, 4);
      expect((await ok(sweep({ profile: ring("t", xy(), 4, 2), path: el }))).props!.volume).toBeCloseTo(12 * Math.PI * 40, 3);
      const paths = [line("x", xy(20), [0, 0], [20, 0]), line("y", xy(20), [20, 0], [20, 20])];
      expect((await ok(sweep({ profile: rect("r", xy(), 4, 4), path: line("z", xz(), [0, 0], [0, 20]), paths }))).props!.volume).toBeCloseTo(16 * 60, 4);
    });

    it("runs along sketches in two planes that meet tangent, and along points in space", async () => {
      const A = sk("A", xz(), [{ id: "a", type: "line", from: [0, 0], to: [0, 20] }, { id: "b", type: "arc", from: [0, 20], to: [10, 30], center: [10, 20], ccw: false }]);
      const B = sk("B", xy(30), [{ id: "a", type: "line", from: [10, 0], to: [20, 0] }, { id: "b", type: "arc", from: [20, 0], to: [30, 10], center: [20, 10], ccw: true }]);
      near((await ok(sweep({ profile: circle("c", xy(), 2), path: A, paths: [B] }))).props!.volume, 4 * Math.PI * (30 + 10 * Math.PI), 1e-3);
      const r = await ok(sweep({ profile: circle("c", xy(), 2), points: [[0, 0, 0], [0, 0, 10], [10, 5, 20], [20, 20, 20]] }));
      expect(refs(r)).toEqual(expect.arrayContaining(["ref-s-start", "ref-s-end", "ref-s-side-c"]));
      expect(r.props!.bbox[1][1]).toBeGreaterThan(19);
    });

    it("says when the path's pieces don't meet", async () => {
      expect(await fails(sweep({ profile: circle("c", xy(), 2), path: up, paths: [line("far", xy(60), [0, 0], [20, 0])] }))).toMatch(/meet|join|end to end/i);
    });
  });

  describe("onto a curved face", () => {
    const cyl = step({ id: "p", op: "pad", sketch: circle("p", xy(), 20), length: 40 });
    const V = Math.PI * 400 * 40;
    const on = (op: "pad" | "pocket", sketch: Sketch, length: number, onto = "ref-p-side-c") => step({ id: "w", op, onto, sketch, length });
    it("wraps true to length round a cylinder, raised or cut in, whatever the sketch's distance", async () => {
      const raised = 10 * (30 / 20) * ((22 ** 2 - 20 ** 2) / 2);
      for (const y of [-30, 0]) {
        const r = await ok(cyl, on("pad", rect("r", xz(y), 30, 10, 0, 20), 2));
        expect(r.props!.volume).toBeCloseTo(V + raised, 4);
        expect(refs(r)).toEqual(expect.arrayContaining(["ref-w-end", "ref-w-side-l0", "ref-p-side-c"]));
      }
      expect((await ok(cyl, on("pocket", rect("r", xz(-30), 30, 10, 0, 20), 2))).props!.volume).toBeCloseTo(V - 10 * 1.5 * ((400 - 324) / 2), 4);
      expect((await ok(cyl, on("pad", rect("r", xz(-30), 94, 10, 0, 20), 2))).props!.volume).toBeCloseTo(V + 10 * (94 / 20) * 42, 4); // three quarters round
    });

    it("keeps a sketch's holes on the far side too, where the sketch lies mirrored", async () => {
      for (const more of [{}, { reversed: true }]) {
        const r = await ok(cyl, step({ id: "w", op: "pocket", onto: "ref-p-side-c", sketch: sk("r", xz(-30), [{ id: "o", type: "circle", center: [5, 20], radius: 5 }, { id: "i", type: "circle", center: [5, 20], radius: 3 }]), length: 2, ...more }));
        near(V - r.props!.volume, (Math.PI * 16 * 38) / 20, 2e-3);
      }
    });

    it("wraps inside a round hole", async () => {
      const tube = step({ id: "p", op: "pad", sketch: ring("t", xy(), 30, 20), length: 40 });
      expect((await ok(tube, on("pad", rect("r", xz(), 30, 10, 0, 20), 2, "ref-p-side-i"))).props!.volume).toBeCloseTo(Math.PI * 500 * 40 + 15 * ((400 - 324) / 2), 4);
    });

    it("lays a sketch with a hole and an island on a dome, along the sketch's normal", async () => {
      const half = sk("h", xz(), [{ id: "a", type: "arc", from: [20, 0], to: [0, 20], center: [0, 0], ccw: true }, { id: "l", type: "line", from: [0, 20], to: [0, 0] }, { id: "b", type: "line", from: [0, 0], to: [20, 0] }]);
      const dome = step({ id: "d", op: "revolve", sketch: half, axis: { origin: [0, 0, 0], dir: [0, 0, 1] }, angle: 360 });
      const marks = sk("m", xy(30), [{ id: "o", type: "circle", center: [5, 0], radius: 3 }, { id: "i", type: "circle", center: [5, 0], radius: 1 }, { id: "q", type: "circle", center: [-5, 2], radius: 2 }]);
      const plain = (await ok(dome)).props!.volume;
      expect((await ok(dome, on("pocket", marks, 1, "ref-d-side-a"))).props!.volume).toBeLessThan(plain - 1);
      expect((await ok(dome, on("pad", rect("r", xy(30), 10, 6, 4), 1, "ref-d-side-a"))).props!.volume).toBeGreaterThan(plain + 60);
      expect(await fails(dome, on("pad", rect("r", xy(30), 10, 6, 18), 1, "ref-d-side-a"))).toMatch(/off|beyond|outside|past/i);
    });

    it("says why a sketch can't lie there: too wide, off the end, too deep, on a flat face", async () => {
      const at = (w: number, z = 20) => rect("r", xz(-30), w, 10, 0, z);
      const words = [await fails(cyl, on("pad", at(130), 2)), await fails(cyl, on("pad", at(30, 37), 2)), await fails(cyl, on("pocket", at(30), 20)), await fails(cyl, on("pad", rect("r", xy(50), 3, 3), 2, "ref-p-end"))];
      expect(words[0]).toMatch(/125\.\d+ mm|round/);
      expect(words[1]).toMatch(/off|end|past/);
      expect(words[2]).toMatch(/deep|20 mm/);
      expect(words[3]).toMatch(/flat/);
    });
  });

  describe("loose surfaces", () => {
    const sheet = (elements: unknown[]) => step({ id: "x", op: "surface-extrude", sketch: sk("o", xy(), elements), length: 10 });
    const one = sheet([{ id: "a", type: "line", from: [0, 0], to: [20, 0] }]);
    const el = sheet([{ id: "a", type: "line", from: [0, 0], to: [20, 0] }, { id: "b", type: "line", from: [20, 0], to: [20, 20] }]);
    const tube = sheet([{ id: "c", type: "circle", center: [0, 0], radius: 10 }]);
    const thicken = (thickness: number, side = "out", more: object = {}) => step({ id: "t", op: "thicken", faces: [], surface: "x", thickness, side, ...more });
    const extend = (mm: number, at?: Vec3) => step({ id: "e", op: "trim", surface: "x", extend: mm, ...(at ? { at } : {}) });

    it("thickens one out, in or both ways, corners filled square; the surface is used up", async () => {
      expect((await ok(one, thicken(2))).props!.volume).toBeCloseTo(400, 5);
      const v = [];
      for (const side of ["out", "in", "both"]) v.push((await ok(el, thicken(2, side))).props!.volume);
      expect(v.map((x) => Math.round(x * 1e4) / 1e4).sort()).toEqual([760, 800, 840]);
      const t = await ok(tube, thicken(2, "both"));
      expect(t.props!.volume).toBeCloseTo(Math.PI * (121 - 81) * 10, 4);
      expect(t.surfaces ?? []).toEqual([]);
    });

    it("offsets one as a surface of its own: the first stays, both thicken", async () => {
      const r = await ok(tube, thicken(2, "out", { result: "surface" }));
      expect(r.surfaces!.map((s) => s.feature).sort()).toEqual(["t", "x"]);
      const area = (id: string) => r.surfaces!.find((s) => s.feature === id)!.area;
      expect(area("x")).toBeCloseTo(200 * Math.PI, 4);
      expect([160 * Math.PI, 240 * Math.PI].some((a) => Math.abs(a - area("t")) < 1e-3)).toBe(true);
      await ok(tube, thicken(2, "out", { result: "surface" }), step({ id: "k", op: "thicken", faces: [], surface: "t", thickness: 1, side: "out" }));
    });

    it("extends one past the clicked edge or all round", async () => {
      expect((await ok(one, extend(3), thicken(1))).props!.volume).toBeCloseTo(26 * 16, 4);
      expect((await ok(one, extend(3, [20, 0, 5]), thicken(1))).props!.volume).toBeCloseTo(23 * 10, 4);
      expect((await ok(tube, extend(3, [10, 0, 10]), thicken(1, "out"))).props!.faces).toBe(4);
    });

    it("a strongly bent spline makes a pad and a sheet with its name (rn2)", async () => {
      const dome = sk("o", xy(), [{ id: "a", type: "spline", from: [0, 0], to: [10, 0], poles: [[3, 20], [7, 20]] }, { id: "l", type: "line", from: [10, 0], to: [0, 0] }]);
      const p = await ok(step({ id: "p", op: "pad", sketch: dome, length: 10 }));
      expect(refs(p)).toContain("ref-p-side-a");
      const bent = sk("o", xy(), [{ id: "a", type: "spline", from: [0, 0], to: [10, 0], poles: [[3, 20], [7, 20]] }]);
      expect(refs(await ok(step({ id: "x", op: "surface-extrude", sketch: bent, length: 10 })))).toContain("ref-x-side-a");
    });

    it("says why a thickness can't be: tighter than the curve", async () => {
      // As a layer and as a loose copy: moved past its centre a tube comes out inside out, and OCCT calls that good (rn2).
      for (const o of [{}, { result: "surface" }]) {
        const both = [await build(tube, thicken(11, "in", o)), await build(tube, thicken(11, "out", o))].map((r) => r.steps.at(-1)!);
        const bad = both.filter((s) => s.status === "failed");
        expect(bad).toHaveLength(1);
        expect(bad[0]!.error).toMatch(/can't be offset by 11 mm .*a bend tighter than that on that side/);
      }
    });
  });
});
