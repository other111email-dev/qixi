/**
 * The copper of a board as resistance, solver input and results (D0535), without the solvers: against values worked out
 * by hand (length over conductivity times cross-section). The programs' own check is packages/server's.
 */
import { describe, expect, it, vi } from "vitest";
import { collectDrcItems, type DrcItem } from "../drc.ts";
import { type Layout, topCell } from "../model.ts";
import { type Polys, type Pt, subtract, unionAll } from "../poly.ts";
import { clockAmpBoard } from "../route-fixtures.ts";
import { JLC_4LAYER } from "../tech.ts";
import {
  asGiven, barResistance, boardStack, type CapLayer, type CapMesh, capacitanceCannot, capacitanceOf, inPieces, meshLayers, PARASITICS_CALCULATION, poursUnfit, copperInSimulation, type NetParasitics, capacitanceSetup, COPPER_SIGMA, copperKey, engineering, inductanceSetup, netCopper, netResistance, panelArgs, planeAreas, PLATING_NM, readBars, readPanels, sideBySide, writeBars, writePanels,
} from "./index.ts";
import { Net, UNSETTLED } from "./network.ts";
import { simpler, trapezoids } from "./trapezoids.ts";

const mm = (v: number) => Math.round(v * 1e6);
const P = (x: number, y: number) => ({ x: mm(x), y: mm(y) });
const T = 35e-6;
const track = (net: string, layer: string, w: number, ...pts: [number, number][]): DrcItem => ({
  id: `t${pts.join()}`, label: "", kind: "track", layer, net, node: `t${pts.join()}`, width: mm(w),
  feature: { segs: pts.slice(1).map((p, i) => [P(...pts[i]!), P(...p)]), r: mm(w / 2) },
});
const rect = (x0: number, y0: number, x1: number, y1: number): Polys => [[P(x0, y0), P(x1, y0), P(x1, y1), P(x0, y1)]];
const pad = (net: string, owner: string, number: string, layer: string, x: number, y: number, s = 0.2): DrcItem => ({
  id: `${owner}.${number}`, label: "", kind: "pad", layer, net, node: `pad ${owner}.${number}`, owner,
  feature: { rings: rect(x - s / 2, y - s / 2, x + s / 2, y + s / 2), r: 0 },
  pad: { number, kind: "smd", shape: "rect", size: { w: mm(s), h: mm(s) }, mask: true } as DrcItem["pad"],
} as DrcItem);
const zone = (net: string, layer: string, polys: Polys): DrcItem => ({ id: `z${net}${layer}`, label: "", kind: "zone", layer, net, node: `z${net}${layer}`, feature: { rings: polys, r: 0 } });
const via = (net: string, layer: string, x: number, y: number): DrcItem => ({ id: `v${layer}`, label: "", kind: "via", layer, net, node: "v", drill: { w: mm(0.3), h: mm(0.3) }, feature: { segs: [[P(x, y), P(x, y)]], r: mm(0.25) } });
const two = boardStack(clockAmpBoard().technology), four = boardStack(JLC_4LAYER);
const ohm = (len: number, w: number) => (len * 1e-3) / (COPPER_SIGMA * w * 1e-3 * T);

/** The answer, or the test fails with the reason there is none. */
const ohms = (items: DrcItem[], stack = two) => {
  const r = netResistance(items, stack, "A");
  if ("why" in r) throw new Error(r.why);
  expect(r.within).toBeLessThanOrEqual(1);
  return r;
};
const between = (items: DrcItem[], stack = two) => ohms(items, stack).ohms[0]![1]!;
/** Ohms of a square of this copper. */
const SQ = 1 / (COPPER_SIGMA * T);
const box = (o: string, x0: number, y0: number, x1: number, y1: number): DrcItem => ({ ...pad("A", o, "1", "F.Cu", 0, 0), id: o, node: `pad ${o}`, feature: { rings: rect(x0, y0, x1, y1), r: 0 } });
const halfCircle = (r: number, w: number, n: number): DrcItem[] => {
  const p = Array.from({ length: n + 1 }, (_, i): [number, number] => [r * Math.cos((Math.PI * i) / n), r * Math.sin((Math.PI * i) / n)]);
  // A track each, as KiCad's arcs arrive.
  return p.slice(1).map((q, i) => track("A", "F.Cu", w, p[i]!, q));
};

describe("resistance of copper (D0535), against formulas", () => {
  it("a straight track between two pads: its length outside them", () => {
    const r = ohms([pad("A", "R1", "1", "F.Cu", 0, 0), pad("A", "R2", "1", "F.Cu", 10, 0), track("A", "F.Cu", 0.2, [0, 0], [10, 0])]);
    expect(r.pins).toEqual(["R1.1", "R2.1"]);
    expect(r.ohms[0]![1]! / ohm(9.8, 0.2)).toBeCloseTo(1, 3);
  });
  it("a branch joined in the middle of a track, and a pin no copper reaches", () => {
    const r = ohms([
      pad("A", "R1", "1", "F.Cu", 0, 0), pad("A", "R2", "1", "F.Cu", 10, 0), pad("A", "R3", "1", "F.Cu", 5, 5), pad("A", "R4", "1", "F.Cu", 20, 20),
      track("A", "F.Cu", 0.2, [0, 0], [10, 0]), track("A", "F.Cu", 0.2, [5, 0], [5, 5]),
    ]);
    const at = (a: string, b: string) => r.ohms[r.pins.indexOf(a)]![r.pins.indexOf(b)]!;
    // The corner is less than its centre lines' length by up to half a square.
    expect(at("R1.1", "R3.1") / ohm(4.9 + 4.9, 0.2)).toBeGreaterThan(0.98);
    expect(at("R1.1", "R3.1") / ohm(4.9 + 4.9, 0.2)).toBeLessThan(1);
    // The branch widens the track where it joins.
    expect(at("R1.1", "R2.1") / ohm(9.8, 0.2)).toBeGreaterThan(0.98);
    expect(at("R1.1", "R2.1") / ohm(9.8, 0.2)).toBeLessThan(1);
    expect(at("R1.1", "R4.1")).toBeNull();
  });
  it("a via: the copper on its hole's wall over the board's thickness, and tracks on both sides of it", () => {
    const items = [pad("A", "R1", "1", "F.Cu", 0, 0, 0.6), pad("A", "R2", "1", "B.Cu", 0, 0, 0.6), via("A", "F.Cu", 0, 0), via("A", "B.Cu", 0, 0)];
    const f = two.copper[0]!, b = two.copper[1]!, len = ((f.top + f.bottom) / 2 - (b.top + b.bottom) / 2) * 1e-9;
    const wall = len / (COPPER_SIGMA * Math.PI * (PLATING_NM * 1e-9) * (0.3e-3 + PLATING_NM * 1e-9));
    expect(between(items) / wall).toBeCloseTo(1, 6);
    const long = [pad("A", "R1", "1", "F.Cu", -5, 0), pad("A", "R2", "1", "B.Cu", 5, 0), via("A", "F.Cu", 0, 0), via("A", "B.Cu", 0, 0), track("A", "F.Cu", 0.5, [-5, 0], [0, 0]), track("A", "B.Cu", 0.5, [0, 0], [5, 0])];
    // The via is as wide as the track, so the current runs straight up to near it.
    expect(between(long) / (2 * ohm(4.7, 0.5) + wall)).toBeGreaterThan(0.99);
    expect(between(long) / (2 * ohm(4.7, 0.5) + wall)).toBeLessThan(1.04);
  });
  it("a curve in short pieces: a ring's exact π / ln(outer / inner) squares, however it is cut (0 Ω before)", () => {
    for (const [w, n] of [[1, 20], [1, 60], [0.25, 40], [0.25, 200]] as const) {
      const want = (SQ * Math.PI) / Math.log((3 + w / 2) / (3 - w / 2));
      expect(between([box("R1", -3.6, -0.1, -2.4, 0), box("R2", 2.4, -0.1, 3.6, 0), ...halfCircle(3, w, n)]) / want, `${w} mm in ${n}`).toBeGreaterThan(0.985);
      expect(between([box("R1", -3.6, -0.1, -2.4, 0), box("R2", 2.4, -0.1, 3.6, 0), ...halfCircle(3, w, n)]) / want, `${w} mm in ${n}`).toBeLessThan(1.015);
    }
  });
  it("a track drawn twice, and two that overlap, are one piece of copper", () => {
    const ends = [pad("A", "R1", "1", "F.Cu", 0, 0), pad("A", "R2", "1", "F.Cu", 10, 0)], one = track("A", "F.Cu", 0.2, [0, 0], [10, 0]);
    expect(between([...ends, one, one]) / ohm(9.8, 0.2)).toBeCloseTo(1, 3);
    expect(between([...ends, track("A", "F.Cu", 0.2, [0, 0], [7, 0]), track("A", "F.Cu", 0.2, [3, 0], [10, 0])]) / ohm(9.8, 0.2)).toBeCloseTo(1, 3);
  });
  it("a neck between two pours is found wherever it lies", () => {
    for (const w of [0.2, 0.3, 0.45]) {
      const all = Array.from({ length: 8 }, (_, k) => {
        const y = 0.07 * k;
        return between([box("J1", -40, -20, -39, 20), box("J2", 49, -20, 50, 20), zone("A", "F.Cu", unionAll([rect(-40, -20, 0, 20), rect(-0.1, y - w / 2, 10.1, y + w / 2), rect(10, -20, 50, 20)]))]);
      });
      // The neck alone, 10 mm by w, and what the pours add on their way to it: some, but under a tenth.
      for (const v of all) expect(v / ohm(10, w)).toBeGreaterThan(1);
      for (const v of all) expect(v / ohm(10, w)).toBeLessThan(1.25);
      expect(Math.max(...all) / Math.min(...all)).toBeLessThan(1.02);
    }
  });
  it("pours as narrow as 0.1 mm: length over width", () => {
    for (const w of [0.1, 0.15, 0.25, 0.35, 4]) expect(between([box("J1", 0, -3, 1, 3), box("J2", 10, -3, 11, 3), zone("A", "F.Cu", rect(0, -w / 2, 11, w / 2))]) / ohm(9, w), `${w} mm`).toBeCloseTo(1, 3);
  });
  it("a right-angled corner counts 0.559 squares", () => {
    // Moore 1986 and others: the exact value for a corner between two strips of the same width.
    const items = [box("J1", 0, -0.25, 0.2, 0.25), box("J2", 9.75, 9.8, 10.25, 10), zone("A", "F.Cu", unionAll([rect(0, -0.25, 10.25, 0.25), rect(9.75, -0.25, 10.25, 10)]))];
    expect(between(items) / (SQ * ((9.55 + 9.55) / 0.5 + 0.559))).toBeCloseTo(1, 2);
  });
  it("two round pads far apart in a wide pour: arccosh(distance / diameter) / π squares", () => {
    const disc = (o: string, x: number): DrcItem => ({ ...pad("A", o, "1", "F.Cu", 0, 0), id: o, node: `pad ${o}`, feature: { segs: [[P(x, 0), P(x, 0)]], r: mm(0.5) } });
    const v = between([disc("J1", -5), disc("J2", 5), zone("A", "F.Cu", rect(-150, -150, 150, 150))]);
    expect(v / ((SQ * Math.acosh(10)) / Math.PI)).toBeGreaterThan(0.98);
    expect(v / ((SQ * Math.acosh(10)) / Math.PI)).toBeLessThan(1.02);
  });
  // A pin through the board: its pads, and its hole.
  const pin = (o: string, x: number, y: number, size: number, drill: number, number = "1"): DrcItem[] => {
    const at = (r: number) => ({ segs: [[P(x, y), P(x, y)] as [Pt, Pt]], r: mm(r) }), node = `pad ${o}.${number} ${x}`;
    return [...four.copper.map((l): DrcItem => ({ ...pad("A", o, number, l.id, x, y), id: `${node}@${l.id}`, node, drill: { w: mm(drill), h: mm(drill) }, feature: at(size / 2) })), { id: `${node} hole`, label: "", kind: "hole", layer: "*", net: "A", node, plated: true, feature: at(drill / 2) }];
  };
  const through = (x: number, y: number) => four.copper.map((l) => ({ ...via("A", l.id, x, y), id: `v${x},${y}${l.id}`, node: `v${x},${y}` }));
  const inner = four.copper[1]!, isq = 1 / (COPPER_SIGMA * (inner.top - inner.bottom) * 1e-9), wall = PLATING_NM / 1e6;
  const round = (r: number, n = 720): Polys => [Array.from({ length: n }, (_, i) => P(r * Math.cos((2 * Math.PI * i) / n), r * Math.sin((2 * Math.PI * i) / n)))];
  /** A hole's wall between two copper layers, all around at once. */
  const barrel = (from: number, to: number, drill: number) => {
    const mid = (k: number) => ((four.copper[k]!.top + four.copper[k]!.bottom) / 2) * 1e-9;
    return (mid(from) - mid(to)) / (COPPER_SIGMA * Math.PI * PLATING_NM * 1e-9 * (drill * 1e-3 + PLATING_NM * 1e-9));
  };
  // Each pin is measured at its pad on top, so its hole's wall down to the plane counts too.
  it("two pins in a wide inner plane: arccosh(distance / hole) / π squares, and the walls down to it", () => {
    for (const [d, hole] of [[2.54, 1], [10, 1], [10, 0.3]] as const) {
      const v = between([...pin("J1", -d / 2, 0, hole + 0.7, hole), ...pin("J2", d / 2, 0, hole + 0.7, hole), zone("A", inner.id, round(1000))], four);
      const known = (isq / Math.PI) * Math.acosh(d / (hole + 2 * wall)) + 2 * barrel(0, 1, hole);
      // Close together the current comes from one side, which the formula with one voltage a hole leaves out.
      expect(v / known, `${d} mm, hole ${hole}`).toBeGreaterThan(0.995);
      expect(v / known, `${d} mm, hole ${hole}`).toBeLessThan(d < 5 ? 1.015 : 1.005);
    }
  });
  it("a ring around a hole: ln(outer / hole) / 2π squares, and the wall down to it", () => {
    for (const [hole, to] of [[0.3, 0.6], [0.3, 5], [1, 3], [0.1, 0.2]] as const) {
      const outside: DrcItem = { ...pad("A", "J2", "1", inner.id, 0, 0), feature: { rings: subtract(round(to + 1), round(to)), r: 0 } };
      const v = between([...pin("J1", 0, 0, Math.min(2 * to, hole + 0.7), hole), outside, zone("A", inner.id, round(to + 0.5))], four);
      expect(v / ((isq / 2 / Math.PI) * Math.log(to / (hole / 2 + wall)) + barrel(0, 1, hole)), `${hole} to ${to}`).toBeCloseTo(1, 2);
    }
  });
  const plane = (x: number, layer = inner.id) => zone("A", layer, rect(-15, -20, x + 15, 20));
  it("two vias into a plane, 10 and 3 mm apart: the third reviewer's own solver, and mirror images", () => {
    for (const [x, solver] of [[10, 1.957e-3], [3, 1.492e-3]] as const) {
      const v = between([box("J1", -0.5, -0.5, 0.5, 0.5), box("J2", x - 0.5, -0.5, x + 0.5, 0.5), ...through(0, 0), ...through(x, 0), zone("A", inner.id, rect(-15, -20, 25, 20))], four);
      expect(v / solver, `${x} mm`).toBeGreaterThan(0.99);
      expect(v / solver, `${x} mm`).toBeLessThan(1.01);
    }
  });
  // docs/batch-46-reports/review-17c.md, finding 2: his numbers are from another program, with the wall as a sheet of copper.
  const at = (o: string, x0: number, x1: number, layer = "F.Cu") => ({ ...box(o, x0, -0.5, x1, 0.5), layer });
  const over = (n: string, x: number, size = 0.6, drill = 0.3, layers = four.copper.map((l) => l.id)): DrcItem[] => layers.map((l) => ({ ...via("A", l, x, 0), id: n + l, node: n, drill: { w: mm(drill), h: mm(drill) }, feature: { segs: [[P(x, 0), P(x, 0)]], r: mm(size / 2) } }));
  it("a track down a via, past one, and copper that meets only its ring (1.5 to 14 % low before)", () => {
    const all = four.copper.map((l) => l.id), ends = (back: boolean) => [at("J1", -3.2, -2.8), at("J2", 2.8, 3.2, back ? "B.Cu" : "F.Cu")];
    const cases: [string, number, DrcItem[]][] = [
      ["0.25 mm track, 0.6 / 0.3", 12.05, [...ends(true), ...over("v", 0), track("A", "F.Cu", 0.25, [-3, 0], [0, 0]), track("A", "B.Cu", 0.25, [0, 0], [3, 0])]],
      ["0.6 mm track", 6.04, [...ends(true), ...over("v", 0), track("A", "F.Cu", 0.6, [-3, 0], [0, 0]), track("A", "B.Cu", 0.6, [0, 0], [3, 0])]],
      ["0.2 mm track, 0.4 / 0.2", 15.63, [...ends(true), ...over("v", 0, 0.4, 0.2), track("A", "F.Cu", 0.2, [-3, 0], [0, 0]), track("A", "B.Cu", 0.2, [0, 0], [3, 0])]],
      ["0.4 mm straight over a via", 6.89, [...ends(false), ...over("v", 0), track("A", "F.Cu", 0.4, [-3, 0], [3, 0])]],
      ["0.25 mm straight over a via", 10.73, [...ends(false), ...over("v", 0), track("A", "F.Cu", 0.25, [-3, 0], [3, 0])]],
      ["only the ring touches the pad", 1.72, [at("J1", -2, 0), at("J2", -0.25, 0.75, "B.Cu"), ...over("v", 0.25)]],
      ["blind vias 0.4 mm apart", 2.06, [at("J1", -0.5, 0.5), at("J2", -0.5, 0.9, "B.Cu"), ...over("v", 0, 0.6, 0.3, all.slice(0, 2)), ...over("w", 0.4, 0.6, 0.3, all.slice(1))]],
    ];
    for (const [name, want, items] of cases) {
      const r = ohms(items, four);
      expect(Math.abs(r.ohms[0]![1]! / (want * 1e-3) - 1), name).toBeLessThan(0.01);
    }
  });
  it("two pads joined only by a via's ring: an answer in bounded work, close enough", () => {
    const r = ohms([at("J1", -1, -0.25), at("J2", 0.25, 1), ...over("v", 0)], four);
    expect(r.ohms[0]![1]!).toBeGreaterThan(0.6e-3);
    expect(r.ohms[0]![1]!).toBeLessThan(0.7e-3);
  });
  it("many vias in a plane: the walls' losses are bounded apart, and agree with few vias worked out whole", () => {
    // Pairs of chips' vias in one plane: 12 vias a side come out near 9 a side, and their own bound holds.
    const block = (o: string, x: number, n: number) => [at(o, x - 0.5, x + 0.5), ...Array.from({ length: n }, (_, i) => over(`${o}${i}`, 0, 0.6, 0.3).map((v) => ({ ...v, feature: { segs: [[P(x, 1.2 * i), P(x, 1.2 * i)]] as [Pt, Pt][], r: mm(0.3) } }))).flat(), { ...at(o, x - 0.5, x + 0.5), id: `${o} long`, feature: { rings: rect(x - 0.5, -0.5, x + 0.5, 1.2 * n), r: 0 } }];
    const v = (n: number) => netResistance([...block("J1", 0, n), ...block("J2", 12, n), zone("A", inner.id, rect(-5, -5, 17, 25)), zone("A", four.copper[2]!.id, rect(-5, -5, 17, 25))], four, "A", { time: 600_000 });
    const few = v(5), many = v(13);
    if ("why" in few) throw new Error(few.why);
    if ("why" in many) throw new Error(many.why);
    expect(few.within).toBeLessThanOrEqual(1);
    expect(many.within).toBeLessThan(5);
    expect(many.ohms[0]![1]!).toBeLessThan(few.ohms[0]![1]!);
  });
  it("a track over many vias, where one voltage a hole says too little: worked out whole", () => {
    // 2 mm apart: each adds the same.
    const line = (k: number) => {
      const r = netResistance([at("J1", -2.2, -1.8), at("J2", 2 * k - 0.2, 2 * k + 0.2), ...Array.from({ length: k }, (_, i) => over(`v${i}`, 2 * i)).flat(), track("A", "F.Cu", 0.25, [-2, 0], [2 * k, 0])], four, "A", { time: 600_000 });
      if ("why" in r) throw new Error(`${k} vias: ${r.why}`);
      return r;
    };
    const two = line(2), three = line(3), many = line(26), each = three.ohms[0]![1]! - two.ohms[0]![1]!;
    expect(many.within).toBeLessThanOrEqual(1);
    expect(many.ohms[0]![1]! / (two.ohms[0]![1]! + 24 * each)).toBeCloseTo(1, 1);
  });
  it("where rounding eats the answer: once more with other corners, and else the reason", () => {
    const items = [at("J1", -3.2, -2.8), at("J2", 2.8, 3.2, "B.Cu"), ...over("v", 0), track("A", "F.Cu", 0.25, [-3, 0], [0, 0]), track("A", "B.Cu", 0.25, [0, 0], [3, 0])];
    const right = between(items, four), done = vi.spyOn(Net.prototype, "between");
    try {
      done.mockImplementationOnce(() => { throw UNSETTLED; });
      expect(between(items, four) / right).toBeCloseTo(1, 2);
      done.mockImplementation(() => { throw UNSETTLED; });
      expect(netResistance(items, four, "A")).toEqual({ why: "the calculation didn't settle" });
    } finally {
      done.mockRestore();
    }
  });
  it("holes a footprint draws as pads are like vias: the wall counts (7 to 85 % low before)", () => {
    const chip = (o: string, x: number, n: number, asPads: boolean): DrcItem[] => {
      const spots = n === 1 ? [[0, 0]] : [-1, 0, 1].flatMap((i) => [-1, 0, 1].map((j) => [i, j]));
      return [{ ...box(o, x - 1.5, -1.5, x + 1.5, 1.5), pad: { ...box(o, 0, 0, 1, 1).pad!, number: "9" } }, ...spots.flatMap(([i, j], k) => (asPads
        ? pin(o, x + i!, j!, 0.5, 0.2, "9").map((p) => ({ ...p, id: `${p.id}${k}`, node: `${p.node}${k}` }))
        : over(`${o}${k}`, 0, 0.5, 0.2).map((v) => ({ ...v, feature: { segs: [[P(x + i!, j!), P(x + i!, j!)]] as [Pt, Pt][], r: mm(0.25) } }))))];
    };
    for (const [n, layer, want] of [[1, inner.id, 2.696], [9, inner.id, 1.263], [1, "B.Cu", 5.225]] as const) {
      const [p, v] = [true, false].map((as) => ohms([...chip("U1", 0, n, as), ...chip("U2", 15, n, as), zone("A", layer, rect(-5, -10, 20, 10))], four));
      expect(p!.pins).toEqual(["U1.9", "U2.9"]);
      expect(p!.ohms[0]![1]! / v!.ohms[0]![1]!, `${n} on ${layer}`).toBeCloseTo(1, 3);
      // His value takes the wall as one voltage around, so it is up to 1.5 % lower.
      expect(p!.ohms[0]![1]! / (want * 1e-3), `${n} on ${layer}`).toBeGreaterThan(0.999);
      expect(p!.ohms[0]![1]! / (want * 1e-3), `${n} on ${layer}`).toBeLessThan(1.02);
    }
  });
  it("a via drawn twice on one spot has one wall; blind ones on one spot add up", () => {
    const J = [at("J1", -0.5, 0.5), at("J2", -0.5, 0.5, "B.Cu")], all = four.copper.map((l) => l.id);
    expect(between([...J, ...over("v", 0)], four) / barrel(0, 3, 0.3)).toBeCloseTo(1, 5);
    expect(between([...J, ...over("v", 0), ...over("w", 0)], four) / barrel(0, 3, 0.3)).toBeCloseTo(1, 5);
    expect(between([...J, ...over("v", 0, 0.6, 0.3, all.slice(0, 2)), ...over("w", 0, 0.6, 0.3, all.slice(1))], four) / barrel(0, 3, 0.3)).toBeCloseTo(1, 5);
    expect(ohms([...J, ...over("v", 0, 0.6, 0.3, all.slice(0, 2)), ...over("w", 0, 0.6, 0.3, all.slice(2))], four).ohms[0]![1]).toBeNull();
  });
  it("holes that run into one another, or lie partly on a pad: no number, and why", () => {
    const all = four.copper.map((l) => l.id), J = [at("J1", -0.5, 0.5), at("J2", -0.5, 0.9, "B.Cu")];
    expect(netResistance([...J, ...over("v", 0, 0.6, 0.3, all.slice(0, 2)), ...over("w", 0.2, 0.6, 0.3, all.slice(1))], four, "A")).toMatchObject({ why: expect.stringMatching(/run into one another/) });
    expect(netResistance([at("J1", -1, 0), at("J2", -0.5, 0.9, "B.Cu"), ...over("v", 0)], four, "A")).toMatchObject({ why: expect.stringMatching(/partly on a pad/) });
  });
  it("a pin says how much the solder in its hole may take off; a time limit ends it with a reason", () => {
    const items = [...pin("J1", 0, 0, 1.7, 1), ...pin("J2", 2.54, 0, 1.7, 1), plane(2.54)];
    expect(ohms(items, four).through! / barrel(0, 3, 1)).toBeCloseTo(1, 5);
    expect(netResistance(items, four, "A", { time: -1 })).toEqual({ why: expect.stringMatching(/^it takes too long to work out/) });
  });
  it("two pads with one pin number are a row each; pads that are one piece of solder are one", () => {
    const u = (x: number, k: number): DrcItem => ({ ...box("U1", x, -0.1, x + 0.2, 0.1), id: `u${k}`, node: `u${k}` });
    const r = ohms([u(0, 1), u(10, 2), box("R1", 10.7, -0.1, 10.9, 0.1), track("A", "F.Cu", 0.2, [0, 0], [10.8, 0])]);
    expect(r.pins).toEqual(["U1.1, pad 1 of 2", "U1.1, pad 2 of 2", "R1.1"]);
    expect(r.ohms[0]![2]! / (r.ohms[0]![1]! + r.ohms[1]![2]!)).toBeCloseTo(1, 3);
    expect(r.ohms[1]![2]! / ohm(0.5, 0.2)).toBeCloseTo(1, 3);
    const thermal = ohms([{ ...box("U1", 0, 0, 3, 3), pad: { ...box("U1", 0, 0, 1, 1).pad!, number: "9" } }, ...pin("U1", 0.5, 1.5, 0.5, 0.2, "9"), ...pin("U1", 2.5, 1.5, 0.5, 0.2, "9"), box("R1", 10, 1, 11, 2), zone("A", "F.Cu", rect(0, 1, 11, 2))], four);
    expect(thermal.pins).toEqual(["U1.9", "R1.1"]);
  });
  it("thermal reliefs: their spokes, and no more than two squares of pour besides", () => {
    const gap = (x: number) => rect(x - 0.75, -0.75, x + 0.75, 0.75);
    const spokes = (x: number) => [rect(x - 0.8, -0.125, x + 0.8, 0.125), rect(x - 0.125, -0.8, x + 0.125, 0.8)];
    const pour = unionAll([subtract(rect(-15, -10, 15, 10), unionAll([gap(-5), gap(5)])), ...spokes(-5), ...spokes(5)]);
    const v = between([box("J1", -5.5, -0.5, -4.5, 0.5), box("J2", 4.5, -0.5, 5.5, 0.5), zone("A", "F.Cu", pour)]);
    const four = ohm(0.25, 0.25) / 4;
    expect(v).toBeGreaterThan(2 * four);
    expect(v).toBeLessThan(2 * four + SQ * 2);
  });
  it("copper that only touches at a point gets no number, and says why", () => {
    const r = netResistance([box("J1", 0, 0, 1, 1), box("J2", 9, 9, 10, 10), zone("A", "F.Cu", rect(0, 0, 5, 5)), { ...zone("A", "F.Cu", rect(5, 5, 10, 10)), id: "z2", node: "z2" }], two, "A");
    expect(r).toMatchObject({ why: expect.stringMatching(/only just touch/) });
  });
  it("many pins on one pour: the answers hang together", () => {
    const at = Array.from({ length: 12 }, (_, i) => box(`U${i}`, 3 * (i % 4), 3 * Math.floor(i / 4), 3 * (i % 4) + 0.6, 3 * Math.floor(i / 4) + 0.6));
    const r = ohms([...at, zone("A", "F.Cu", rect(-1, -1, 11, 8))]);
    for (let i = 0; i < 12; i++) for (let j = 0; j < 12; j++) for (let k = 0; k < 12; k++) expect(r.ohms[i]![j]!).toBeLessThanOrEqual((r.ohms[i]![k]! + r.ohms[k]![j]!) * 1.02);
  });
});

describe("the centre lines the inductance is worked out from (D0535)", () => {
  const lines = (items: DrcItem[]) => barResistance(netCopper(items, two, "A")).ohms[0]![1]!;
  const ends = [pad("A", "R1", "1", "F.Cu", 0, 0), pad("A", "R2", "1", "F.Cu", 10, 0)];
  it("a curve keeps its whole length, however short its pieces", () => {
    for (const [w, n] of [[1, 20], [0.25, 40], [0.25, 200]] as const) {
      const pieces = halfCircle(3, w, n), length = 2 * n * 3 * Math.sin(Math.PI / 2 / n);
      const v = lines([pad("A", "R1", "1", "F.Cu", -3, 0, 0.01), pad("A", "R2", "1", "F.Cu", 3, 0, 0.01), ...pieces]);
      expect(v / ohm(length, w), `${w} mm in ${n}`).toBeCloseTo(1, 2);
    }
  });
  it("copper drawn twice counts once; a loose end joins the track it lies on", () => {
    const one = track("A", "F.Cu", 0.2, [0, 0], [10, 0]);
    expect(lines([...ends, one, one]) / ohm(9.8, 0.2)).toBeCloseTo(1, 3);
    expect(lines([...ends, track("A", "F.Cu", 0.2, [0, 0], [7, 0]), track("A", "F.Cu", 0.2, [3, 0], [10, 0])]) / ohm(9.8, 0.2)).toBeCloseTo(1, 3);
    // Cut in two with a gap of half a width between the centre lines' ends.
    expect(lines([...ends, track("A", "F.Cu", 0.2, [0, 0], [5, 0]), track("A", "F.Cu", 0.2, [5.1, 0], [10, 0])]) / ohm(9.8, 0.2)).toBeCloseTo(1, 1);
  });
});

describe("inductance setup (D0535)", () => {
  it("layers that don't act on each other are written so that fasterhenry keeps them apart", () => {
    const bars = (couples?: [string, string][]) => ({ nodes: [[0, 0, 1e-4], [0.01, 0, 1e-4], [0, 3e-4, 1e-4], [0.01, 3e-4, 1e-4]] as [number, number, number][], segments: [{ a: 0, b: 1, w: 2e-4, h: 3e-5, group: "F_Cu" }, { a: 2, b: 3, w: 2e-4, h: 3e-5, group: "B_Cu" }], sigma: COPPER_SIGMA, ports: [{ plus: 0, minus: 1 }], ...(couples ? { couples } : {}) });
    expect(writeBars(bars(), 1e8)).not.toContain(".couples");
    expect(writeBars(bars([]), 1e8)).toMatch(/^\.couples alone_0 alone_1$/m);
    expect(() => writeBars({ ...bars([]), segments: [{ a: 0, b: 1, w: 1, h: 1 }] }, 1e8)).toThrow(/without a group/);
  });
  it("no number where the tracks aren't well described by lines", () => {
    const items = [pad("A", "R1", "1", "F.Cu", 0, 0), pad("A", "R2", "1", "F.Cu", 10, 0), track("A", "F.Cu", 0.2, [0, 0], [10, 0]), track("A", "F.Cu", 0.2, [0, 0], [0, 0.03], [10, 0.03], [10, 0]), zone("GND", "In1.Cu", rect(-5, -5, 15, 5))];
    expect(inductanceSetup(netCopper(items, four, "A"), four, planeAreas(items, "A"), netResistance(items, four, "A"))).toMatchObject({ why: expect.stringMatching(/isn't well described by lines/) });
  });
  const net = [pad("A", "R1", "1", "F.Cu", 0, 0), pad("A", "R2", "1", "F.Cu", 10, 0), track("A", "F.Cu", 0.2, [0, 0], [10, 0])];
  const setup = (plane: Polys | undefined) => {
    const items = plane ? [...net, zone("GND", "In1.Cu", plane)] : net;
    return inductanceSetup(netCopper(items, four, "A"), four, planeAreas(items, "A"), netResistance(items, four, "A"));
  };
  it("only with a plane beside the track; else a reason, never a number", () => {
    expect(setup(undefined)).toMatchObject({ why: expect.stringMatching(/no pour runs beside its track on F\.Cu/) });
    expect(setup(rect(-5, -5, 5, 5))).toMatchObject({ why: expect.stringMatching(/only \d+ % of its track/) });
    const s = setup(rect(-5, -5, 15, 5));
    expect(s).toMatchObject({ pins: ["R1.1", "R2.1"], planes: [{ layer: "F.Cu", plane: "In1.Cu", covered: 1 }] });
    expect(writeBars((s as { problem: Parameters<typeof writeBars>[0] }).problem, 1e8)).toContain(".external");
  });
  it("no number where the pours beside the track couldn't be joined into one outline", () => {
    const planes = planeAreas([zone("GND", "In1.Cu", [
      [{ x: 19763125, y: -113744856 }, { x: 239797507, y: 41437680 }, { x: 201175494, y: 96200099 }, { x: -18858889, y: -58982438 }],
      [{ x: 19763123, y: -113744859 }, { x: 203631916, y: 15931357 }, { x: 88465871, y: -24290633 }],
    ])], "A");
    expect(planes.get("In1.Cu")).toMatchObject({ unjoined: true, nets: ["GND"] });
    expect(inductanceSetup(netCopper(net, four, "A"), four, planes, netResistance(net, four, "A"))).toMatchObject({ why: expect.stringMatching(/pours on In1\.Cu.*couldn't be joined/) });
    expect(planeAreas([zone("GND", "In1.Cu", rect(-5, -5, 15, 5))], "A").get("In1.Cu")).not.toHaveProperty("unjoined");
  });
  it("a slot under the track or an edge beside it is noticed", () => {
    // 1 mm slot across the track.
    const slot = setup([...rect(-5, -5, 4.5, 5), ...rect(5.5, -5, 15, 5)]) as { planes: { covered: number }[] };
    expect(slot.planes[0]!.covered).toBeLessThan(0.92);
    const edge = setup(rect(-5, -5, 15, 0.2)) as { planes: { covered: number }[] };
    expect(edge.planes[0]!.covered).toBeLessThan(0.1);
  });
});

describe("panels for the capacitance (D0535)", () => {
  it("trapezoids keep the area, holes and all; fewer corners move nothing by more than asked", () => {
    const hole = [P(4, 4), P(4, 6), P(6, 6), P(6, 4)];
    const area = trapezoids([...rect(0, 0, 10, 10), hole]).reduce((s, t) => s + ((t.b0 - t.a0 + t.b1 - t.a1) / 2) * (t.y1 - t.y0), 0);
    expect(area / 1e12).toBeCloseTo(96, 6);
    expect(simpler([[P(0, 0), P(5, 0.001), P(10, 0), P(10, 10), P(0, 10)]], 5_000)[0]).toHaveLength(4);
  });
  it("a track over a plane: one problem, every neighbour in it, only rectangles as four corners", () => {
    const items = [pad("A", "R1", "1", "F.Cu", 0, 0), track("A", "F.Cu", 0.2, [0, 0], [4, 1]), track("B", "F.Cu", 0.2, [0, 0.5], [4, 1.5]), zone("GND", "In1.Cu", rect(-9, -9, 14, 9))];
    const parts = capacitanceSetup(items, four, "A");
    if ("why" in parts) throw new Error(parts.why);
    expect(parts).toHaveLength(1);
    expect([...parts[0]!.nets].sort()).toEqual(["A", "B", "GND"]);
    expect(parts[0]!.layers).toEqual(["F.Cu", "In1.Cu"]);
    // The per cent was measured over a plane: without one there is none.
    expect(parts[0]!.measured).toBe(true);
    const bare = capacitanceSetup(items.filter((i) => i.net !== "GND"), four, "A");
    expect("why" in bare ? bare.why : bare.map((p) => p.measured)).toEqual([false]);
    const text = writePanels(parts[0]!.mesh.problem, parts[0]!.mesh.scale);
    for (const l of text.split("\n").filter((x) => x.startsWith("Q "))) {
      const v = l.split(/\s+/).slice(2).map(Number), q = [0, 1, 2, 3].map((i) => v.slice(3 * i, 3 * i + 3)), d = (i: number, j: number) => Math.hypot(...q[i]!.map((c, k) => c - q[j]![k]!));
      expect(Math.abs(d(0, 2) - d(1, 3)) / d(0, 2)).toBeLessThan(1e-4);
    }
    expect(panelArgs(parts[0]!.mesh.problem, parts[0]!.mesh.scale)).toContain("-f0");
  });
  // A 5 mm track with five neighbours, and round pads 2 to 7 mm away, on two layers 1.5 mm apart.
  const round = (i: number): DrcItem => ({ ...pad(`N${i}`, `X${i}`, "1", "F.Cu", 0, 0), feature: { segs: [[P(-2 + (i % 8) * 1.3, 3 + Math.floor(i / 8) * 1.3), P(-2 + (i % 8) * 1.3, 3 + Math.floor(i / 8) * 1.3)]], r: mm(0.45) } });
  const crowd = [track("A", "F.Cu", 0.3, [0, 0], [5, 0]), ...Array.from({ length: 5 }, (_, i) => track(`B${i}`, "F.Cu", 0.3, [0, 0.6 * (i + 1)], [5, 0.6 * (i + 1)])), ...Array.from({ length: 32 }, (_, i) => round(i))];
  it("two layers, no plane: not coarser panels for the sake of far copper's corners, and no per cent", () => {
    const parts = capacitanceSetup(crowd, two, "A");
    if ("why" in parts) throw new Error(parts.why);
    for (const q of parts) expect([q.panel <= 0.27, q.measured]).toEqual([true, false]);
  });
  it("a per cent only with every outline as it is and panels no wider than the track: a pour under two layers, a net in pieces", { timeout: 30_000 }, () => {
    const over = [...crowd, zone("GND", "B.Cu", rect(-9, -9, 14, 12))], long = [track("A", "F.Cu", 0.2, ...Array.from({ length: 24 }, (_, i): [number, number] => [i % 4 < 2 ? 0 : 20, Math.floor(i / 2) * 0.8])), zone("GND", "In1.Cu", rect(-9, -9, 29, 20))];
    for (const [items, stack, pieces] of [[over, two, false], [long, four, true]] as const) {
      const parts = capacitanceSetup(items, stack, "A");
      if ("why" in parts) throw new Error(parts.why);
      expect(parts.some((q) => q.piece)).toBe(pieces);
      for (const q of parts) expect(q.measured).toBe(!q.rough && q.panel <= 1.001);
      if (pieces) expect(parts.map((q) => q.measured)).not.toContain(true);
    }
  });
  it("a long track over a plane: a per cent, or fine panels", { timeout: 30_000 }, () => {
    for (const [stack, plane, long] of [[four, "In1.Cu", 60], [two, "B.Cu", 30], [two, "B.Cu", 45]] as const) {
      const parts = capacitanceSetup([track("A", "F.Cu", 0.2, [0, 0], [long, 0]), zone("GND", plane, rect(-9, -9, long + 9, 9))], stack, "A");
      if ("why" in parts) throw new Error(parts.why);
      for (const q of parts) expect(q.measured || q.panel <= 0.27, `${long} mm, ${plane}: ${q.panel}`).toBe(true);
    }
  });
  it("says why there is none: a pour, no εr", () => {
    expect(capacitanceSetup([zone("GND", "In1.Cu", rect(0, 0, 5, 5))], four, "GND")).toMatchObject({ why: expect.stringMatching(/pour/) });
    expect(capacitanceSetup([], { ...four, noEr: "the technology doesn't say" }, "A")).toEqual({ why: "the technology doesn't say" });
  });
});

describe("a net's capacitance in pieces (D0535)", () => {
  // An L of track on the front, a pad row and a pour beside it, a pour with a window on the back.
  const layers: CapLayer[] = [
    { top: 35_000, bottom: 0, over: 1, under: 4.5, faces: "both", copper: new Map([[0, unionAll([rect(0, 0, 12, 0.25), rect(11.75, 0, 12, 8)])], [1, Array.from({ length: 9 }, (_, i) => rect(i * 1.2, 0.6, i * 1.2 + 0.8, 1.6)).flat()], [2, rect(-6, -5, 11, -0.4)]]) },
    { top: -mm(1.5), bottom: -mm(1.5) - 35_000, over: 4.5, under: 1, faces: "both", copper: new Map([[2, subtract(rect(-8, -8, 20, 14), rect(3, 3, 5, 5))]]) },
  ];
  // Round pads, 2 to 7 mm from the net.
  const round = (x: number, y: number): Polys => [Array.from({ length: 32 }, (_, i) => P(x + 0.5 * Math.cos((Math.PI * i) / 16), y + 0.5 * Math.sin((Math.PI * i) / 16)))];
  const pads = Array.from({ length: 24 }, (_, i) => round(1 + (i % 6) * 1.5, 3 + Math.floor(i / 6) * 1.5)).flat();
  const crowded: CapLayer[] = [{ ...layers[0]!, copper: new Map([...layers[0]!.copper, [1, [...layers[0]!.copper.get(1)!, ...pads]]]) }, layers[1]!];
  const o = { reach: mm(7.5), height: mm(1.5), names: ["A", "B", "GND"] }, FINEST = 1 / 2;
  const areaOf = (m: CapMesh, who: number, walls: boolean) => m.problem.conductors[who]!.surfaces.flatMap((s) => s.panels).filter(({ points: p }) => p.some((q) => q[2] !== p[0]![2]) === walls).reduce((s, { points: p }) => {
    let a = [0, 0, 0];
    p.forEach((u, i) => { const v = p[(i + 1) % p.length]!; a = [a[0]! + u[1] * v[2] - u[2] * v[1], a[1]! + u[2] * v[0] - u[0] * v[2], a[2]! + u[0] * v[1] - u[1] * v[0]]; });
    return s + Math.hypot(...a) / 2;
  }, 0) * 1e6;
  const whole = meshLayers(layers, { ...o, finest: mm(0.25 * FINEST) })!;
  it("the pieces are the whole net, once: its faces and its sides, and no side where it was cut", () => {
    const pieces = inPieces([{ layers, o }], mm(0.25), Infinity, 1_500)!;
    expect(pieces.length).toBeGreaterThan(2);
    const sum = (walls: boolean) => pieces.reduce((s, p) => s + areaOf(p.mesh, 0, walls), 0);
    expect(sum(false)).toBeCloseTo(2 * (12 * 0.25 + 7.75 * 0.25), 2);
    expect(sum(false) / areaOf(whole, 0, false)).toBeCloseTo(1, 2);
    expect(sum(true)).toBeCloseTo(2 * (12 + 8) * 0.035, 3);
    for (const p of pieces) {
      expect(p.mesh.panels).toBeLessThanOrEqual(1_500);
      expect(p.mesh.problem.conductors.map((c) => c.name)).toEqual(["A", "B", "GND", "(the rest of the net)"]);
    }
  });
  it("far copper is taken by its share: as much of it as there is, in far fewer panels", () => {
    const [exact, shares] = [true, false].map((exact) => meshLayers(crowded, { ...o, finest: mm(0.25 * FINEST), exact })!) as [CapMesh, CapMesh];
    expect(shares.panels).toBeLessThan(0.75 * exact.panels);
    // The copper within 6 mm, counted by the panels' middles: at the edge of what is looked at, larger cells reach a little farther.
    const near = (m: CapMesh, who: number) => {
      const c = m.problem.conductors[who]!, x = (v: number) => v * 1e3 - 7.5, keep = (p: CapMesh["problem"]["conductors"][number]["surfaces"][number]["panels"][number]) => {
        const at = (k: 0 | 1) => x(p.points.reduce((q, u) => q + u[k], 0) / p.points.length);
        return at(0) > -4 && at(0) < 16 && at(1) > -4 && at(1) < 12;
      };
      return areaOf({ ...m, problem: { conductors: [{ name: "", surfaces: c.surfaces.map((s) => ({ er: s.er, panels: s.panels.filter(keep) })) }] } }, 0, false);
    };
    for (const who of [1, 2]) expect(Math.abs(near(shares, who) / near(exact, who) - 1), `conductor ${who}`).toBeLessThan(0.03);
  });
  it("too much for the time there is: no pieces, however it is cut", () => {
    expect(inPieces([{ layers, o }], mm(0.25), 1_000 ** 2)).toBeUndefined();
  });
  it("the time is for the whole net: what one side of the board may take alone, two may not", () => {
    const one = inPieces([{ layers, o }], mm(0.25), 12e6, 1_500)!, work = one.reduce((q, p) => q + p.mesh.panels ** 2, 0);
    const two = inPieces([{ layers, o }, { layers, o }], mm(0.25), 1.2 * work, 1_500);
    // Coarser panels, or none; never twice the time.
    expect((two ?? []).reduce((q, p) => q + p.mesh.panels ** 2, 0)).toBeLessThanOrEqual(1.2 * work);
    expect(inPieces([{ layers, o }, { layers, o }], mm(0.25), 24e6, 1_500)!.map((p) => p.space)).toEqual(expect.arrayContaining([0, 1]));
  });
  it("a neighbour whose edge lies on the cut keeps its side there", () => {
    const beside = [{ ...layers[0]!, copper: new Map([[0, rect(0, 0, 10, 0.25)], [1, rect(4, 0.5, 5, 1.3)]]) }];
    const wall = (piece?: { x0: number; y0: number; x1: number; y1: number }) => areaOf(meshLayers(beside, { ...o, names: ["A", "B"], finest: mm(0.125), exact: true, ...(piece ? { piece } : {}) })!, 1, true);
    expect(wall()).toBeCloseTo(2 * 1.8 * 0.035, 4);
    expect(wall({ x0: -Infinity, y0: -Infinity, x1: mm(5), y1: Infinity })).toBeCloseTo(2 * 1.8 * 0.035, 4);
    expect(wall({ x0: mm(5), y0: -Infinity, x1: Infinity, y1: Infinity })).toBeCloseTo(2 * 1.8 * 0.035, 4);
  });
  it("what a piece has to the rest of its own net is no capacitance of the net; the pieces add up", () => {
    const piece = (v: number) => ({ nets: ["A", "GND"], rest: false, piece: true, c: [[9e-12, -v, -(9e-12 - v)], [], []], apart: [[0, 1e-15, 5e-13], [], []] });
    expect(capacitanceOf([piece(1e-12), piece(2e-12)])).toMatchObject({ to: [{ net: "GND", farads: 3e-12, apart: 2e-15 }], rest: 0, total: 3e-12 });
  });
  it("a pour, or no εr: known without working anything out", () => {
    expect(capacitanceCannot([zone("GND", "In1.Cu", rect(0, 0, 5, 5))], four, "GND")).toMatch(/pour/);
    expect(capacitanceCannot([], { ...four, noEr: "no εr" }, "A")).toBe("no εr");
    expect(capacitanceCannot([track("A", "F.Cu", 0.2, [0, 0], [4, 1])], four, "A")).toBeUndefined();
  });
});

const said = (rows: string[], end = "Total time: 1.0s") => `Capacitance matrix is:\nDimension 2 x 2\n${rows.join("\n")}\n\nNumber of panels after refinement: 10\nTotal allocated memory: 5 kilobytes\n${end}\n`;
describe("reading what the programs say (D0535)", () => {
  it("a matrix, made symmetric, with how far its two answers are apart", () => {
    const r = readPanels(said(["g1_c0 2e-12 -1e-12", "g2_c1 -1.2e-12 3e-12"]), 2, 1);
    expect(r.c[0]![1]).toBeCloseTo(-1.1e-12, 20);
    expect(r.apart[0]![1]).toBeCloseTo(0.1e-12, 20);
  });
  it("nothing from a run that was cut off, or with a conductor missing", () => {
    expect(() => readPanels(said(["g1_c0 2e-12 -1e-12", "g2_c1 -1e-12 3e-12"], ""), 2, 1)).toThrow(/ended before it was done/);
    expect(() => readPanels("Refining the geometry..", 2, 1)).toThrow(/no result/);
    expect(() => readPanels(said(["g1_c0 2e-12 -1e-12", "g2_c1 -1e-12 3e-12"]), 3, 1)).toThrow(/3 were asked for/);
    expect(() => readPanels(said(["g1_c0 2e-12 nan", "g2_c1 -1e-12 3e-12"]), 2, 1)).toThrow(/can't be read/);
    expect(() => readBars('{"schema_version":1,"frequencies_hz":[1],"impedance_ohm":[]}', 1)).toThrow(/can't be read/);
  });
  it("a neighbour too small to tell is named, not zero; a wrong sign is an error, not a gap", () => {
    const part = (v: number, apart: number) => [{ nets: ["A", "GND", "B"], rest: false, c: [[2e-12, -1.9e-12, v], [0, 0, 0], [0, 0, 0]], apart: [[0, 1e-14, apart], [], []] }];
    const c = capacitanceOf(part(-1e-15, 5e-15));
    expect(c.to.map((t) => t.net)).toEqual(["GND"]);
    expect(c.small).toEqual([{ net: "B", under: 6e-15 }]);
    // Half as uncertain as it is large, or more: named only. Less: a value, with how far the two answers are apart.
    expect(capacitanceOf(part(-1e-14, 5e-15)).small).toEqual([{ net: "B", under: 1.5e-14 }]);
    expect(capacitanceOf(part(-1e-14, 2e-15)).to[1]).toEqual({ net: "B", farads: 1e-14, apart: 2e-15 });
    expect(() => capacitanceOf(part(5e-13, 1e-15))).toThrow(/answer for B has the wrong sign/);
  });
});

describe("the board's capacitance in a simulation (D0535)", () => {
  const net = (name: string, to: [string, number][], more: Partial<NetParasitics> = {}): NetParasitics => ({
    net: name, copper: "x", prov: { by: "Ben", origin: "human", at: "2026-12-24T00:00:00Z" }, programs: [], assumptions: [], ms: 1,
    resistance: { pins: ["a", "b"], ohms: [[0, 0.04], [0.04, 0]], within: 1 }, inductance: { why: "no plane" },
    capacitance: { to: to.map(([n, farads]) => ({ net: n, farads })), small: [], rest: 0, total: 1, reach: 1, error: { plane: 5, between: 15 } }, ...more,
  });
  const nodes = { nodes: { GND: "0", A: "a", B: "b", C: "c" }, used: new Set(["0", "a", "b", "c"]), digital: new Set<string>() };
  it("one capacitor a pair, small ones and stale nets left out, and said", () => {
    const r = copperInSimulation([
      { result: net("A", [["GND", 2e-12], ["B", 4e-13], ["C", 2e-15]]), outOfDate: false },
      { result: net("B", [["A", 6e-13]]), outOfDate: false },
      { result: net("C", [["GND", 9e-12]]), outOfDate: true },
    ], nodes);
    expect(r.lines).toEqual(["C_board_1 0 a 2.0000e-12", "C_board_2 a b 5.0000e-13"]);
    const said = r.said.join(" ");
    expect(said).toMatch(/2 capacitors .* up to 15 % off/);
    expect(said).toMatch(/Not in this run: the copper's resistance \(largest 40 mΩ, A\) and inductance\./);
    expect(said).toMatch(/under 10 fF: 1 capacitance \(C\), the largest 2 fF, A to C/);
    expect(said).toMatch(/changed since: C\./);
    expect(said).toMatch(/Not worked out: GND\./);
  });
  it("a net whose error wasn't measured says so, and gets no per cent", () => {
    const a = net("A", [["GND", 2e-12]]);
    if (a.capacitance.why === undefined) delete a.capacitance.error;
    expect(copperInSimulation([{ result: a, outOfDate: false }], nodes).said.slice(0, 2).join(" ")).toMatch(/copper added\. How far off they are isn't measured for A\.$/);
    expect(copperInSimulation([{ result: a, outOfDate: false }, { result: net("B", [["GND", 1e-12]]), outOfDate: false }], nodes).said.slice(0, 2).join(" ")).toMatch(/each up to 15 % off where that is measured\. How far off they are isn't measured for A\.$/);
  });
  it("the error said is the largest of the capacitors that are in", () => {
    const a = net("A", [["GND", 2e-12], ["B", 4e-14], ["C", 2e-15]]);
    if (a.capacitance.why === undefined) (a.capacitance.to[1]!.off = 33), (a.capacitance.to[2]!.off = 60);
    expect(copperInSimulation([{ result: a, outOfDate: false }], nodes).said[0]).toMatch(/up to 33 % off/);
  });
  it("a net no part in the circuit is on, and a digital one, get no capacitor: the run would fail or have no operating point", () => {
    const kept = [{ result: net("A", [["GND", 2e-12], ["B", 4e-13], ["C", 7e-13]]), outOfDate: false }];
    const r = copperInSimulation(kept, { nodes: { ...nodes.nodes, C: "Clk" }, used: new Set(["0", "a", "clk"]), digital: new Set(["clk"]) });
    expect(r.lines).toEqual(["C_board_1 0 a 2.0000e-12"]);
    expect(r.said.join(" ")).toMatch(/a digital node can't have a capacitor: 1 capacitance \(C\), the largest 700 fF, A to C\./);
    expect(r.said.join(" ")).toMatch(/no part in this circuit is on the net: 1 capacitance \(B\), the largest 400 fF, A to B\./);
    expect(() => copperInSimulation(kept, { nodes: nodes.nodes, used: new Set(["b"]), digital: new Set() })).toThrow(/no part in this circuit is on the net: 3 capacitances/);
  });
  it("nets the schematic doesn't know, and neighbours too small to tell, are counted and named", () => {
    const a = net("A", [["GND", 2e-12], ["OLD_NAME", 9e-10]]);
    if (a.capacitance.why === undefined) a.capacitance.small = [{ net: "FAR", under: 5e-12 }];
    const said = copperInSimulation([{ result: a, outOfDate: false }, { result: net("GONE", [["GND", 3e-12]]), outOfDate: false }], nodes).said.join(" ");
    expect(said).toMatch(/no net of that name on the schematic: 2 capacitances \(OLD_NAME, GONE\), the largest 900 pF, A to OLD_NAME\./);
    expect(said).toMatch(/too small for the calculation to tell \(each at most this\): 1 capacitance \(FAR\), the largest 5 pF/);
    expect(() => copperInSimulation([{ result: net("VOUT", [["GND", 2e-12]]), outOfDate: false }], { ...nodes, nodes: { GND: "0", "/VOUT": "vout" } })).toThrow(/none of the nets worked out on the layout has the name of a net on the schematic \(layout: VOUT; schematic: GND, \/VOUT\)/);
  });
  it("nothing current to add is an error, not a run as drawn", () => {
    expect(() => copperInSimulation([], nodes)).toThrow(/no board capacitance/);
    expect(() => copperInSimulation([{ result: net("A", [["GND", 2e-12]]), outOfDate: true }], nodes)).toThrow(/out of date \(A\); work it out again/);
    expect(() => copperInSimulation([{ result: asGiven({ ...net("A", [["GND", 2e-12]]), copper: "4-x" }), outOfDate: true }], nodes)).toThrow(/out of date \(A\), from an earlier way of working it out, which could miss copper; work it out again/);
    expect(() => copperInSimulation([{ result: net("A", [], { capacitance: { why: "the calculation failed" } }), outOfDate: false }], nodes)).toThrow(/no board capacitance/);
  });
});

describe("out of date, and where two nets run side by side (D0535)", () => {
  it("the fingerprint changes with the net's copper and what is near it, not with a part's value", () => {
    const db = clockAmpBoard(), key = (d: Layout) => copperKey(collectDrcItems(d), boardStack(d.technology), "CLK");
    const other = JSON.parse(JSON.stringify(db)) as Layout;
    topCell(other).instances.find((i) => i.name === "R6")!.pcb!.value = "33";
    expect(key(other)).toBe(key(db));
    topCell(other).instances.find((i) => i.name === "R6")!.at.x += 100_000;
    expect(key(other)).not.toBe(key(db));
  });
  it("also after the calculation itself has changed, but not with the order the copper is stored in", () => {
    const db = clockAmpBoard(), items = collectDrcItems(db), stack = boardStack(db.technology), k = copperKey(items, stack, "CLK");
    expect(k.startsWith(`${PARASITICS_CALCULATION}-`)).toBe(true);
    expect(copperKey([...items].reverse(), stack, "CLK")).toBe(k);
  });
  it("a pour over another net's copper doesn't fit the layout", () => {
    const pour = zone("GND", "F.Cu", rect(0, 0, 10, 10)), t = track("A", "F.Cu", 0.2, [2, 2], [8, 2]);
    expect(poursUnfit([pour, t], undefined)).toMatch(/pour of GND on F\.Cu touches A's copper.*Refill/);
    expect(poursUnfit([pour, { ...t, layer: "B.Cu" }], undefined)).toBeUndefined();
    expect(poursUnfit([], true)).toMatch(/older than the layout/);
  });
  it("two tracks beside each other for 4 mm, 0.2 mm apart", () => {
    const s = sideBySide([track("A", "F.Cu", 0.2, [0, 0], [10, 0], [10, 8]), track("B", "F.Cu", 0.2, [3, 0.4], [7, 0.4])], four, "A", "B")!;
    expect(s.gap / 1e6).toBeCloseTo(0.2, 6);
    expect(s.runs).toHaveLength(1);
    expect(s.length / 1e6).toBeGreaterThan(3.9);
    expect(s.length / 1e6).toBeLessThan(5.6);
    expect(sideBySide([track("A", "F.Cu", 0.2, [0, 0], [1, 0])], four, "A", "B")).toBeUndefined();
    // A pad lying right over the other net's pour doesn't hide the track beside it.
    const over = sideBySide([pad("A", "R1", "1", "F.Cu", 20, 20), track("A", "F.Cu", 0.2, [0, 0], [10, 0]), track("B", "F.Cu", 0.2, [3, 0.4], [7, 0.4]), zone("B", "B.Cu", rect(19, 19, 21, 21))], boardStack(clockAmpBoard().technology), "A", "B")!;
    expect(over.gap / 1e6).toBeCloseTo(0.2, 6);
  });
  it("numbers as an engineer writes them", () => {
    expect([engineering(1.353e-12, "F"), engineering(7.697e-3, "Ω"), engineering(9.996e-10, "F"), engineering(12, "Ω"), engineering(0, "F")]).toEqual(["1.35 pF", "7.7 mΩ", "1 nF", "12 Ω", "0 F"]);
  });
});
