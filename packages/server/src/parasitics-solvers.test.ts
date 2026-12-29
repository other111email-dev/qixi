/**
 * fasterhenry and FasterCap against published values (D0535), when they are on this computer (`ZHINU_FASTERHENRY`,
 * `ZHINU_FASTERCAP` or the PATH). Skipped without them, saying how to get them.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type DrcItem, JLC_4LAYER } from "@zhinu/board";
import { boardStack, type CapLayer, capacitanceOf, COPPER_SIGMA, INDUCTANCE_HZ, inductanceBetween, inductanceSetup, netCopper, netResistance, panelArgs, planeAreas, readBars, meshLayers, readPanels, writeBars, writePanels } from "@zhinu/board/parasitics";
import { afterAll, describe, expect, it } from "vitest";
import { microstripInductance, PUBLISHED_BARS, PUBLISHED_PANELS } from "../../board/src/layout/parasitics/published-cases.ts";
import { findSolvers, GET_FASTERCAP, GET_FASTERHENRY } from "./parasitics-programs.ts";

const found = await findSolvers();
const DIR = mkdtempSync(join(tmpdir(), "zhinu-solvers-"));
afterAll(() => rmSync(DIR, { recursive: true, force: true }));
if (!found.fasterhenry) console.warn(`Skipped: ${GET_FASTERHENRY}`);
if (!found.fastercap) console.warn(`Skipped: ${GET_FASTERCAP}`);
const run = (cmd: string, args: string[]) => execFileSync("/bin/sh", ["-c", 'ulimit -c 0; exec "$@"', "sh", cmd, ...args], { cwd: DIR, maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "ignore"] }).toString();
const off = (v: number, want: number) => Math.abs(v / want - 1);

describe.skipIf(!found.fasterhenry)("fasterhenry against published inductances", () => {
  for (const c of PUBLISHED_BARS) it(`${c.what} (${c.source})`, { timeout: 120_000 }, () => {
    const got = c.problems.map((p, i) => {
      const f = join(DIR, `${c.id}${i}.inp`);
      writeFileSync(f, writeBars(p, c.hz));
      return readBars(run(found.fasterhenry!.cmd, ["run", f]), p.ports.length);
    });
    expect(off(c.value(got), c.expected), `${c.value(got)} ${c.unit}, published ${c.expected}`).toBeLessThan(c.within);
  });
});
// The way a net's inductance is worked out in the program: from its copper, at the frequency and with the bars it uses there.
describe.skipIf(!found.fasterhenry)("a net's inductance, from its copper", () => {
  const stack = boardStack(JLC_4LAYER), mm = (v: number) => Math.round(v * 1e6), P = (x: number, y: number) => ({ x: mm(x), y: mm(y) });
  const sq = (x: number, y: number, s: number) => [[P(x - s, y - s), P(x + s, y - s), P(x + s, y + s), P(x - s, y + s)]];
  const item = (kind: DrcItem["kind"], layer: string, id: string, feature: DrcItem["feature"], more: object = {}) => ({ id, label: "", kind, layer, net: "A", node: id, feature, ...more }) as DrcItem;
  const pad = (o: string, layer: string, x: number, y: number, w = 0.2) => item("pad", layer, o, { rings: sq(x, y, w / 2), r: 0 }, { owner: o, pad: { number: "1" } });
  const track = (layer: string, w: number, a: [number, number], b: [number, number]) => item("track", layer, `${layer} ${a.join()} ${b.join()}`, { segs: [[P(...a), P(...b)]], r: mm(w / 2) });
  const via = (x: number, y: number) => stack.copper.map((l) => item("via", l.id, "v", { segs: [[P(x, y), P(x, y)]], r: mm(0.25) }, { drill: { w: mm(0.3), h: mm(0.3) } }));
  const planes = ["In1.Cu", "In2.Cu"].map((l) => item("zone", l, `gnd ${l}`, { rings: sq(5, 0, 40), r: 0 }, { net: "GND" }));
  const nH = (own: DrcItem[]) => {
    const items = [...own, ...planes], c = netCopper(items, stack, "A"), s = inductanceSetup(c, stack, planeAreas(items, "A"), netResistance(items, stack, "A"));
    if ("why" in s) throw new Error(s.why);
    const f = join(DIR, "net.inp");
    writeFileSync(f, writeBars(s.problem, INDUCTANCE_HZ));
    return inductanceBetween(readBars(run(found.fasterhenry!.cmd, ["run", f]), s.problem.ports.length), s.pins)[0]![1]! * 1e9;
  };
  const [top, plane] = stack.copper as [typeof stack.copper[0], typeof stack.copper[0]];
  const perMm = (w: number) => microstripInductance(w * 1e-3, (top.bottom - plane.top) * 1e-9, (top.top - top.bottom) * 1e-9, INDUCTANCE_HZ, COPPER_SIGMA) * 1e6;
  const cases: [string, () => DrcItem[], number][] = [
    ["straight, 0.2 mm wide", () => [pad("a", "F.Cu", 0, 0), pad("b", "F.Cu", 20, 0), track("F.Cu", 0.2, [0, 0], [20, 0])], 20 * perMm(0.2)],
    ["straight, 1 mm wide", () => [pad("a", "F.Cu", 0, 0, 1), pad("b", "F.Cu", 20, 0, 1), track("F.Cu", 1, [0, 0], [20, 0])], 20 * perMm(1)],
    ["down a via and back under itself (0 nH before)", () => [pad("a", "F.Cu", 0, 0), ...via(10, 0), pad("b", "B.Cu", 0, 0), track("F.Cu", 0.2, [0, 0], [10, 0]), track("B.Cu", 0.2, [10, 0], [0, 0])], 20 * perMm(0.2)],
    ["down a via and straight on", () => [pad("a", "F.Cu", 0, 0), ...via(10, 0), pad("b", "B.Cu", 20, 0), track("F.Cu", 0.2, [0, 0], [10, 0]), track("B.Cu", 0.2, [10, 0], [20, 0])], 20 * perMm(0.2)],
    ["a half circle of 3 mm in 20 pieces, 1 mm wide", () => {
      const at = Array.from({ length: 21 }, (_, i): [number, number] => [3 * Math.cos((Math.PI * i) / 20), 3 * Math.sin((Math.PI * i) / 20)]);
      return [pad("a", "F.Cu", 3, -0.05), pad("b", "F.Cu", -3, -0.05), ...at.slice(1).map((q, i) => track("F.Cu", 1, at[i]!, q))];
    }, Math.PI * 3 * perMm(1)],
  ];
  for (const [what, own, want] of cases) it(`${what} (Hammerstad & Jensen 1980, Wheeler 1942)`, { timeout: 120_000 }, () => {
    const v = nH(own());
    expect(off(v, want), `${v} nH, formula ${want}`).toBeLessThan(0.02);
  });
});
describe.skipIf(!found.fastercap)("FasterCap against published capacitances", () => {
  for (const c of PUBLISHED_PANELS) it(`${c.what} (${c.source})`, { timeout: 300_000 }, () => {
    const got = c.problems.map((p, i) => {
      const f = join(DIR, `${c.id}${i}.txt`);
      writeFileSync(f, writePanels(p.problem, p.scale));
      return readPanels(run(found.fastercap!.cmd, [f, ...panelArgs(p.problem, p.scale)]), p.problem.conductors.length, p.scale);
    });
    expect(off(c.value(got), c.expected), `${c.value(got)} ${c.unit}, published ${c.expected}`).toBeLessThan(c.within);
  });
});
/** A net worked out in pieces must have what it has worked out whole (batch 47 E). */
describe.skipIf(!found.fastercap)("a net in pieces against the same net whole", () => {
  it("a 4 mm track over a plane, with another beside it", { timeout: 300_000 }, () => {
    const mm = (v: number) => Math.round(v * 1e6), rect = (x0: number, y0: number, x1: number, y1: number) => [[{ x: mm(x0), y: mm(y0) }, { x: mm(x1), y: mm(y0) }, { x: mm(x1), y: mm(y1) }, { x: mm(x0), y: mm(y1) }]];
    const layers: CapLayer[] = [
      { top: mm(0.235), bottom: mm(0.2), over: 1, under: 4.4, faces: "both", copper: new Map([[0, rect(0, 0, 4, 0.2)], [1, rect(0, 0.4, 4, 0.6)]]) },
      { top: 0, bottom: -35_000, over: 4.4, under: 4.4, faces: "top", copper: new Map([[2, rect(-3, -3, 7, 3.6)]]) },
    ];
    const o = { finest: mm(0.05), reach: mm(1), height: mm(0.2), names: ["A", "B", "GND"] };
    const value = (piece?: { x0: number; y0: number; x1: number; y1: number }) => {
      const m = meshLayers(layers, { ...o, ...(piece ? { piece } : {}) })!, f = join(DIR, "piece.txt");
      writeFileSync(f, writePanels(m.problem, m.scale));
      return { nets: o.names, rest: false, piece: !!piece, ...readPanels(run(found.fastercap!.cmd, [f, ...panelArgs(m.problem, m.scale)]), m.problem.conductors.length, m.scale) };
    };
    const at = mm(1.7) + 1, inf = Infinity;
    const whole = capacitanceOf([value()]), pieces = capacitanceOf([value({ x0: -inf, y0: -inf, x1: at, y1: inf }), value({ x0: at, y0: -inf, x1: inf, y1: inf })]);
    for (const w of whole.to) expect(off(pieces.to.find((p) => p.net === w.net)!.farads, w.farads), `${w.net}: whole ${w.farads}, pieces ${pieces.to.find((p) => p.net === w.net)?.farads}`).toBeLessThan(0.02);
  });
});
