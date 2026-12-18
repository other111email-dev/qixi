import { describe, expect, it } from "vitest";
import { junctionNeeded, segmentJunctions, tidyJunctions } from "./junctions.ts";
import type { SheetDoc } from "./model.ts";

const doc = (wires: [number, number, number, number][], junctions: { x: number; y: number }[] = []): SheetDoc =>
  ({ file: "s", uuid: "u", libSymbols: {}, symbols: [], wires: wires.map(([ax, ay, bx, by], i) => ({ uuid: `w${i}`, a: { x: ax, y: ay }, b: { x: bx, y: by } })), junctions, noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 } }) as SheetDoc;

describe("junction rule (KiCad 9.0.8 JUNCTION_HELPERS::AnalyzePoint)", () => {
  it("a wire ending on the middle of another wire is a T: junction", () => {
    expect(junctionNeeded(doc([[0, 0, 10, 0], [5, 0, 5, 5]]), { x: 5, y: 0 })).toBe(true);
  });
  it("a corner (two wire ends) is not; three wire ends are", () => {
    expect(junctionNeeded(doc([[0, 0, 5, 0], [5, 0, 5, 5]]), { x: 5, y: 0 })).toBe(false);
    expect(junctionNeeded(doc([[0, 0, 5, 0], [5, 0, 5, 5], [5, 0, 10, 0]]), { x: 5, y: 0 })).toBe(true);
  });
  it("two wires just crossing are not; an existing dot isn't added twice", () => {
    expect(junctionNeeded(doc([[0, 0, 10, 0], [5, -5, 5, 5]]), { x: 5, y: 0 })).toBe(false);
    expect(junctionNeeded(doc([[0, 0, 10, 0], [5, 0, 5, 5]], [{ x: 5, y: 0 }]), { x: 5, y: 0 })).toBe(false);
  });
  it("two wires leaving in the same direction count once", () => {
    expect(junctionNeeded(doc([[0, 0, 5, 0], [5, 0, 10, 0], [5, 0, 10, 0]]), { x: 5, y: 0 })).toBe(false);
  });

  it("tidying drops a dot that's no longer needed and adds missing ones (KiCad's clean-up)", () => {
    const d = doc([[0, 0, 10, 0]], [{ x: 5, y: 0 }]); // a dot left behind after its branch was removed
    tidyJunctions(d);
    expect(d.junctions).toEqual([]);
    const t = doc([[0, 0, 10, 0], [5, 0, 5, 5]]);
    tidyJunctions(t);
    expect(t.junctions).toEqual([{ x: 5, y: 0 }]);
  });

  it("buses count apart from wires; a bus entry on a bus needs no dot, a bus T does (D0089)", () => {
    const d = doc([]);
    d.buses = [{ uuid: "b0", a: { x: 0, y: 0 }, b: { x: 20, y: 0 } }];
    d.busEntries = [{ uuid: "e0", at: { x: 5.08, y: 0 }, size: { x: 2.54, y: 2.54 } }];
    d.wires = [{ uuid: "w0", a: { x: 7.62, y: 2.54 }, b: { x: 7.62, y: 10 } }];
    expect(junctionNeeded(d, { x: 5.08, y: 0 })).toBe(false);
    expect(junctionNeeded(d, { x: 7.62, y: 2.54 })).toBe(false);
    d.buses.push({ uuid: "b1", a: { x: 10, y: 0 }, b: { x: 10, y: 10 } });
    expect(junctionNeeded(d, { x: 10, y: 0 })).toBe(true);
    // A wire crossing a bus is not a bus T.
    d.wires.push({ uuid: "w1", a: { x: 15, y: -5 }, b: { x: 15, y: 0 } });
    expect(junctionNeeded(d, { x: 15, y: 0 })).toBe(false);
    tidyJunctions(d);
    expect(d.junctions).toEqual([{ x: 10, y: 0 }]);
  });
});

/** The tidy as it was before its point index (e15, D0487): junctionNeeded asked at every point. */
function tidyByScan(doc: SheetDoc): void {
  const pins: { x: number; y: number }[] = [];
  doc.junctions = doc.junctions.filter((j) => junctionNeeded({ ...doc, junctions: doc.junctions.filter((x) => x !== j) }, j, pins));
  for (const w of [...doc.wires, ...(doc.buses ?? [])]) for (const p of [w.a, w.b]) if (junctionNeeded(doc, p, pins)) doc.junctions.push({ x: p.x, y: p.y });
}

describe("tidyJunctions with its point index gives the scan's answer (e15, D0487)", () => {
  it("on random tangles of wires, buses, bus entries and dots", () => {
    let seed = 7;
    const rnd = (n: number) => ((seed = (seed * 1103515245 + 12345) % 2 ** 31), seed % n);
    const g = (n: number) => rnd(n) * 2.54 - 20; // on a grid that crosses the index's cells and goes negative
    let nonEmpty = 0;
    for (let t = 0; t < 300; t++) {
      const wires: [number, number, number, number][] = [];
      for (let i = 0; i < 2 + rnd(14); i++) {
        const x = g(12), y = g(12), l = g(12) + 20;
        const k = rnd(5);
        wires.push(k < 2 ? [x, y, x + l, y] : k < 4 ? [x, y, x, y + l] : k === 4 && rnd(2) ? [x, y, x + l, y + l] : [x, y, x, y]);
      }
      const dots = Array.from({ length: rnd(4) }, () => ({ x: g(12), y: g(12) }));
      if (dots.length && rnd(2)) dots.push({ ...dots[0]! }); // two dots on one spot
      const d = doc(wires, dots);
      d.buses = Array.from({ length: rnd(3) }, (_, i) => ({ uuid: `b${i}`, a: { x: g(12), y: g(12) }, b: { x: g(12), y: g(12) } })) as SheetDoc["buses"];
      d.busEntries = Array.from({ length: rnd(3) }, (_, i) => ({ uuid: `e${i}`, at: { x: g(12), y: g(12) }, size: { x: 2.54, y: rnd(2) ? 2.54 : -2.54 } })) as SheetDoc["busEntries"];
      const a = JSON.parse(JSON.stringify(d)) as SheetDoc, b = JSON.parse(JSON.stringify(d)) as SheetDoc;
      tidyJunctions(a);
      tidyByScan(b);
      expect(a.junctions, `case ${t}`).toEqual(b.junctions);
      nonEmpty += a.junctions.length ? 1 : 0;
    }
    expect(nonEmpty).toBeGreaterThan(50); // the cases do have dots to keep and add
  });
});

describe("dots after drawing a segment (KiCad 9.0.8 finishSegments / GetNeededJunctions; batch 33 x1)", () => {
  it("a wire drawn through another wire's end gets the dot that makes the T connect", () => {
    const d = doc([[5, 0, 5, 5], [0, 0, 10, 0]]); // the stub first, then the wire across its end
    expect(segmentJunctions(d, { x: 0, y: 0 }, { x: 10, y: 0 })).toEqual([{ x: 5, y: 0 }]);
  });
  it("its own end on another wire's middle, as before", () => {
    const d = doc([[0, 0, 10, 0], [5, 0, 5, 5]]);
    expect(segmentJunctions(d, { x: 5, y: 0 }, { x: 5, y: 5 })).toEqual([{ x: 5, y: 0 }]);
  });
  it("crossing a wire, running past a corner, or a point already dotted: no dot", () => {
    expect(segmentJunctions(doc([[5, -5, 5, 5], [0, 0, 10, 0]]), { x: 0, y: 0 }, { x: 10, y: 0 })).toEqual([]);
    expect(segmentJunctions(doc([[5, 0, 5, 5], [0, 0, 10, 0]], [{ x: 5, y: 0 }]), { x: 0, y: 0 }, { x: 10, y: 0 })).toEqual([]);
    // A label alone on the wire is a connection point but not a direction (AnalyzePoint ignores labels).
    const l = doc([[0, 0, 10, 0]]);
    l.labels = [{ uuid: "l0", kind: "local", text: "A", at: { x: 5, y: 0 }, angle: 0, size: 1.27 }] as SheetDoc["labels"];
    expect(segmentJunctions(l, { x: 0, y: 0 }, { x: 10, y: 0 })).toEqual([]);
  });
  it("a pin or a bus entry's wire end on the wire's middle", () => {
    expect(segmentJunctions(doc([[0, 0, 10, 0]]), { x: 0, y: 0 }, { x: 10, y: 0 }, [{ x: 5, y: 0 }])).toEqual([{ x: 5, y: 0 }]);
    const d = doc([[7.62, 2.54, 7.62, 10], [0, 2.54, 20, 2.54]]);
    d.buses = [{ uuid: "b0", a: { x: 0, y: 0 }, b: { x: 20, y: 0 } }];
    d.busEntries = [{ uuid: "e0", at: { x: 5.08, y: 0 }, size: { x: 2.54, y: 2.54 } }];
    expect(segmentJunctions(d, { x: 0, y: 2.54 }, { x: 20, y: 2.54 })).toEqual([{ x: 7.62, y: 2.54 }]);
  });
});
