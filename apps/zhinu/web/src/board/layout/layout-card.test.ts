import { JLC_2LAYER, LAYOUT_SCHEMA_VERSION, type Layout } from "@zhinu/board";
import { describe, expect, it } from "vitest";
import type { Project } from "@zhinu/core";
import { layoutCard, padAt, pickCount, subjectOf, viaAt, zoneAt } from "./layout-card.ts";

const mm = (v: number) => Math.round(v * 1e6);
const P = (x: number, y: number) => ({ x: mm(x), y: mm(y) });

/** Two 0603s, a track, a via and a GND pour (e6, D0492). */
function board(): Layout {
  const pad = (n: string, x: number) => ({ number: n, kind: "smd" as const, shape: "rect" as const, at: P(x, 0), rotation: 0, size: { w: mm(0.8), h: mm(0.9) }, layers: ["F.Cu"], otherLayers: ["F.Mask"] });
  const inst = (name: string, x: number, nets: string[]) => ({ name, cell: "R0603", at: P(x, 12), rotation: 0, mirror: false, mag: 1, pcb: { side: "top" as const, value: "10k", nets, labels: [{ layer: "F.SilkS", purpose: "label" as const, geom: { type: "text" as const, at: P(x, 10), text: name, size: mm(1), rotation: 0, mirrored: false } }], models: [], dnp: false, testPoint: false } });
  return {
    layoutSchemaVersion: LAYOUT_SCHEMA_VERSION,
    technology: { ...JLC_2LAYER, rules: [] },
    top: "board",
    cells: [
      { name: "R0603", libId: "Resistor_SMD:R_0603_1608Metric", shapes: [], instances: [], pads: [pad("1", -0.8), pad("2", 0.8)] },
      {
        name: "board",
        shapes: [
          { id: "edge", layer: "Edge.Cuts", purpose: "outline", geom: { type: "polygon", points: [P(0, 0), P(40, 0), P(40, 24), P(0, 24)], width: mm(0.1), filled: false } },
          { id: "t1", layer: "F.Cu", net: "A", purpose: "track", geom: { type: "path", points: [P(6.8, 12), P(10, 12), P(10, 16)], width: mm(0.25), ends: "round" } },
          { id: "t2", layer: "F.Cu", net: "A", purpose: "track", geom: { type: "path", points: [P(10, 16), P(20, 16)], width: mm(0.25), ends: "round" } },
        ],
        instances: [inst("R1", 6, ["A", "B"]), inst("R2", 34, ["B", "A"])],
        vias: [{ at: P(20, 16), net: "A", diameter: mm(0.6), drill: mm(0.3), from: "F.Cu", to: "B.Cu", tented: [] }],
        zones: [{ net: "GND", layers: ["B.Cu"], outline: [P(0, 0), P(10, 0), P(10, 5), P(0, 5)], fills: [], clearance: mm(0.5) }],
      },
    ],
    source: { format: "zhinu", files: [] },
    warnings: [],
  } as Layout;
}

const none = { selected: [], shapes: [] };

describe("the layout's selection card (e6, D0492)", () => {
  it("nothing picked: no card", () => {
    expect(layoutCard(board(), none)).toBeUndefined();
    expect(pickCount(none)).toBe(0);
  });

  it("a part: designator, value, footprint, side, position, rotation, pads", () => {
    const c = layoutCard(board(), { ...none, selected: ["R1"] })!;
    expect(c.kind).toBe("part");
    expect(c.title).toBe("R1");
    expect(c.lines.join("\n")).toMatch(/10k · Resistor_SMD:R_0603_1608Metric/);
    expect(c.lines.join("\n")).toMatch(/top side · at 6, 12 mm · 0°/);
    expect(c.lines.join("\n")).toMatch(/2 pads/);
  });

  it("a pad clicked on a part: number, net, size, drill", () => {
    const db = board();
    const r1 = db.cells[1]!.instances[0]!;
    expect(padAt(db, r1, P(6.8, 12))).toBe("R1.2");
    expect(padAt(db, r1, P(6, 14))).toBeUndefined();
    const c = layoutCard(db, { ...none, selected: ["R1"], pad: "R1.2" })!;
    expect(c).toMatchObject({ kind: "pad", title: "R1 pad 2", net: "B", part: "R1" });
    expect(c.lines).toEqual(["net B", "0.8 × 0.9 mm · rect · SMD", "no drill"]);
  });

  it("a track: net, layer, width, length", () => {
    const c = layoutCard(board(), { ...none, shapes: ["t1"] })!;
    expect(c).toMatchObject({ kind: "track", title: "Track", net: "A" });
    expect(c.lines).toEqual(["net A", "on F.Cu", "0.25 mm wide", "7.2 mm long"]);
  });

  it("a via", () => {
    const c = layoutCard(board(), { ...none, vias: [0] })!;
    expect(c).toMatchObject({ kind: "via", title: "Via", net: "A" });
    expect(c.lines[1]).toBe("⌀ 0.6 mm · drill 0.3 mm");
  });

  it("a pour: layer, net, area, clearance, fill state", () => {
    const c = layoutCard(board(), { ...none, zone: 0 })!;
    expect(c).toMatchObject({ kind: "pour", title: "Pour 1", net: "GND", zone: 0 });
    expect(c.lines).toEqual(["net GND", "on B.Cu", "area 50 mm² · clearance 0.5 mm", "not filled (Refill fills it)"]);
  });

  it("a footprint's text", () => {
    const c = layoutCard(board(), { ...none, texts: ["R2#0"] })!;
    expect(c).toMatchObject({ kind: "text", part: "R2" });
    expect(c.lines).toEqual(["“R2”", "1 mm high", "on F.Silkscreen", "of R2"]);
  });

  it("several: the count and what they have in common", () => {
    const tracks = layoutCard(board(), { ...none, shapes: ["t1", "t2"], vias: [0] })!;
    expect(tracks).toMatchObject({ kind: "several", title: "3 selected", net: "A" });
    expect(tracks.lines).toEqual(["2 tracks, 1 via", "all on net A"]);
    const parts = layoutCard(board(), { ...none, selected: ["R2", "R1"] })!;
    expect(parts.lines).toEqual(["2 parts", "R1, R2", "all on the top · all 10k · all R0603"]);
    const mixed = layoutCard(board(), { ...none, selected: ["R1"], zone: 0 })!;
    expect(mixed.lines.at(-1)).toBe("nothing in common");
  });

  it("in µm on a chip", () => {
    const c = layoutCard(board(), { ...none, shapes: ["t2"] }, { name: "µm", perMm: 1000 })!;
    expect(c.lines).toContain("250 µm wide");
  });
});

describe("picking a via and a pour on the layout (e6, D0492)", () => {
  it("a via under the pointer, within its radius", () => {
    expect(viaAt(board(), P(20.2, 16))).toBe(0);
    expect(viaAt(board(), P(21, 16))).toBeUndefined();
    expect(viaAt(board(), P(20.2, 16), 0, (l) => l === "In1.Cu")).toBeUndefined();
  });
  it("a pour: inside its outline, on a layer that may be picked", () => {
    expect(zoneAt(board(), P(5, 2))).toBe(0);
    expect(zoneAt(board(), P(15, 2))).toBeUndefined();
    expect(zoneAt(board(), P(5, 2), (l) => l !== "B.Cu")).toBeUndefined();
  });
  it("inside only on the active layer; near its outline on any", () => {
    expect(zoneAt(board(), P(5, 2), undefined, { active: "F.Cu", tol: mm(0.2) })).toBeUndefined();
    expect(zoneAt(board(), P(5, 2), undefined, { active: "B.Cu", tol: mm(0.2) })).toBe(0);
    expect(zoneAt(board(), P(5, 4.9), undefined, { active: "F.Cu", tol: mm(0.2) })).toBe(0);
  });
});

describe("what Ask about inspects with no model (review of e6, D0492)", () => {
  const project = { sheets: { "a.kicad_sch": { symbols: [{ uuid: "u-r1", annotations: [{ path: "/", reference: "R1" }] }] } } } as unknown as Pick<Project, "sheets">;
  it("a pad: its schematic pin; a track, via or pour: its net; a part's text: the part; a polygon: nothing", () => {
    const db = board();
    expect(subjectOf(layoutCard(db, { ...none, selected: ["R1"], pad: "R1.2" })!, project)).toEqual({ type: "pin", id: "u-r1", pin: "2" });
    expect(subjectOf(layoutCard(db, { ...none, selected: ["R2"], pad: "R2.1" })!, project)).toEqual({ type: "net", name: "B" });
    expect(subjectOf(layoutCard(db, { ...none, shapes: ["t1"] })!, project)).toEqual({ type: "net", name: "A" });
    expect(subjectOf(layoutCard(db, { ...none, zone: 0 })!, project)).toEqual({ type: "net", name: "GND" });
    expect(subjectOf(layoutCard(db, { ...none, texts: ["R1#0"] })!, project)).toEqual({ type: "symbol", id: "u-r1" });
    expect(subjectOf(layoutCard(db, { ...none, shapes: ["edge"] })!, project)).toBeUndefined();
  });
});
