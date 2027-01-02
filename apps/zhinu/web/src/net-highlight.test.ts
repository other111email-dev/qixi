/** Highlight net (D0586): which pieces a net has on a sheet, which lines join them, and what a click hits. */
import { computeNetlist, type LibSymbol, type Project, type SheetDoc, type SymbolInstance } from "@zhinu/core";
import { buildScene } from "@zhinu/render";
import { describe, expect, it } from "vitest";
import { joinPieces, linkCurve, MAX_JOINED, netAt, netElsewhere, netPieces, powerNet, textsUnder, type NetPiece } from "./net-highlight.ts";

const sheet = (file: string, uuid: string, rest: Partial<SheetDoc> = {}): SheetDoc => ({
  file, uuid, libSymbols: {}, symbols: [], wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 }, ...rest,
});
const project = (...docs: SheetDoc[]): Project => ({
  schemaVersion: 31, name: "t", rootFile: docs[0]!.file, warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
  sheets: Object.fromEntries(docs.map((d) => [d.file, d])),
});
const P = (x: number, y: number) => ({ x, y });
const label = (uuid: string, text: string, x: number, y: number, kind: "local" | "global" | "hierarchical" = "local") => ({ uuid, kind, text, at: P(x, y), angle: 0, size: 1.27 });
const wire = (uuid: string, x1: number, y1: number, x2: number, y2: number) => ({ uuid, a: P(x1, y1), b: P(x2, y2) });
const ground = {
  libId: "power:GND", power: "global", unitCount: 1, pinNames: { offset: 0, hidden: true }, pinNumbersHidden: true, graphics: [{ kind: "polyline", unit: 0, bodyStyle: 0, pts: [P(0, 0), P(0, -2)], fill: "none", width: 0 }],
  pins: [{ number: "1", name: "GND", type: "power_in", at: P(0, 0), angle: 270, length: 0, unit: 0, bodyStyle: 0, hidden: false }],
} as unknown as LibSymbol;
const gnd = (uuid: string, n: number, x: number, y: number): SymbolInstance => ({
  uuid, libId: "power:GND", at: P(x, y), rotation: 0, mirror: null, unit: 1, bodyStyle: 1, inBom: false, onBoard: false, dnp: false,
  fields: { Reference: `#PWR${n}`, Value: "GND" }, fieldStyles: {}, annotations: [{ path: "/root", reference: `#PWR${n}`, unit: 1 }],
}) as unknown as SymbolInstance;
const look = (p: Project, explode?: Parameters<typeof buildScene>[2]) => ({ p, scene: buildScene(p, undefined, explode), nets: computeNetlist(p).itemNets });
const pieces = (l: ReturnType<typeof look>, name: string) => netPieces(name, l.scene, l.nets, l.p);

describe("the pieces of a net", () => {
  // sig: a bent wire with a label, a T onto its middle, and the same label far away; "other" beside it.
  const l = look(project(sheet("r", "root", {
    wires: [wire("a", 10, 10, 30, 10), wire("b", 30, 10, 30, 20), wire("t", 20, 10, 20, 30), wire("far", 100, 50, 120, 50), wire("o", 10, 40, 60, 40)],
    junctions: [P(20, 10)],
    labels: [label("l1", "sig", 10, 10), label("l2", "sig", 100, 50), label("l3", "other", 10, 40)],
  })));
  const sig = l.nets.get("/root|a")!;

  it("what touches is one piece, also an end on the middle of a wire; a name joins without touching", () => {
    expect(l.nets.get("/root|far")).toBe(sig);
    const got = pieces(l, sig);
    expect(got.map((x) => x.segs.length).sort()).toEqual([2, 4]);
    expect(got.map((x) => x.box)).toContainEqual({ min: P(10, 10), max: P(30, 30) });
  });
  it("the other net is not in it", () => {
    expect(pieces(l, l.nets.get("/root|o")!)).toHaveLength(1);
    expect(pieces(l, "nothing")).toEqual([]);
  });
  it("one line from where the two are nearest", () => {
    expect(joinPieces(pieces(l, sig))).toEqual([{ from: P(30, 20), to: P(100, 50) }]);
  });
  it("a label with no wire is a piece of its own", () => {
    const m = look(project(sheet("r", "root", { wires: [wire("a", 0, 0, 10, 0)], labels: [label("l1", "sig", 0, 0), label("l2", "sig", 50, 0)] })));
    const got = pieces(m, m.nets.get("/root|a")!);
    expect(got).toHaveLength(2);
    expect(joinPieces(got)).toEqual([{ from: P(10, 0), to: P(50, 0) }]);
  });
  it("power symbols: each its own piece unless a wire joins them", () => {
    const m = look(project(sheet("r", "root", { libSymbols: { "power:GND": ground }, symbols: [gnd("g1", 1, 10, 10), gnd("g2", 2, 40, 10), gnd("g3", 3, 80, 10)], wires: [wire("w", 10, 10, 40, 10)] })));
    const net = powerNet(m.p.sheets["r"], "/root", "g1", m.nets)!;
    expect(net).toBe("GND");
    expect(pieces(m, net)).toHaveLength(2);
    expect(joinPieces(pieces(m, net))).toEqual([{ from: P(40, 10), to: P(80, 10) }]);
    expect(netAt(P(80, 11), 0.5, m.scene, m.nets, m.p)).toBe("GND");
  });
});

describe("the joining tree", () => {
  const at = (x: number, y: number): NetPiece => ({ segs: [[P(x, y), P(x, y)]], box: { min: P(x, y), max: P(x, y) } });
  const length = (ls: { from: { x: number; y: number }; to: { x: number; y: number } }[]) => ls.reduce((s, l) => s + Math.hypot(l.to.x - l.from.x, l.to.y - l.from.y), 0);

  it("joins neighbours, not every pair, whatever order they come in", () => {
    const row = [at(0, 0), at(30, 0), at(10, 0), at(20, 0)];
    const ls = joinPieces(row);
    expect(ls).toHaveLength(3);
    expect(length(ls)).toBeCloseTo(30);
  });
  it("is as short as the best of every possible tree", () => {
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let k = 0; k < 20; k++) {
      const ps = Array.from({ length: 5 }, () => at(Math.round(rnd() * 100), Math.round(rnd() * 100)));
      const edges = ps.flatMap((p, i) => ps.slice(i + 1).map((q, j) => ({ i, j: i + 1 + j, d: Math.hypot(p.box.min.x - q.box.min.x, p.box.min.y - q.box.min.y) })));
      let best = Infinity;
      for (let m = 0; m < 1 << edges.length; m++) {
        const set = edges.filter((_, e) => m & (1 << e));
        if (set.length !== 4) continue;
        const seen = new Set([0]);
        for (let r = 0; r < 4; r++) for (const e of set) if (seen.has(e.i) || seen.has(e.j)) seen.add(e.i), seen.add(e.j);
        if (seen.size === 5) best = Math.min(best, set.reduce((s, e) => s + e.d, 0));
      }
      expect(length(joinPieces(ps))).toBeCloseTo(best, 6);
    }
  });
  it("pieces that cross on the sheet need no line", () => {
    const h: NetPiece = { segs: [[P(0, 5), P(10, 5)]], box: { min: P(0, 5), max: P(10, 5) } }, v: NetPiece = { segs: [[P(5, 0), P(5, 10)]], box: { min: P(5, 0), max: P(5, 10) } };
    expect(joinPieces([h, v])).toEqual([]);
  });
  it("one piece, or too many: no lines", () => {
    expect(joinPieces([at(0, 0)])).toEqual([]);
    expect(joinPieces(Array.from({ length: MAX_JOINED + 1 }, (_, i) => at(i, 0)))).toEqual([]);
  });
  it("the most it joins takes no time to notice", () => {
    const many = Array.from({ length: MAX_JOINED }, (_, i) => at((i * 37) % 400, (i * 91) % 300));
    const t = performance.now();
    expect(joinPieces(many).length).toBeGreaterThan(0);
    expect(performance.now() - t).toBeLessThan(1000);
  });
  it("a line bows up, from whichever end it is drawn", () => {
    for (const [a, b] of [[P(0, 0), P(100, 0)], [P(100, 0), P(0, 0)]] as const) for (const c of linkCurve({ from: a, to: b }).slice(1, 3)) expect(c.y).toBeLessThan(0);
  });
  it("texts under a line are found, others aren't", () => {
    const m = look(project(sheet("r", "root", { labels: [label("on", "under", 48, -10), label("off", "away", 50, 40)] })));
    expect(textsUnder([{ from: P(0, 0), to: P(100, 0) }], m.scene).map((t) => t.t === "text" && t.text)).toEqual(["under"]);
  });
});

describe("what a click hits", () => {
  const l = look(project(sheet("r", "root", { wires: [wire("a", 10, 10, 30, 10), wire("o", 10, 40, 60, 40)], labels: [label("l1", "uart_to_mcu", 10, 10), label("l3", "other", 10, 40)] })));
  const hit = (x: number, y: number, slack = 1) => netAt(P(x, y), slack, l.scene, l.nets, l.p);
  it("a wire, the far end of a label's text, and nothing in between", () => {
    expect(hit(25, 10.5)).toBe(l.nets.get("/root|a"));
    expect(hit(18, 9)).toBe(l.nets.get("/root|a"));
    expect(hit(50, 40)).toBe(l.nets.get("/root|o"));
    expect(hit(25, 25)).toBeUndefined();
  });
});

describe("sub-sheets", () => {
  const l = (explode?: Parameters<typeof buildScene>[2]) => look(project(
    sheet("r", "root", {
      wires: [wire("rw", 20, 60, 50, 60)], labels: [label("rl", "SIG", 20, 60)],
      sheets: [{ uuid: "sa", name: "A", file: "a", at: P(50, 50), size: P(40, 30), pins: [{ name: "SIG", at: P(50, 60), angle: 180 }] }] as unknown as SheetDoc["sheets"],
    }),
    sheet("a", "a", { wires: [wire("aw", 10, 10, 60, 10)], labels: [label("al", "SIG", 10, 10, "hierarchical")] }),
  ), explode);
  it("closed: the other sheet is named; its pin is a place to click", () => {
    const m = l(), sig = m.nets.get("/root|rw")!;
    expect(pieces(m, sig)).toHaveLength(1);
    expect(netElsewhere(sig, m.scene, m.nets)).toEqual(["/root/sa"]);
    expect(netAt(P(51, 60), 0.5, m.scene, m.nets, m.p)).toBe(sig);
  });
  it("exploded: the piece inside is where it is drawn, and joined", () => {
    const m = l({ all: 1 }), sig = m.nets.get("/root|rw")!;
    const got = pieces(m, sig);
    expect(got).toHaveLength(2);
    const aw = m.scene.prims.find((p) => p.inner?.ref?.id === "aw");
    if (aw?.t !== "line") throw new Error("not drawn");
    expect(got[1]!.box.min.x).toBeCloseTo(aw.pts[0]!.x);
    expect(got[1]!.box.min.y).toBeCloseTo(aw.pts[0]!.y);
    expect(joinPieces(got)).toHaveLength(1);
    expect(netElsewhere(sig, m.scene, m.nets)).toEqual([]);
  });
});
