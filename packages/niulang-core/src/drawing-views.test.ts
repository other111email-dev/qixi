/**
 * Section, detail and broken-out views without the engine (Niulang 0245): where a section looks from, details clipped
 * from their parent, hatching measured by its area, lost refs in words, the layout, format v5, and the writers.
 */
import { describe, expect, it } from "vitest";
import { type AnchorGeom, type DimAnchor, type DrawingNode, drawingWords, migrateDrawing, renderDrawing } from "./drawing.ts";
import { drawingSvg, readDxf, writeDxf, writePdf } from "./drawing-out.ts";
import { crossesItself, hatchLines, nextLetter, outlineOf, resolveViews, viewScale, withDetails } from "./drawing-views.ts";
import type { HlrView } from "./engine.ts";

type P = [number, number];
const box = (id: string, x0: number, y0: number, x1: number, y1: number, extra: Partial<HlrView> = {}): HlrView => ({
  id, box: [[x0, y0], [x1, y1]], ...extra,
  lines: [[[x0, y0], [x1, y0]], [[x1, y0], [x1, y1]], [[x1, y1], [x0, y1]], [[x0, y1], [x0, y0]]].map((pts) => ({ kind: "sharp" as const, visible: true, pts: pts as P[] })).concat((extra.lines ?? []) as never),
});
const loop = (...p: P[]): P[][] => p.map((a, i) => [a, p[(i + 1) % p.length]!]);
const circle = (c: P, r: number): P[] => Array.from({ length: 65 }, (_, i) => [c[0] + r * Math.cos((i / 64) * 2 * Math.PI), c[1] + r * Math.sin((i / 64) * 2 * Math.PI)]);

const refs: Record<string, AnchorGeom> = {
  hole: { kind: "axis", origin: [20, 10, 5], dir: [0, 0, 1], radius: 4, name: "Hole" },
  far: { kind: "axis", origin: [30, 20, 5], dir: [0, 0, 1], radius: 2, name: "Far hole" },
  shaft: { kind: "axis", origin: [5, 10, 5], dir: [1, 0, 0], radius: 5, name: "Shaft" },
  left: { kind: "plane", origin: [0, 10, 5], normal: [-1, 0, 0], name: "Left" },
  right: { kind: "plane", origin: [40, 10, 5], normal: [1, 0, 0], name: "Right" },
};
const resolve = (a: DimAnchor): AnchorGeom => {
  if ("point" in a) return { kind: "point", at: a.point, name: "a point" };
  const g = refs[a.ref];
  if (!g) throw new Error(`${a.ref} is gone from the part`);
  return g;
};
const STD = ["front", "top", "right", "iso"].map((k) => ({ id: k, kind: k }));
const node = (more: unknown[] = [], over: Record<string, unknown> = {}): DrawingNode => migrateDrawing({ id: "d", kind: "drawing", title: "Box", item: "box", titleBlock: { title: "Box" }, views: [...STD, ...more], ...over });
const section = (id: string, of: string, s: Record<string, unknown>, over: Record<string, unknown> = {}) => ({ id, kind: "section", of, letter: id.toUpperCase(), section: s, ...over });
const detail = (id: string, of: string, d: Record<string, unknown>, over: Record<string, unknown> = {}) => ({ id, kind: "detail", of, letter: id.toUpperCase(), detail: d, ...over });

/** The 40 × 20 × 10 box with a Ø8 hole at (20, 10): the section through the hole's axis, seen from the right, is two 6 × 10 pieces. */
const views = (): Record<string, HlrView> => ({
  front: box("front", 0, 0, 40, 10),
  top: box("top", 0, 0, 40, 20, { lines: [{ kind: "sharp", visible: true, pts: circle([20, 10], 4), circle: { c: [20, 10], r: 4, full: true } }] }),
  right: box("right", 0, 0, 20, 10),
  iso: box("iso", -10, -10, 30, 20),
  a: box("a", 0, 0, 20, 10, { faces: [{ cut: 0, shape: 0, area: 120, edges: [...loop([0, 0], [6, 0], [6, 10], [0, 10]), ...loop([14, 0], [20, 0], [20, 10], [14, 10])] }] }),
});

describe("section, detail and broken-out views (Niulang 0245)", () => {
  it("a section looks from the parent's right (upright) or from above (level), and from the other side when flipped", () => {
    const at = (s: Record<string, unknown>, of = "front") => resolveViews(node([section("a", of, s)]), resolve).a!;
    // Upright in the front view: the right view's own directions; level: the top view's.
    expect(at({ through: { ref: "hole" }, line: "vertical" }).frame).toEqual({ dir: [1, 0, 0], xDir: [0, 1, 0] });
    expect(at({ through: { ref: "hole" }, line: "horizontal" }).frame).toEqual({ dir: [0, 0, 1], xDir: [1, 0, 0] });
    expect(at({ through: { ref: "hole" }, line: "vertical", flip: true }).frame).toEqual({ dir: [-1, 0, 0], xDir: [0, -1, 0] });
    expect(at({ through: { ref: "hole" }, line: "horizontal", flip: true }).frame).toEqual({ dir: [0, 0, -1], xDir: [1, 0, 0] });
    // Level in the top view: as the front view, so the part stands upright; flipped from the back.
    expect(at({ through: { ref: "hole" }, line: "horizontal" }, "top").frame).toEqual({ dir: [0, -1, 0], xDir: [1, 0, 0] });
    expect(at({ through: { ref: "hole" }, line: "horizontal", flip: true }, "top").frame.dir).toEqual([0, 1, 0]);
    // What is on the eye's side of the plane is taken away.
    expect(at({ through: { ref: "hole" } }).cuts).toEqual([{ origin: [20, 10, 5], normal: [1, 0, 0] }]);
  });

  it("a detail's letter goes where no line of the view is", () => {
    // Round the box's top right corner region: up and right at 45° the letter would sit on the corner.
    for (const [x, y] of [[33, 13], [20, 10], [6, 14], [34, 5]] as P[]) {
      const d = node([detail("b", "top", { around: { point: [x, y, 10] }, radius: 4 })]);
      const R = resolveViews(d, resolve), r = renderDrawing(d, withDetails(R, views()), resolve, R);
      const t = r.prims.find((p) => p.t === "text" && p.text === "B") as { at: P; size: number };
      const mid: P = [t.at[0], t.at[1] + t.size * 0.36];
      for (const l of r.lines.filter((q) => q.view === "top")) for (let i = 0; i + 1 < l.pts.length; i++) for (let k = 0; k <= 200; k++) {
        const [a, b] = [l.pts[i]!, l.pts[i + 1]!], q: P = [a[0] + ((b[0] - a[0]) * k) / 200, a[1] + ((b[1] - a[1]) * k) / 200];
        expect(Math.abs(q[0] - mid[0]) > 1.5 || Math.abs(q[1] - mid[1]) > t.size / 2 + 1).toBe(true);
      }
    }
  });

  it("the line runs along a shaft seen from the side, or through two holes", () => {
    const along = resolveViews(node([section("a", "front", { through: { ref: "shaft" } })]), resolve).a!;
    expect(along.line).toMatchObject({ u: [1, 0], eye: [0, 1] });
    const both = resolveViews(node([section("a", "top", { through: { ref: "hole" }, to: { ref: "far" } })]), resolve).a!;
    expect(both.line!.u[0]).toBeCloseTo(Math.SQRT1_2, 12);
    expect(both.frame.dir[2]).toBe(0);
    expect(both.about).toBe("Hole and Far hole");
    // Both axes lie in the cutting plane.
    for (const r of ["hole", "far"]) {
      const o = (refs[r] as { origin: number[] }).origin;
      expect(o.reduce((s, x, i) => s + (x - both.cuts[0]!.origin[i]!) * both.frame.dir[i]!, 0)).toBeCloseTo(0, 12);
    }
    expect(resolveViews(node([section("a", "front", { through: { ref: "hole" }, to: { point: [20, 3, 5] } })]), resolve).a!.lost).toContain("the same place in the parent view");
  });

  it("a ref that goes makes the view lost, with why, and a detail of it too; the rest is still drawn", () => {
    const d = node([section("a", "top", { through: { ref: "gone" } }), detail("b", "a", { around: { ref: "hole" }, radius: 3 })]);
    const r = renderDrawing(d, views(), resolve);
    expect(r.resolved!.a!.lost).toBe("gone is gone from the part");
    expect(r.resolved!.b!.lost).toBe("Section A-A is lost");
    expect(drawingWords(d, r)).toContain("section A-A (a) of top LOST (gone is gone from the part)");
    expect(r.prims.some((p) => p.t === "text" && p.text === "SECTION A-A (LOST)")).toBe(true);
    expect(r.lines.some((l) => l.view === "top")).toBe(true);
  });

  it("hatching covers the cut material and nothing else: its length × spacing is the area", () => {
    const faces = views().a!.faces!;
    const h = hatchLines(faces, 1);
    // Every piece lies in one of the two walls, none in the hole between y 6 and 14.
    for (const [a, b] of h) expect(Math.max(a[0], b[0]) <= 6 + 1e-9 || Math.min(a[0], b[0]) >= 14 - 1e-9).toBe(true);
    const gap = Math.min(3, Math.max(1.2, 10 / 5));
    const inked = h.reduce((s, [a, b]) => s + Math.hypot(b[0] - a[0], b[1] - a[1]), 0) * gap;
    expect(Math.abs(inked - 120) / 120).toBeLessThan(0.1);
    // Two bodies: two directions; a 45° part isn't hatched along its own edges.
    const angle = ([a, b]: [P, P]) => Math.round((((Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI + 360) % 180) * 10) / 10;
    const two = hatchLines([{ ...faces[0]!, shape: 0 }, { ...faces[0]!, shape: 1 }], 1);
    expect([...new Set(two.map(angle))].sort((a, b) => a - b)).toEqual([45, 135]);
    // A section that cuts the second body alone hatches it as the section through both does.
    expect([...new Set(hatchLines([{ ...faces[0]!, shape: 1 }], 1).map(angle))]).toEqual([135]);
    const skew = hatchLines([{ cut: 0, shape: 0, area: 200, edges: loop([0, 0], [10, 10], [0, 20], [-10, 10]) }], 1);
    expect([...new Set(skew.map(angle))]).toEqual([60]);
  });

  it("a detail is its parent's lines clipped to the circle, larger; a cut circle stays an arc", () => {
    const d = node([detail("b", "top", { around: { ref: "hole" }, radius: 5 }), detail("c", "top", { around: { point: [24, 10, 0] }, radius: 3 })]);
    const p = withDetails(resolveViews(d, resolve), views());
    expect(p.b!.lines).toHaveLength(1); // the whole hole, none of the box
    expect(p.b!.lines[0]!.circle).toMatchObject({ full: true, r: 4 });
    const arc = p.c!.lines[0]!;
    expect(arc.circle).toEqual({ c: [20, 10], r: 4 });
    for (const q of arc.pts) {
      expect(Math.hypot(q[0] - 20, q[1] - 10)).toBeCloseTo(4, 9);
      expect(Math.hypot(q[0] - 24, q[1] - 10)).toBeLessThan(3 + 0.01);
    }
    // Where the two circles cross: 2·asin(3 / 8) of the hole's rim each side (its chord sampling aside).
    const span = 2 * Math.asin(3 / 8) * 2;
    const first = arc.pts[0]!, last = arc.pts[arc.pts.length - 1]!;
    expect(2 * Math.asin(Math.hypot(first[0] - last[0], first[1] - last[1]) / 8)).toBeCloseTo(span, 2);
    // The scale: twice the parent's, the next standard one up, or its own.
    expect(viewScale(d, d.views[4]!, 1)).toBe(2);
    expect(viewScale(d, d.views[4]!, 2)).toBe(5);
    expect(viewScale(d, { ...d.views[4]!, scale: 4 }, 2)).toBe(4);
    const r = renderDrawing(d, views(), resolve);
    expect(r.views.find((v) => v.id === "b")!.scale).toBeGreaterThanOrEqual(2 * r.scale);
  });

  it("the sheet: letters, arrows, SECTION A-A beside its parent, no two views on each other, all of it inside the frame", () => {
    const d = node([section("a", "front", { through: { ref: "hole" } }), detail("b", "top", { around: { ref: "hole" }, radius: 5 })]);
    const r = renderDrawing(d, views(), resolve);
    const texts = r.prims.flatMap((p) => (p.t === "text" ? [p.text] : []));
    expect(texts).toContain("SECTION A-A");
    expect(texts).toContain("DETAIL B");
    expect(texts.filter((t) => t === "A")).toHaveLength(2); // one at each end of the line
    expect(texts.filter((t) => t === "B")).toHaveLength(1);
    expect(r.prims.some((p) => p.t === "line" && p.pen === "chain")).toBe(true);
    expect(r.prims.some((p) => p.t === "line" && p.pen === "hatch")).toBe(true);
    expect(r.fits).toBe(true);
    const by = Object.fromEntries(r.views.map((v) => [v.id, v]));
    expect(by.a!.at[1]).toBeCloseTo(by.front!.at[1], 9); // on the front view's row
    expect(by.a!.at[0]).toBeGreaterThan(by.front!.at[0]);
    for (const x of r.views) for (const y of r.views) if (x.id < y.id) expect(x.box[1][0] <= y.box[0][0] || y.box[1][0] <= x.box[0][0] || x.box[1][1] <= y.box[0][1] || y.box[1][1] <= x.box[0][1]).toBe(true);
    for (const p of r.prims) if (p.t === "line") for (const q of [p.a, p.b]) { expect(q[0]).toBeGreaterThanOrEqual(10); expect(q[0]).toBeLessThanOrEqual(287); expect(q[1]).toBeGreaterThanOrEqual(10); expect(q[1]).toBeLessThanOrEqual(200); }
    expect(drawingWords(d, r)).toContain("section A-A (a) of front through Hole, cutting 120 mm² of material");
  });

  it("dimensions in a section and a detail follow the same refs; one outside the detail's circle says so", () => {
    const dims = [
      { id: "d1", type: "diameter", view: "a", a: { ref: "hole" } },
      { id: "d2", type: "diameter", view: "b", a: { ref: "hole" } },
      { id: "d3", type: "linear", view: "b", a: { ref: "left" }, b: { ref: "right" } },
    ];
    const r = renderDrawing(node([section("a", "front", { through: { ref: "hole" } }), detail("b", "top", { around: { ref: "hole" }, radius: 5 })], { dimensions: dims }), views(), resolve);
    expect(r.dims.map((x) => x.state)).toEqual(["ok", "ok", "lost"]);
    expect(r.dims[0]!.value).toBe(8);
    expect(r.dims[1]!.value).toBe(8);
    expect(r.dims[2]!.why).toBe("Left is outside detail b's circle");
  });

  it("a broken-out section's border is thin, its cut goes to the part's middle or to what is said", () => {
    const sq: P[] = [[2, 2], [8, 2], [8, 8], [2, 8]];
    const d = node([], { views: [{ id: "front", kind: "front", breakouts: [{ id: "b1", outline: sq }, { id: "b2", around: { ref: "hole" }, radius: 3, to: { ref: "far" } }] }] });
    const R = resolveViews(d, resolve, () => [20, 12, 5]);
    expect(R.front!.cuts[0]).toEqual({ origin: [20, 12, 5], normal: [0, -1, 0], inside: sq });
    expect(R.front!.cuts[1]!.origin).toEqual([30, 20, 5]);
    expect(R.front!.cuts[1]!.inside).toHaveLength(64);
    const f = views().front!;
    const p = { front: { ...f, lines: [...f.lines, { kind: "sharp" as const, visible: true, pts: [[2, 2], [8, 2]] as P[] }, { kind: "sharp" as const, visible: false, pts: [[2, 2], [2, 8]] as P[] }] } };
    const r = renderDrawing(d, p, resolve, R);
    expect(r.lines).toHaveLength(5); // the hidden one along the outline is dropped
    expect(r.lines[4]).toMatchObject({ pen: "thin", broken: "b1" });
    expect(drawingSvg(r, { ids: true })).toContain('data-broken="b1"');
  });

  it("an outline drawn by hand: ends joined, an overrun cut off, a scribble that closes nothing refused", () => {
    const round = (from: number, to: number): P[] => Array.from({ length: 80 }, (_, i) => { const a = from + ((to - from) * i) / 79; return [10 + (6 - i * 0.004) * Math.cos(a), 5 + (6 - i * 0.004) * Math.sin(a)]; });
    const open = outlineOf(round(0, 6), 0.1)!;
    expect(open.length).toBeGreaterThan(8);
    expect(open.length).toBeLessThan(60);
    const over = outlineOf([...round(0, 6.2), [16.5, 6], [17, 7]], 0.1)!; // run past its start, across it
    expect(over.every((p) => p[0] < 16.1)).toBe(true);
    expect(crossesItself(over)).toBe(false);
    expect(outlineOf([[0, 0], [5, 0], [10, 0.01]], 0.1)).toBeUndefined();
    expect(crossesItself([[0, 0], [2, 2], [2, 0], [0, 2]])).toBe(true);
  });

  it("format v5: a v4 drawing reads as it was; a section with no parent, a letter twice over and an outline-less cut are refused", () => {
    const v4 = { ...node(), schemaVersion: 4 };
    expect(migrateDrawing(v4)).toEqual({ ...node(), schemaVersion: 5 });
    expect(() => node([{ id: "a", kind: "section", letter: "A" }])).toThrow(/a section needs its parent view/);
    expect(() => node([], { views: [{ id: "iso", kind: "iso", breakouts: [{ id: "b1", outline: [[0, 0], [1, 0], [1, 1]] }] }] })).toThrow(/front, top and side views/);
    expect(() => node([], { views: [{ id: "front", kind: "front", breakouts: [{ id: "b1" }] }] })).toThrow(/an outline, or a circle/);
    expect(nextLetter([])).toBe("A");
    const many = [..."ABCDEFGH"].map((l) => ({ id: l, kind: "section" as const, letter: l }));
    expect(nextLetter(many)).toBe("J"); // no I
  });

  it("DXF, PDF and SVG carry the hatching, the cut's line and the letters", () => {
    const d = node([section("a", "front", { through: { ref: "hole" } })]);
    const r = renderDrawing(d, views(), resolve);
    const n = r.prims.filter((p) => p.t === "line" && p.pen === "hatch").length;
    expect(n).toBeGreaterThan(5);
    const x = readDxf(writeDxf(r));
    expect(x.layers).toEqual(expect.arrayContaining(["HATCH", "SECTION_LINE", "SECTION_ENDS"]));
    expect(x.entities.filter((e) => e.layer === "HATCH" && e.type === "LINE")).toHaveLength(n);
    expect(x.entities.filter((e) => e.layer === "SECTION_ENDS")).toHaveLength(2);
    expect(x.entities.filter((e) => e.type === "TEXT").map((e) => e.codes[1]![0])).toEqual(expect.arrayContaining(["A", "SECTION A-A"]));
    const pdf = Array.from(writePdf(r, "Box"), (c) => String.fromCharCode(c)).join("");
    expect(pdf).toContain("[8 1.2 1 1.2] 0 d");
    expect(pdf).toContain("0.13 w");
    expect(pdf).toContain("(SECTION A-A) Tj");
    const svg = drawingSvg(r, { ids: true });
    expect(svg).toContain('stroke-dasharray="8 1.2 1 1.2"');
    expect(svg).toContain('data-name="a">SECTION A-A</text>');
  });
});
