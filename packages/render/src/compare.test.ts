/**
 * The drawing check (batch 32 g11, D0509): plain code, so the same port gives the same answer, a
 * port drawn on its original scores 1, and a moved part is named with the move that fits it.
 */
import { describe, expect, it } from "vitest";
import { compareToOriginal, dropFrame, type Ink, inkFromRgba, type PageMapping, skewAngle } from "./compare.ts";
import type { Prim } from "./scene.ts";

const W = 0.1524;
/** A part: a box with two pin sticks, as a symbol draws it. */
function part(id: string, x: number, y: number): Prim[] {
  const ref = { kind: "symbol" as const, id };
  return [
    { t: "line", pts: [{ x: x - 2, y: y - 4 }, { x: x + 2, y: y - 4 }, { x: x + 2, y: y + 4 }, { x: x - 2, y: y + 4 }], closed: true, width: W, role: "body", ref },
    { t: "line", pts: [{ x, y: y - 4 }, { x, y: y - 7.62 }], width: W, role: "pin", ref },
    { t: "line", pts: [{ x, y: y + 4 }, { x, y: y + 7.62 }], width: W, role: "pin", ref },
    { t: "text", at: { x: x + 4, y }, text: "R1", size: 1.27, angle: 0, h: "left", v: "center", bold: false, italic: false, role: "reference", ref },
  ];
}
const wire = (id: string, ax: number, ay: number, bx: number, by: number): Prim => ({ t: "line", pts: [{ x: ax, y: ay }, { x: bx, y: by }], width: W, role: "wire", ref: { kind: "wire", id } });

/** The "original": the prims drawn into an ink bitmap through the mapping (as a clean PDF would give). */
function draw(prims: Prim[], map: PageMapping, px: number, page: { w: number; h: number }): Ink {
  const w = Math.round(page.w * px), h = Math.round(page.h * px);
  const data = new Uint8Array(w * h);
  const toPx = (q: { x: number; y: number }) => ({ x: ((q.x - map.x) / map.k) * px, y: ((q.y - map.y) / map.k) * px });
  for (const p of prims) {
    if (p.t !== "line") continue;
    const pts = p.pts.map(toPx);
    const n = p.closed ? pts.length : pts.length - 1;
    for (let i = 0; i < n; i++) {
      const a = pts[i]!, b = pts[(i + 1) % pts.length]!;
      const steps = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y)) + 1;
      for (let s = 0; s <= steps; s++) {
        const x = Math.round(a.x + ((b.x - a.x) * s) / steps), y = Math.round(a.y + ((b.y - a.y) * s) / steps);
        // Two pixels thick, as a plotted line is.
        for (const [dx, dy] of [[0, 0], [1, 0], [0, 1]] as const) if (x + dx < w && y + dy < h && x + dx >= 0 && y + dy >= 0) data[(y + dy) * w + x + dx] = 1;
      }
    }
  }
  return { w, h, data };
}

// An A4 page in PDF points, at its true size.
const PAGE = { w: 842, h: 595 };
const MAP: PageMapping = { k: 25.4 / 72, x: 0, y: 0 };
const PX = 1.5;
const circuit = (dx = 0): Prim[] => [...part("s1", 100 + dx, 80), ...part("s2", 160, 80), wire("w1", 100 + dx, 72.38, 160, 72.38), wire("w2", 160, 87.62, 160, 120)];
const names = { s1: "R1", s2: "R2" };

describe("compareToOriginal", () => {
  const original = draw(circuit(), MAP, PX, PAGE);

  it("a port drawn on its original scores 1, nothing off, nothing missing, proportions agree", () => {
    const r = compareToOriginal(circuit(), original, MAP, { px: PX, page: PAGE, names });
    expect(r.score).toBeGreaterThan(0.97);
    expect(r.off).toEqual([]);
    expect(r.missing).toEqual([]);
    expect(r.proportions.agree).toBe(true);
    expect(r.checked).toBe(4); // two parts, two wire stretches
    expect(r.toleranceMm).toBeCloseTo(0.02 * 297, 0);
  });

  it("is the same every time", () => {
    const a = compareToOriginal(circuit(12), original, MAP, { px: PX, page: PAGE, names });
    const b = compareToOriginal(circuit(12), original, MAP, { px: PX, page: PAGE, names });
    expect({ ...a, diff: undefined }).toEqual({ ...b, diff: undefined });
    // Every value of the picture, compared in place: spreading both into arrays of over a million for toEqual took over
    // 40 % of the test's time, and a busy laptop took it past its 5 s (batch 45 K).
    expect(b.diff.data.length).toBe(a.diff.data.length);
    expect(a.diff.data.findIndex((v, i) => v !== b.diff.data[i])).toBe(-1);
  });

  it("a part moved 12 mm is off, with the move that fits it, and its old place is missing", () => {
    const r = compareToOriginal(circuit(12), original, MAP, { px: PX, page: PAGE, names });
    expect(r.score).toBeLessThan(0.95);
    const r1 = r.off.find((o) => o.what === "R1");
    expect(r1).toBeDefined();
    expect(r1!.move!.x).toBeCloseTo(-12, -0.5);
    expect(Math.abs(r1!.move!.y)).toBeLessThan(2);
    expect(r.off.find((o) => o.what === "R2")).toBeUndefined();
    expect(r.missing.length).toBeGreaterThan(0);
    // The missing place is where R1 is on the original (x ≈ 100 mm).
    expect(r.missing.some((m) => m.box.x < 100 && m.box.x + m.box.w > 98)).toBe(true);
    // The difference picture has both colours.
    expect(r.diff.data.includes(2)).toBe(true);
    expect(r.diff.data.includes(3)).toBe(true);
  });

  it("a port drawn at the wrong scale: the proportions differ", () => {
    const big = circuit().map((p) => (p.t === "line" ? { ...p, pts: p.pts.map((q) => ({ x: 50 + (q.x - 50) * 1.3, y: 50 + (q.y - 50) * 1.3 })) } : p));
    const r = compareToOriginal(big, original, MAP, { px: PX, page: PAGE, names });
    expect(r.proportions.agree).toBe(false);
    expect(r.proportions.ratio.w).toBeGreaterThan(1.2);
  });

  it("text is left out both ways; ignored places are left out", () => {
    const withNote = [...circuit(), { t: "line" as const, pts: [{ x: 200, y: 150 }, { x: 260, y: 150 }], width: W, role: "note" as const }];
    const orig2 = draw(withNote, MAP, PX, PAGE);
    expect(compareToOriginal(circuit(), orig2, MAP, { px: PX, page: PAGE }).missing.length).toBe(1);
    const ignore = [{ x: 190 / MAP.k, y: 140 / MAP.k, w: 80 / MAP.k, h: 20 / MAP.k }];
    const r = compareToOriginal(circuit(), orig2, MAP, { px: PX, page: PAGE, ignore });
    expect(r.missing).toEqual([]);
    expect(r.score).toBeGreaterThan(0.97);
  });
});

describe("dropFrame", () => {
  it("removes a border, keeps a circuit with long rails", () => {
    const frame: Prim = { t: "line", pts: [{ x: 5, y: 5 }, { x: 292, y: 5 }, { x: 292, y: 205 }, { x: 5, y: 205 }], closed: true, width: W, role: "note" };
    // A circuit spanning the page both ways, but not along every edge: an L of rails.
    const rails: Prim[] = [wire("a", 20, 20, 280, 20), wire("b", 20, 20, 20, 190)];
    const ink = draw([frame, ...rails], MAP, PX, PAGE);
    const { ink: out, frame: found } = dropFrame(ink);
    expect(found).toBe(true);
    const left = out.data.reduce((n, v) => n + v, 0);
    expect(left).toBe(draw(rails, MAP, PX, PAGE).data.reduce((n, v) => n + v, 0));
    expect(dropFrame(draw(rails, MAP, PX, PAGE)).frame).toBe(false);
  });

  it("takes a title block joined to the border with it, and keeps a circuit touching the border elsewhere", () => {
    const frame: Prim = { t: "line", pts: [{ x: 5, y: 5 }, { x: 292, y: 5 }, { x: 292, y: 205 }, { x: 5, y: 205 }], closed: true, width: W, role: "note" };
    // A title block in the bottom-right corner, its lines joined to the border (KiCad draws it so).
    const title: Prim[] = [wire("t1", 200, 175, 292, 175), wire("t2", 200, 175, 200, 205), wire("t3", 200, 190, 292, 190)];
    // A connector block on the left border (Altium's input connector), wired into the circuit.
    const circuit: Prim[] = [wire("c1", 5, 60, 30, 60), wire("c2", 30, 60, 30, 100), wire("c3", 5, 100, 30, 100), wire("c4", 30, 80, 120, 80)];
    const { ink: out } = dropFrame(draw([frame, ...title, ...circuit], MAP, PX, PAGE));
    const at = (x: number, y: number) => out.data[Math.round(((y - MAP.y) / MAP.k) * PX) * out.w + Math.round(((x - MAP.x) / MAP.k) * PX)];
    expect(at(240, 175)).toBe(0); // the title block went
    expect(at(240, 190)).toBe(0);
    expect(at(80, 80)).toBe(1); // the circuit stays
    expect(at(30, 90)).toBe(1);
  });
});

describe("ink and straightening", () => {
  it("a clean page: dark is ink, light fills aren't; a photo: darker than its neighbourhood", () => {
    const rgba = new Uint8ClampedArray(4 * 4 * 4).fill(255);
    rgba.set([0, 0, 0, 255], 0); // black
    rgba.set([255, 255, 194, 255], 4); // KiCad's pale yellow body fill
    rgba.set([0, 132, 0, 255], 8); // a green wire
    const ink = inkFromRgba(rgba, 4, 4, true);
    expect([...ink.data.slice(0, 3)]).toEqual([1, 0, 1]);
  });

  it("finds how far a page of lines is turned", () => {
    const w = 600, h = 400, data = new Uint8Array(w * h);
    const a = (3 * Math.PI) / 180;
    for (let row = 40; row < 360; row += 40) for (let x = 20; x < 580; x++) {
      const y = Math.round(row + (x - 300) * Math.tan(a));
      if (y >= 0 && y < h) data[y * w + x] = 1;
    }
    expect(skewAngle({ w, h, data })).toBeCloseTo(3, 0);
    expect(skewAngle(draw(circuit(), MAP, PX, PAGE))).toBe(0);
  });
});
