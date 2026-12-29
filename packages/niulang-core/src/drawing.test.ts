/**
 * Drawings without the engine (Niulang D0174–D0178): view directions, layout by projection angle and scale,
 * the format's migration, dimensions on a made-up box's views, and the DXF / PDF / SVG writers read back.
 */
import { describe, expect, it } from "vitest";
import { type AnchorGeom, type DimAnchor, type DrawingNode, drawingWords, layout, migrateDrawing, notesFit, renderDrawing, textWidth, viewPoint, viewUp, VIEW_DIRS, wrapText } from "./drawing.ts";
import { drawingSvg, readDxf, writeDxf, writePdf } from "./drawing-out.ts";
import type { HlrView } from "./engine.ts";

/** A 40 × 20 × 10 box at the origin with a Ø8 hole along Z at (20, 10): its views as hlr would give them (visible outlines only). */
function boxViews(): Record<string, HlrView> {
  const rect = (id: string, x0: number, y0: number, x1: number, y1: number, extra: HlrView["lines"] = []): HlrView => ({
    id,
    lines: [
      { kind: "sharp", visible: true, pts: [[x0, y0], [x1, y0]] }, { kind: "sharp", visible: true, pts: [[x1, y0], [x1, y1]] },
      { kind: "sharp", visible: true, pts: [[x1, y1], [x0, y1]] }, { kind: "sharp", visible: true, pts: [[x0, y1], [x0, y0]] }, ...extra,
    ],
    box: [[x0, y0], [x1, y1]],
  });
  const circle = Array.from({ length: 65 }, (_, i) => [20 + 4 * Math.cos((i / 64) * 2 * Math.PI), 10 + 4 * Math.sin((i / 64) * 2 * Math.PI)] as [number, number]);
  return {
    front: rect("front", 0, 0, 40, 10),
    top: rect("top", 0, 0, 40, 20, [{ kind: "sharp", visible: true, pts: circle, circle: { c: [20, 10], r: 4, full: true } }]),
    right: rect("right", 0, 0, 20, 10),
    iso: rect("iso", -10, -10, 30, 20),
  };
}

const node = (over: Partial<DrawingNode> = {}): DrawingNode => migrateDrawing({ id: "d", kind: "drawing", title: "Box", item: "box", views: ["front", "top", "right", "iso"].map((k) => ({ id: k, kind: k })), titleBlock: { title: "Box" }, ...over });

const refs: Record<string, AnchorGeom> = {
  bottom: { kind: "plane", origin: [20, 10, 0], normal: [0, 0, -1], name: "Bottom" },
  top: { kind: "plane", origin: [20, 10, 10], normal: [0, 0, 1], name: "Top" },
  left: { kind: "plane", origin: [0, 10, 5], normal: [-1, 0, 0], name: "Left" },
  hole: { kind: "axis", origin: [20, 10, 5], dir: [0, 0, 1], radius: 4, name: "Hole" },
};
const resolve = (a: DimAnchor): AnchorGeom => {
  if ("point" in a) return { kind: "point", at: a.point, name: "pt" };
  const g = refs[a.ref];
  if (!g) throw new Error(`no ref ${a.ref}`);
  return g;
};

describe("drawings (D0174–D0178)", () => {
  it("views look the way TechDraw's do: front from −Y with Z up, top from +Z with Y up, right from +X with Y to the right", () => {
    expect(viewUp("front")).toEqual([0, 0, 1]);
    expect(viewUp("top")).toEqual([0, 1, 0]);
    expect(viewPoint([1, 2, 3], "right")).toEqual([2, 3]);
    expect(VIEW_DIRS.iso.dir.map((x) => +x.toFixed(4))).toEqual([0.5774, -0.5774, 0.5774]);
  });

  it("third angle puts top above front and right on the right; first angle the other way; the scale is the largest that fits", () => {
    const boxes = Object.fromEntries(Object.entries(boxViews()).map(([k, v]) => [k, v.box]));
    const t = layout(node(), boxes);
    const at = (L: typeof t, id: string) => L.views.find((v) => v.id === id)!.at;
    expect(at(t, "top")[1]).toBeGreaterThan(at(t, "front")[1]);
    expect(at(t, "right")[0]).toBeGreaterThan(at(t, "front")[0]);
    expect(t.scale).toBe(2);
    expect(t.fits).toBe(true);
    const f = layout(node({ projection: "first" }), boxes);
    expect(at(f, "top")[1]).toBeLessThan(at(f, "front")[1]);
    expect(at(f, "right")[0]).toBeLessThan(at(f, "front")[0]);
    expect(layout(node({ scale: 0.5 }), boxes).scale).toBe(0.5);
  });

  it("the format: a node with no version read as v1 (and migrated to v3), a newer one refused", () => {
    const { schemaVersion: _v, notes: _n, of: _o, ...raw } = node();
    expect(migrateDrawing(raw).schemaVersion).toBe(5);
    expect(migrateDrawing(raw).sheet).toBe("A4");
    expect(() => migrateDrawing({ ...raw, schemaVersion: 6 })).toThrow("format v6; this Niulang reads up to v5");
  });

  it("an id that isn't letters, digits, - and _ is refused on read: exports are named after it (batch 36 Y review)", () => {
    for (const id of ["../../x", "a/b", "", "a b"]) expect(() => node({ id })).toThrow(/a drawing id is letters, digits, - and _/);
    expect(node({ id: "harness-ecc83_w1-2" }).id).toBe("harness-ecc83_w1-2");
  });

  it("dimensions: a thickness between two faces, a hole's Ø end-on and across, lost ones say why", () => {
    const d = node({ dimensions: [
      { id: "d1", type: "linear", view: "front", a: { ref: "bottom" }, b: { ref: "top" } },
      { id: "d2", type: "diameter", view: "top", a: { ref: "hole" } },
      { id: "d3", type: "diameter", view: "front", a: { ref: "hole" } },
      { id: "d4", type: "linear", view: "front", a: { ref: "left" }, b: { ref: "hole" } },
      { id: "d5", type: "linear", view: "top", a: { ref: "top" }, b: { ref: "bottom" } },
      { id: "d6", type: "linear", view: "front", a: { ref: "gone" }, b: { ref: "top" } },
      { id: "d7", type: "radius", view: "iso", a: { ref: "hole" } },
    ] });
    const r = renderDrawing(d, boxViews(), resolve);
    const by = Object.fromEntries(r.dims.map((x) => [x.id, x]));
    expect(by.d1).toMatchObject({ state: "ok", text: "10", value: 10 });
    expect(by.d2).toMatchObject({ state: "ok", text: "Ø8" });
    expect(by.d3).toMatchObject({ state: "ok", text: "Ø8" });
    expect(by.d4).toMatchObject({ state: "ok", text: "20" });
    expect(by.d5).toMatchObject({ state: "lost" });
    expect(by.d5!.why).toContain("isn't seen edge-on in the top view");
    expect(by.d6!.why).toBe("no ref gone");
    expect(by.d7!.why).toContain("not the isometric");
    // Ø8 across the hole in the front view: the dimension line runs along X (across the axis), outside the view.
    const texts = r.prims.filter((p) => p.t === "text" && p.text === "Ø8");
    expect(texts).toHaveLength(2);
  });

  it("DXF, PDF and SVG carry the lines and the numbers", () => {
    const d = node({ dimensions: [{ id: "d1", type: "linear", view: "front", a: { ref: "bottom" }, b: { ref: "top" } }, { id: "d2", type: "diameter", view: "top", a: { ref: "hole" } }] });
    const r = renderDrawing(d, boxViews(), resolve);
    const x = readDxf(writeDxf(r));
    expect(x.version).toBe("AC1009");
    expect(x.entities.filter((e) => e.type === "LINE" && e.layer === "VISIBLE")).toHaveLength(16);
    expect(x.entities.filter((e) => e.type === "CIRCLE" && e.layer === "VISIBLE").map((e) => Number(e.codes[40]![0]))).toEqual([8]); // r 4 at 2:1
    expect(x.entities.filter((e) => e.type === "TEXT").map((e) => e.codes[1]![0])).toEqual(expect.arrayContaining(["10", "%%c8", "Box", "FRONT"]));
    expect(x.entities.filter((e) => e.type === "SOLID").length).toBe(4);
    const pdf = Array.from(writePdf(r, "Box"), (c) => String.fromCharCode(c)).join(""); // latin1; portable package has no TextDecoder type (D0019)
    expect(pdf.startsWith("%PDF-1.4")).toBe(true);
    expect(pdf).toContain("(\\3308) Tj");
    expect(pdf).toMatch(/\/MediaBox \[0 0 841\.89 595\.276\]/);
    // The xref offsets point at the objects.
    const xref = Number(/startxref\n(\d+)/.exec(pdf)![1]);
    expect(pdf.slice(xref, xref + 4)).toBe("xref");
    const off = [...pdf.slice(xref).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
    off.forEach((o, i) => expect(pdf.slice(o, o + `${i + 1} 0 obj`.length)).toBe(`${i + 1} 0 obj`));
    const svg = drawingSvg(r, { ids: true });
    expect(svg).toContain('data-view="top" data-line="4"');
    expect(svg).toContain(">Ø8</text>");
  });

  it("format v2: a v1 drawing gains empty notes; notes are drawn numbered beside the title block and wrap (D0201)", () => {
    const v1 = migrateDrawing({ id: "d", kind: "drawing", schemaVersion: 1, title: "Box", item: "box", views: [{ id: "front", kind: "front" }], titleBlock: { title: "Box" } });
    expect(v1.schemaVersion).toBe(5);
    expect(v1.notes).toEqual([]);
    expect(() => migrateDrawing({ ...v1, schemaVersion: 6 })).toThrow(/format v6; this Niulang reads up to v5/);
    const long = "Break all sharp edges and remove burrs, 0.2 × 45° unless the drawing says otherwise";
    const d = node({ notes: [{ text: "未注倒角 C0.5", by: "Ben" }, { text: long }], titleBlock: { title: "支架 Bracket" } });
    const r = renderDrawing(d, boxViews(), resolve);
    const texts = r.prims.filter((p): p is Extract<typeof p, { t: "text" }> => p.t === "text");
    expect(texts.map((t) => t.text)).toEqual(expect.arrayContaining(["NOTES", "1.", "未注倒角 C0.5", "2.", "支架 Bracket"]));
    const first = texts.find((t) => t.text === "未注倒角 C0.5")!;
    // Bottom left, beside the 180 mm title block and below the views' area.
    expect(first.at[0]).toBeLessThan(297 - 10 - 180);
    expect(first.at[1]).toBeLessThan(10 + 36 + 4);
    // The long note wraps at words, each line within the block's width.
    const lines = wrapText(long, 3, 297 - 20 - 180 - 14);
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.join(" ")).toBe(long);
    for (const l of lines) expect(textWidth(l, 3)).toBeLessThanOrEqual(297 - 20 - 180 - 14);
    // Chinese wraps between characters.
    expect(wrapText("零件表面不得有划痕碰伤等缺陷", 3, 20).every((l) => textWidth(l, 3) <= 20)).toBe(true);
    expect(drawingWords(d, r)).toContain("notes: 1. 未注倒角 C0.5 2. Break all");
    expect(notesFit(d)).toBe(true);
    const many = node({ notes: Array.from({ length: 20 }, (_, i) => ({ text: `Note ${i + 1}` })) });
    expect(notesFit(many)).toBe(false);
    expect(drawingWords(many, renderDrawing(many, boxViews(), resolve))).toContain("don't all fit");
  });

  it("PDF without a CJK font: the Chinese is left out, the rest kept; a Chinese title goes in the info as UTF-16", () => {
    const d = node({ notes: [{ text: "未注倒角 C0.5" }] });
    const pdf = Array.from(writePdf(renderDrawing(d, boxViews(), resolve), "支架"), (c) => String.fromCharCode(c)).join("");
    expect(pdf).toContain("(C0.5) Tj");
    expect(pdf).not.toContain("/F3");
    expect(pdf).toContain("/Title <FEFF652F67B6>");
  });
});

