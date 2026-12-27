import { describe, expect, it } from "vitest";
import { parseSketch, rectangleSketch, type Sketch } from "./sketch.ts";
import { checkSweep, curveThrough, elementPieces, loftSkin, outlineCurves, pathOrder, type Skin, sweepSkin } from "./skin.ts";

// ── the shape's volume from its poles alone (no engine): the divergence theorem over the sides and the flat ends ──
const GAUSS = [[0.0694318442029737, 0.1739274225687269], [0.3300094782075719, 0.3260725774312731], [0.6699905217924281, 0.3260725774312731], [0.9305681557970263, 0.1739274225687269]] as const;
const cross = (a: number[], b: number[]) => [a[1]! * b[2]! - a[2]! * b[1]!, a[2]! * b[0]! - a[0]! * b[2]!, a[0]! * b[1]! - a[1]! * b[0]!];
const dot = (a: readonly number[], b: readonly number[]) => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;
const flat = (k: number[], m: number[]) => k.flatMap((x, i) => Array<number>(m[i]!).fill(x));
const spans = (U: number[]) => U.map((_x, k) => k).filter((k) => k >= 3 && k < U.length - 4 && U[k + 1]! > U[k]!);
/** The four cubic basis functions alive on span k, and their rates (Cox and de Boor). */
function basis(U: number[], k: number, u: number) {
  const N = [1, 0, 0, 0], l = [0, 0, 0, 0], r = [0, 0, 0, 0];
  let low: number[] = [];
  for (let j = 1; j <= 3; j++) {
    if (j === 3) low = N.slice(0, 3);
    l[j] = u - U[k + 1 - j]!; r[j] = U[k + j]! - u;
    let s = 0;
    for (let i = 0; i < j; i++) { const t = N[i]! / (r[i + 1]! + l[j - i]!); N[i] = s + r[i + 1]! * t; s = l[j - i]! * t; }
    N[j] = s;
  }
  const D = [0, 1, 2, 3].map((i) => 3 * ((i ? low[i - 1]! / (U[k + i]! - U[k - 3 + i]!) : 0) - (i < 3 ? low[i]! / (U[k + i + 1]! - U[k - 2 + i]!) : 0)));
  return { N, D };
}
function volume(s: Skin): number {
  let V = 0;
  for (const p of s.patches) {
    const U = flat(p.uKnots, p.uMults), W = flat(p.vKnots, p.vMults);
    expect(p.poles[0]).toHaveLength(U.length - 4);
    expect(p.poles).toHaveLength(W.length - 4);
    const bu = spans(U).flatMap((k) => GAUSS.map(([x, w]) => ({ k, w: w * (U[k + 1]! - U[k]!), ...basis(U, k, U[k]! + x * (U[k + 1]! - U[k]!)) })));
    for (const kv of spans(W)) for (const [y, wy] of GAUSS) {
      const h = W[kv + 1]! - W[kv]!, b = basis(W, kv, W[kv]! + y * h);
      for (const a of bu) {
        const P = [0, 0, 0], Du = [0, 0, 0], Dv = [0, 0, 0];
        for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) for (let c = 0; c < 3; c++) {
          const q = p.poles[kv - 3 + i]![a.k - 3 + j]![c]!;
          P[c]! += b.N[i]! * a.N[j]! * q; Du[c]! += b.N[i]! * a.D[j]! * q; Dv[c]! += b.D[i]! * a.N[j]! * q;
        }
        V += (dot(P, cross(Du, Dv)) * a.w * wy * h) / 3;
      }
    }
  }
  for (const [cap, last] of [[s.start, false], [s.end, true]] as const) {
    if (!cap) continue;
    let area = [0, 0, 0];
    for (const p of s.patches) {
      const U = flat(p.uKnots, p.uMults), row = last ? p.poles[p.poles.length - 1]! : p.poles[0]!;
      for (const k of spans(U)) for (const [x, w] of GAUSS) {
        const h = U[k + 1]! - U[k]!, b = basis(U, k, U[k]! + x * h), at = (B: number[]) => [0, 1, 2].map((c) => B.reduce((t, n, j) => t + n * row[k - 3 + j]![c]!, 0));
        const d = at(b.N).map((q, i) => q - cap.origin[i]!);
        expect(Math.abs(dot(d, cap.normal))).toBeLessThan(1e-6); // the end is flat
        area = area.map((q, i) => q + (cross(d, at(b.D))[i]! * w * h) / 2);
      }
    }
    V += ((last ? 1 : -1) * dot(cap.origin, area)) / 3;
  }
  return Math.abs(V);
}

const sk = (elements: unknown[], plane?: Sketch["plane"], title = "s"): Sketch => parseSketch({ ...rectangleSketch({ id: title, width: 1, height: 1 }), title, elements, constraints: [], ...(plane ? { plane } : {}) });
const at = (z: number): Sketch["plane"] => ({ origin: [0, 0, z], normal: [0, 0, 1], xDir: [1, 0, 0] });
const XZ: Sketch["plane"] = { origin: [0, 0, 0], normal: [0, -1, 0], xDir: [1, 0, 0] };
const YZ: Sketch["plane"] = { origin: [0, 0, 0], normal: [1, 0, 0], xDir: [0, 1, 0] };
const poly = (p: [number, number][], z: number, title: string) => sk(p.map((a, i) => ({ id: `l${i}`, type: "line", from: a, to: p[(i + 1) % p.length] })), at(z), title);
const rect = (w: number, h: number, z: number, x = 0) => poly([[x - w / 2, -h / 2], [x + w / 2, -h / 2], [x + w / 2, h / 2], [x - w / 2, h / 2]], z, `rect ${z}`);
const circle = (r: number, z: number) => sk([{ id: "c", type: "circle", center: [0, 0], radius: r }], at(z), `circle ${z}`);
const tip = (z: number, x = 0) => sk([{ id: "p", type: "point", at: [x, 0] }], at(z), `tip ${z}`);
/** A guide in the XZ plane, 10 mm from the axis at both ends and bulging to 13 mm half way. */
const bulge = (s: 1 | -1, z = 30) => sk([{ id: "g", type: "spline", from: [s * 10, 0], to: [s * 10, z], poles: [[s * 14, z / 3], [s * 14, (2 * z) / 3]] }], XZ, s > 0 ? "right" : "left");
/** π∫r² of that bulge over 30 mm: r = 10 + 12t(1−t). */
const BULGED = Math.PI * 30 * (100 + 240 / 6 + 144 / 30);
const line = (z: number) => sk([{ id: "p", type: "line", from: [0, 0], to: [0, z] }], XZ, "path");

describe("outlines as cubic pieces (Niulang 0241)", () => {
  it("an arc's pieces stay within 2e-8 mm of it; a spline's are the spline", () => {
    for (const p of elementPieces({ id: "c", type: "circle", center: [1, 2], radius: 50 } as never)) for (const t of [0.2, 0.5, 0.8]) {
      const s = 1 - t, q = [0, 1].map((i) => s ** 3 * p[0]![i]! + 3 * s * s * t * p[1]![i]! + 3 * s * t * t * p[2]![i]! + t ** 3 * p[3]![i]!);
      expect(Math.abs(Math.hypot(q[0]! - 1, q[1]! - 2) - 50)).toBeLessThan(2.5e-8);
    }
    const [c] = outlineCurves(sk([{ id: "a", type: "spline", from: [0, 0], to: [10, 0], poles: [[2, 5], [5, 7], [8, 5]] }, { id: "b", type: "line", from: [10, 0], to: [0, 0] }]));
    expect(c!.outer.map((x) => x.element)).toEqual(["b", "a"]); // turned to run counter-clockwise
    expect(c!.outer[1]!.poles).toHaveLength(6); // two cubic spans joined smoothly
  });
});

/** Fitting a side to its guides is seconds of arithmetic in loftSkin itself (2.2 s of the bend's; the volume check 0.13 s, batch 45 K): a busy laptop took it over 5 s. */
const GUIDED = 30_000;

describe("loftSkin (Niulang 0241)", () => {
  it("straight ends square: two equal squares make the box, with a side per edge", () => {
    const s = loftSkin([rect(20, 20, 0), rect(20, 20, 20)], { start: 1, end: 1 });
    expect(volume(s)).toBeCloseTo(8000, 6);
    expect(s.patches.map((p) => p.element)).toEqual(["l0", "l1", "l2", "l3"]);
  });
  it("leaves its ends square: the first step off each section is along its normal", () => {
    const s = loftSkin([rect(20, 20, 0), rect(20, 20, 20, 10)], { start: 1, end: 2 });
    for (const p of s.patches) p.poles[0]!.forEach((a, j) => {
      const b = p.poles[1]![j]!, y = p.poles[p.poles.length - 2]![j]!, z = p.poles[p.poles.length - 1]![j]!;
      expect(Math.hypot(b[0] - a[0], b[1] - a[1])).toBeLessThan(1e-9);
      expect(Math.hypot(z[0] - y[0], z[1] - y[1])).toBeLessThan(1e-9);
      expect((z[2] - y[2]) / (b[2] - a[2])).toBeCloseTo(2, 6); // the strength
    });
    expect(volume(s)).toBeCloseTo(8000, 4); // every slice is still the 20 × 20 square
  });
  it("a circle to a point, square and round: a half ball within 0.1 %", () => {
    const s = loftSkin([circle(10, 0), tip(10)], { start: 1, end: 1 });
    expect(s.end).toBeUndefined();
    expect(volume(s) / ((2 / 3) * Math.PI * 1000)).toBeCloseTo(1, 3);
  });
  it("follows its guides: round sections stay round and take the guide's bulge", () => {
    for (const guides of [[bulge(1)], [bulge(1), bulge(-1)]]) expect(volume(loftSkin([circle(10, 0), circle(10, 30)], { guides }))).toBeCloseTo(BULGED, 1);
    const straight = (s: number) => sk([{ id: "g", type: "line", from: [s * 10, 0], to: [s * 10, 30] }], YZ, `y${s}`);
    // Bulging only sideways: ellipses, π·r·10.
    expect(volume(loftSkin([circle(10, 0), circle(10, 30)], { guides: [bulge(1), straight(1), bulge(-1), straight(-1)] }))).toBeCloseTo(Math.PI * 10 * 30 * 12, 1);
    // A middle section on the guides changes nothing.
    expect(volume(loftSkin([circle(10, 0), circle(13, 15), circle(10, 30)], { guides: [bulge(1), bulge(-1)] }))).toBeCloseTo(BULGED, 1);
  }, GUIDED);
  it("guides round a bend: a quarter ring, and a ball from arcs to a point", () => {
    const up = sk([{ id: "c", type: "circle", center: [0, 0], radius: 10 }], { origin: [30, 0, 30], normal: [1, 0, 0], xDir: [0, 1, 0] }, "turned");
    const arc = (x: number, z: number) => sk([{ id: "g", type: "arc", from: [x, 0], to: [30, z], center: [30, 0], ccw: false }], XZ, `arc ${x}`);
    const s = loftSkin([circle(10, 0), up], { guides: [arc(10, 20), arc(-10, 40)] });
    expect(volume(s)).toBeCloseTo((2 * Math.PI ** 2 * 30 * 100) / 4, 1);
    expect(s.patches).toHaveLength(1);
    const dome = (x: number) => sk([{ id: "g", type: "arc", from: [x, 0], to: [0, 10], center: [0, 0], ccw: x > 0 }], XZ, `dome ${x}`);
    expect(volume(loftSkin([circle(10, 0), tip(10)], { guides: [dome(10), dome(-10)] }))).toBeCloseTo((2 / 3) * Math.PI * 1000, 1);
  }, GUIDED);
  it("says in words what's wrong, where and by how much", () => {
    expect(() => loftSkin([circle(10, 0), circle(9, 30)], { guides: [bulge(1)] })).toThrow("guide 1 (right) misses section 2 (circle 30) by 1 mm, at (10, 0, 30)");
    expect(() => loftSkin([circle(10, 0), circle(10, 40)], { guides: [bulge(1)] })).toThrow("guide 1 (right) stops 10 mm before section 2 (circle 40)");
    expect(() => loftSkin([circle(10, 0), circle(10, 30)], { guides: [sk([{ id: "a", type: "line", from: [10, 0], to: [12, 15] }, { id: "b", type: "line", from: [12, 15], to: [10, 30] }], XZ, "bent")] })).toThrow("guide 1 (bent) has a corner at (12, 0, 15)");
    expect(() => loftSkin([circle(10, 0), tip(10), circle(10, 30)], { end: 1 })).toThrow("only the first or the last section can be one");
    expect(() => loftSkin([tip(0), tip(10)], { end: 1 })).toThrow("both sections are points");
    expect(() => loftSkin([circle(10, 0), circle(10, 30)], { start: 1, guides: [bulge(1)] })).toThrow("the guides say how it leaves its ends");
    expect(() => loftSkin([circle(10, 0), circle(10, 30)], { start: 0 })).toThrow("above 0 and up to 10 (it's 0)");
  });
});

describe("sweepSkin (Niulang 0241)", () => {
  const bend = sk([{ id: "a", type: "line", from: [0, 0], to: [0, 20] }, { id: "b", type: "arc", from: [0, 20], to: [30, 50], center: [30, 20], ccw: false }], XZ, "bend");
  it("twists, grows and keeps holes: the volumes of the hand calculation", () => {
    expect(volume(sweepSkin(rect(20, 10, 0), { paths: [line(40)] }, { twist: 180 }))).toBeCloseTo(8000, 0);
    expect(volume(sweepSkin(rect(20, 10, 0), { paths: [line(40)] }, { scale: 0.5 }))).toBeCloseTo((8000 * (1 + 0.5 + 0.25)) / 3, 4);
    // Pappus: the middle stays on the path.
    expect(volume(sweepSkin(rect(6, 4, 0), { paths: [bend] }, { twist: 90 }))).toBeCloseTo(24 * (20 + 15 * Math.PI), 0);
    const tube = sk([{ id: "o", type: "circle", center: [0, 0], radius: 4 }, { id: "i", type: "circle", center: [0, 0], radius: 2 }], at(0));
    const s = sweepSkin(tube, { paths: [bend] }, { scale: 1.5 });
    expect(s.loops).toBe(2);
    expect(volume(s) / ((12 * Math.PI * (20 + 15 * Math.PI) * (1 + 1.5 + 2.25)) / 3)).toBeCloseTo(1, 4);
  });
  it("follows a guide: grown so the outline stays on it", () => {
    expect(volume(sweepSkin(circle(10, 0), { paths: [line(30)] }, { guide: bulge(1) }))).toBeCloseTo(BULGED, 1);
    expect(() => sweepSkin(circle(10, 0), { paths: [line(40)] }, { guide: bulge(1) })).toThrow("the guide (right) ends at (10, 0, 30)");
    expect(() => sweepSkin(circle(9, 0), { paths: [line(30)] }, { guide: bulge(1) })).toThrow("starts 1 mm from the profile's outline, at (10, 0, 0)");
  });
  it("a path of two sketches in different planes joins in either order; a gap is named", () => {
    const A = sk([{ id: "a", type: "line", from: [0, 0], to: [0, 20] }, { id: "b", type: "arc", from: [0, 20], to: [10, 30], center: [10, 20], ccw: false }], XZ, "up");
    const B = sk([{ id: "a", type: "line", from: [10, 0], to: [20, 0] }, { id: "b", type: "arc", from: [20, 0], to: [30, 10], center: [20, 10], ccw: true }], at(30), "over");
    expect(pathOrder([B, A], [0, 0, 0]).map((x) => `${x.sketch}${x.element.id}`)).toEqual(["1a", "1b", "0a", "0b"]);
    const s = sweepSkin(circle(2, 0), { paths: [B, A] }, { scale: 1.0000001 });
    expect(volume(s)).toBeCloseTo(4 * Math.PI * (30 + 10 * Math.PI), 0);
    expect(() => pathOrder([A, { ...B, plane: at(35) }])).toThrow("over is 5 mm away from the rest");
  });
  it("a curve through points passes through them; a helix carries its profile facing the axis", () => {
    const c = curveThrough([[0, 0, 0], [0, 0, 10], [10, 5, 20]]);
    expect(c.poles[0]).toEqual([0, 0, 0]);
    expect(c.mults).toEqual([4, 2, 4]);
    expect(() => curveThrough([[0, 0, 0], [0, 0, 0]])).toThrow("points 1 and 2 of the path are the same place");
    const wire = sk([{ id: "c", type: "circle", center: [20, 0], radius: 2 }], XZ);
    const s = sweepSkin(wire, { helix: { pitch: 10, height: 30, radius: 20, axis: { origin: [0, 0, 0], dir: [0, 0, 1] }, xDir: [1, 0, 0] } }, { scale: 0.5 });
    // The profile stands upright, not square to the helix: its area counts by the cosine of the climb.
    expect(volume(s) / ((4 * Math.PI * 2 * Math.PI * 20 * 3 * (1 + 0.5 + 0.25)) / 3)).toBeCloseTo(1, 3);
  });
  it("refuses a corner and a bend too tight for the profile, with the place and the sizes", () => {
    const L = (els: unknown[]) => ({ paths: [sk(els, XZ, "path")] });
    expect(() => sweepSkin(circle(2, 0), L([{ id: "a", type: "line", from: [0, 0], to: [0, 20] }, { id: "b", type: "line", from: [0, 20], to: [20, 20] }]), { twist: 10 })).toThrow("the path has a corner at (0, 0, 20), between a and b");
    expect(() => sweepSkin(circle(8, 0), L([{ id: "a", type: "line", from: [0, 0], to: [0, 20] }, { id: "b", type: "arc", from: [0, 20], to: [5, 25], center: [5, 20], ccw: false }]), { twist: 10 })).toThrow(/bends too tightly .* the bend is R 5 mm there and the profile reaches 8 mm/);
  });
  it("checkSweep: a tight bend and a path back through itself are refused with the place; near misses, gaps and rings aren't (rn2)", () => {
    const side = (r: number) => sk([{ id: "c", type: "circle", center: [0, 0], radius: r }], { origin: [0, 0, 0] as [number, number, number], normal: [1, 0, 0] as [number, number, number], xDir: [0, 1, 0] as [number, number, number] });
    const loop = (up: number) => ({ paths: [sk([{ id: "a", type: "line", from: [0, 0], to: [30, 0] }, { id: "b", type: "arc", from: [30, 0], to: [20, 10], center: [30, 10], ccw: true }, { id: "e", type: "line", from: [20, 10], to: [20, up] }], at(0), "loop")] });
    expect(() => checkSweep(side(2), loop(-20))).toThrow(/the path comes back through itself near \((19\.\d+|20|20\.\d+), (-?0(\.\d+)?), 0\)/);
    expect(() => checkSweep(side(2), loop(0))).toThrow("comes back through itself"); // it ends inside its first leg
    expect(() => checkSweep(side(2), loop(5))).not.toThrow();
    expect(() => sweepSkin(side(2), loop(-20), { twist: 20 })).toThrow("comes back through itself");
    const L = { paths: [sk([{ id: "a", type: "line", from: [0, 0], to: [0, 20] }, { id: "b", type: "arc", from: [0, 20], to: [5, 25], center: [5, 20], ccw: false }], XZ, "path")] };
    expect(() => checkSweep(circle(8, 0), L)).toThrow(/bends too tightly .* the bend is R 5 mm there and the profile reaches 8 mm into it/);
    expect(() => checkSweep(circle(5, 0), L)).not.toThrow(); // it touches the bend's centre: whole
    // A guide through the path, where the profile would shrink to nothing.
    expect(() => sweepSkin(circle(4, 0), { paths: [line(20)] }, { guide: sk([{ id: "g", type: "line", from: [4, 0], to: [-4, 20] }], XZ, "g") })).toThrow(/meets the path at \(0, 0, 10\)/);
    // A twisted ring's two ends would lie on each other: a crack through the solid.
    expect(() => sweepSkin(circle(4, 0), { paths: [sk([{ id: "p", type: "circle", center: [20, 0], radius: 20 }], XZ, "ring")] }, { twist: 90 })).toThrow(/closes on itself.*Leave a gap/);
    // A ring, and one with a gap narrower than the bar.
    const bar = sk([{ id: "c", type: "circle", center: [20, 0], radius: 2 }], XZ);
    expect(() => checkSweep(bar, { paths: [circle(20, 0)] })).not.toThrow();
    const a = 0.02;
    expect(() => checkSweep(bar, { paths: [sk([{ id: "g", type: "arc", from: [20, 0], to: [20 * Math.cos(a), -20 * Math.sin(a)], center: [0, 0], ccw: true }], at(0))] })).not.toThrow();
  });
});
