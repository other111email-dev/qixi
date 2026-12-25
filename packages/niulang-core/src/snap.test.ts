// Snap fits (batch 44 n3, Niulang 0252): the outlines, the strain and what it's compared with, the format.
import { describe, expect, it } from "vitest";
import { FEATURE_SCHEMA_VERSION, parseFeature, refsUsed } from "./features.ts";
import type { RefGeometry } from "./format.ts";
import { MATERIALS } from "./params.ts";
import { planeFrame, type Sketch } from "./sketch.ts";
import { alongOf, badSnap, catchOutline, clipOutline, snapEstimate, snapFrame, snapStrain } from "./snap.ts";

const n = { along: 5, length: 12, thickness: 1.2, width: 6, hook: 1, gap: 0.2, leadIn: 30 };
const face = { type: "plane", origin: [50, 40, 20], normal: [0, 0, -1] } as RefGeometry;
const wall = { type: "plane", origin: [2, 7, 3], normal: [1, 0, 0] } as RefGeometry & { type: "plane" };
const corners = (s: Sketch) => { const f = planeFrame(s.plane); return s.elements.map((e) => (e.type === "line" ? [0, 1, 2].map((i) => +(f.origin[i]! + f.x[i]! * e.from[0] + f.y[i]! * e.from[1]).toFixed(6) + 0) : [])); };

describe("snap fits", () => {
  it("the frame: from the corner of the two planes, `along` read as the model's own coordinate", () => {
    const f = snapFrame(face, wall, 5);
    expect(f.origin.map((x) => +x.toFixed(9))).toEqual([2, 5, 20]);
    expect(alongOf(f, [2, 5, 20])).toBe(5);
    expect(() => snapFrame(face, { ...wall, normal: [1, 0, 0.01] }, 0)).toThrow(/square/);
    expect(() => snapFrame({ type: "axis", origin: [0, 0, 0], dir: [0, 0, 1], radius: 1 } as never, wall, 0)).toThrow(/flat/);
  });
  it("the clip clears the wall by the gap and its hook goes in by hook − gap; the catch is one gap larger all round", () => {
    const f = snapFrame(face, wall, 5), clip = corners(clipOutline("c", f, n)), c = corners(catchOutline("k", f, n));
    const ramp = 1 / Math.tan(Math.PI / 6), r = (x: number) => +x.toFixed(6);
    expect(clip).toEqual([[2.2, 5, 20], [2.2, 5, 8], [1.2, 5, 8], [2.2, 5, r(8 - ramp)], [3.4, 5, r(8 - ramp)], [3.4, 5, 20]]);
    for (const p of c) expect(p[0]).toBe(2);
    expect([...new Set(c.map((p) => p[1]))].sort()).toEqual([1.8, 8.2]);
    expect(Math.max(...c.map((p) => p[2]!))).toBe(8.2);
    expect(Math.min(...c.map((p) => p[2]!))).toBe(r(8 - ramp - 0.2));
    // The other three ways round (a wall facing −x, along x): the same sizes.
    for (const w of [{ ...wall, normal: [-1, 0, 0] }, { ...wall, normal: [0, 1, 0] }, { ...wall, normal: [0, -1, 0] }]) {
      const g = snapFrame(face, w as never, 5);
      expect(corners(catchOutline("k", g, n)).map((p) => alongOf(g, p as never)).sort()[0]).toBeCloseTo(1.8, 6);
    }
  });
  it("the strain is the guide's: y = 0.67 ε l² / h, turned round", () => {
    const e = snapStrain(n);
    expect(e).toBeCloseTo((1.5 * 0.8 * 1.2) / 144, 12);
    expect((0.67 * e * n.length ** 2) / n.thickness).toBeCloseTo(0.8, 1);
  });
  it("compared with a cited strain or with nothing", () => {
    expect(snapEstimate(n, MATERIALS.pc)).toMatchObject({ verdict: "ok", allowed: { once: 0.04, often: 0.024 } });
    expect(snapEstimate({ ...n, length: 7 }, MATERIALS.pc).verdict).toBe("once");
    expect(snapEstimate({ ...n, length: 5 }, MATERIALS.pc).verdict).toBe("over");
    const pla = snapEstimate(n, MATERIALS.pla);
    expect(pla).toMatchObject({ verdict: "unknown" });
    expect(pla.allowed).toBeUndefined();
    expect(pla.text).toMatch(/No allowed strain with a source for PLA/);
    expect(snapEstimate(n, undefined).text).toMatch(/Set the part's material.*An estimate/);
    // Only what a source prints: a new entry needs one too.
    for (const m of Object.values(MATERIALS)) if (m.snap) expect(m.snap.source.length).toBeGreaterThan(20);
  });
  it("numbers that make no clip are said in words", () => {
    expect(badSnap(n)).toBeUndefined();
    expect(badSnap({ ...n, hook: 0.2 })).toMatch(/deeper than the gap/);
    expect(badSnap({ ...n, leadIn: 90 })).toMatch(/lead-in/);
    expect(badSnap({ ...n, width: 0 })).toMatch(/width/);
    expect(badSnap({ ...n, thickness: NaN })).toMatch(/thickness/);
  });
  it("format 20: a file from v19 reads unchanged, both kinds read back", () => {
    expect(FEATURE_SCHEMA_VERSION).toBe(22);
    const pad = { id: "p", kind: "feature", schemaVersion: 19, title: "Pad", body: "b", feature: "pad", sketch: "s", length: 3, provenance: { by: "Ben" } };
    expect(parseFeature(pad)).toEqual(parseFeature({ ...pad, schemaVersion: 21 }));
    const clip = parseFeature({ ...n, id: "c", kind: "feature", schemaVersion: 20, title: "Snap clip 1", body: "lid", feature: "snap-clip", face: "ref-a", wall: "ref-b", provenance: { by: "Ben" } });
    expect(refsUsed(clip)).toEqual(["ref-a"]);
    const k = parseFeature({ id: "k", kind: "feature", schemaVersion: 20, title: "Snap catch 1", body: "box", feature: "snap-catch", clip: { body: "lid", feature: "c" }, wall: "ref-b", provenance: { by: "Ben" } });
    expect(k).toMatchObject({ through: false });
    expect(refsUsed(k)).toEqual(["ref-b"]);
  });
});
