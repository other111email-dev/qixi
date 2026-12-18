/** The orthogonal router (PLAN §5.8 item 5): short, few bends, and never touching another net (KiCad's rules, connectivity.ts). */
import { describe, expect, it } from "vitest";
import { computeNetlist } from "./connectivity.ts";
import type { Project, SheetDoc } from "./model.ts";
import { block, blockage, routeWire, solid } from "./route.ts";
import { railName } from "./block-templates.ts";

const empty = (): SheetDoc => ({ file: "r.kicad_sch", uuid: "root", libSymbols: {}, symbols: [], wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 } }) as SheetDoc;
const g = (n: number) => Math.round(n * 1.27 * 1e4) / 1e4;
const P = (x: number, y: number) => ({ x: g(x), y: g(y) });

describe("routeWire", () => {
  it("goes straight when it can, with one bend when it must", () => {
    const b = blockage(empty());
    expect(routeWire(b, P(0, 0), P(10, 0))).toEqual([P(0, 0), P(10, 0)]);
    const l = routeWire(b, P(0, 0), P(10, 5))!;
    expect(l).toHaveLength(3);
  });

  it("goes round a label and a wire's end, crosses a wire straight on, and never runs along one", () => {
    const doc = empty();
    // A vertical wire of another net from (5,-5) to (5,5): crossing it at a right angle is allowed.
    doc.wires.push({ a: P(5, -5), b: P(5, 5) });
    const b = blockage(doc);
    const x = routeWire(b, P(0, 0), P(10, 0))!;
    expect(x).toEqual([P(0, 0), P(10, 0)]);
    // A label on the way (labels join anything along a wire): around it.
    doc.labels.push({ uuid: "l", kind: "local", text: "X", at: P(3, 0), angle: 0, size: 1.27 });
    const around = routeWire(blockage(doc), P(0, 0), P(10, 0))!;
    expect(around.length).toBeGreaterThan(2);
    expect(around.some((p) => p.y !== 0)).toBe(true);
    // Never turning on another net's wire (a corner there would sit on it): it crosses, corners are elsewhere.
    const across = empty();
    across.wires.push({ a: P(5, -20), b: P(5, 20) });
    const r2 = routeWire(blockage(across), P(0, 0), P(10, 10))!;
    expect(r2.length).toBeGreaterThan(2);
    expect(r2.some((p) => p.x === g(5))).toBe(false);
    // But a T onto the own net (it's one of the targets) is fine, crossing-wise: perpendicular.
    const own = blockage(empty());
    block(own, [P(5, -5), P(5, 5)]);
    expect(routeWire(own, P(0, 3), [P(5, 3)])).toEqual([P(0, 3), P(5, 3)]);
    // Along it, never: from straight below it comes in from the side instead (its last run is horizontal).
    const side = routeWire(own, P(5, 10), [P(5, 3)])!;
    expect(side.at(-2)!.y).toBe(side.at(-1)!.y);
    // Solid things (a power symbol) aren't crossed.
    const s = blockage(empty());
    solid(s, P(5, -2), P(5, 2));
    const r = routeWire(s, P(0, 0), P(10, 0))!;
    expect(r.some((p) => Math.abs(p.y) >= g(3))).toBe(true);
  });

  it("routes don't join nets: two crossing routes stay two nets", () => {
    const doc = empty();
    const b = blockage(doc);
    const a = routeWire(b, P(0, 5), P(10, 5))!;
    block(b, a);
    const c = routeWire(b, P(5, 0), P(5, 10))!;
    for (const path of [a, c]) for (let i = 1; i < path.length; i++) doc.wires.push({ a: path[i - 1]!, b: path[i]! });
    // A one-pin part at each end: the netlist must keep the two routes apart.
    const lib = { libId: "T:P", fields: { Reference: "TP" }, power: "none" as const, unitCount: 1, graphics: [], pins: [{ number: "1", name: "", type: "passive" as const, at: { x: 0, y: 0 }, angle: 0, length: 0, hidden: false, nameSize: 1.27, numberSize: 1.27, unit: 0, bodyStyle: 0 }], pinNames: { offset: 0.5, hidden: false }, pinNumbersHidden: false };
    doc.libSymbols["T:P"] = lib as never;
    const at = [P(0, 5), P(10, 5), P(5, 0), P(5, 10)];
    at.forEach((p, i) => doc.symbols.push({ uuid: `tp${i}`, libId: "T:P", at: p, rotation: 0, mirror: null, unit: 1, bodyStyle: 1, fields: { Reference: `TP${i + 1}` }, fieldStyles: {}, inBom: true, onBoard: true, dnp: false, fieldsAutoplaced: false, annotations: [{ path: "/root", reference: `TP${i + 1}`, unit: 1 }] }));
    const p = { schemaVersion: 30, name: "t", rootFile: "r.kicad_sch", warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {}, sheets: { "r.kicad_sch": doc } } as Project;
    const nets = computeNetlist(p).nets.map((x) => x.nodes.map((y) => y.ref).sort().join(" ")).sort();
    expect(nets).toEqual(["TP1 TP2", "TP3 TP4"]);
  });
});

describe("rail names from link labels", () => {
  it("reads 3V3, 3.3 V, 5V and VBUS", () => {
    expect(["3V3", "3.3 V", "+3V3", "5V", "12 V", "VBUS", "CAN", undefined].map(railName)).toEqual(["+3V3", "+3V3", "+3V3", "+5V", "+12V", "VBUS", undefined, undefined]);
  });
});
