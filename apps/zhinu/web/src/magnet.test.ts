import { pinPoints, type Point, type SheetDoc } from "@zhinu/core";
import { describe, expect, it } from "vitest";
import { GRID, magnet, snap } from "./magnet.ts";

/** magnet as it was before its index (e15, D0487): every anchor and wire scanned. */
function magnetByScan(doc: SheetDoc, p: Point, pxPerMm: number, opts: { labels?: boolean; buses?: boolean } = {}): Point {
  const tol = Math.max(GRID / 2, 8 / pxPerMm);
  const anchors = [...pinPoints(doc), ...doc.wires.flatMap((w) => [w.a, w.b]), ...doc.junctions, ...(opts.labels === false ? [] : doc.labels.map((l) => l.at))];
  let best: Point | undefined, bestD = tol;
  for (const a of anchors) {
    const d = Math.hypot(a.x - p.x, a.y - p.y);
    if (d < bestD) (best = a), (bestD = d);
  }
  if (best) return { x: best.x, y: best.y };
  const g = snap(p);
  for (const w of doc.wires) {
    if (w.a.x === w.b.x && Math.abs(p.x - w.a.x) < tol && g.y >= Math.min(w.a.y, w.b.y) && g.y <= Math.max(w.a.y, w.b.y)) return { x: w.a.x, y: g.y };
    if (w.a.y === w.b.y && Math.abs(p.y - w.a.y) < tol && g.x >= Math.min(w.a.x, w.b.x) && g.x <= Math.max(w.a.x, w.b.x)) return { x: g.x, y: w.a.y };
  }
  return g;
}

describe("magnet with its index snaps as the scan did (e15, D0487)", () => {
  it("random wires, dots and labels; pointers anywhere; zoomed in and out", () => {
    let seed = 3;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31), seed / 2 ** 31);
    for (let t = 0; t < 60; t++) {
      const g = () => Math.round(rnd() * 40) * 1.27 - 10;
      const wires = Array.from({ length: 30 }, (_, i) => {
        const a = { x: g(), y: g() }, l = Math.round(rnd() * 10) * 1.27;
        return { uuid: `w${i}`, a, b: rnd() < 0.5 ? { x: a.x + l, y: a.y } : { x: a.x, y: a.y + l } };
      });
      const doc = { file: "s", uuid: "u", libSymbols: {}, symbols: [], wires, junctions: [{ x: g(), y: g() }], noConnects: [], labels: [{ uuid: "l", kind: "local", text: "A", at: { x: g(), y: g() }, angle: 0, size: 1.27 }], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 } } as unknown as SheetDoc;
      for (let k = 0; k < 40; k++) {
        const p = { x: rnd() * 52 - 12, y: rnd() * 52 - 12 };
        for (const z of [1, 4, 40]) expect(magnet(doc, p, z), `case ${t}.${k} at ${z} px/mm`).toEqual(magnetByScan(doc, p, z));
      }
    }
  });
});
