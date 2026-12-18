/**
 * Batch 14 items 3, 4, 16 (D0324–D0326): the live ratsnest counts copper; silk width is a line's stroke at
 * any angle; a footprint's texts move with it and on their own.
 */
import { describe, expect, it } from "vitest";
import { ratsnest, ratsnestSummary } from "./autoplace.ts";
import { keepUpright } from "./commands.ts";
import { runDrc } from "./drc.ts";
import { LAYOUT_SCHEMA_VERSION, type Layout, type LayoutShape, topCell } from "./model.ts";
import { applyCommands, applyPlaceOps, boxGeom, describePlacementDb, labelsAt, misplacedLabels, textBox } from "./placement.ts";
import { resolveRules } from "./rules.ts";
import { JLC_2LAYER } from "./tech.ts";

const prov = { by: "Ben", origin: "human" as const, at: "2026-11-27T00:00:00Z" };
const mm = (v: number) => Math.round(v * 1e6);

type Text = Extract<LayoutShape["geom"], { type: "text" }>;
const text = (s: string, x: number, y: number, extra: Partial<Text> = {}): LayoutShape => ({ layer: "F.SilkS", purpose: "label", geom: { type: "text", at: { x: mm(x), y: mm(y) }, text: s, size: mm(1), rotation: 0, mirrored: false, ...extra } });

/** Three 0603 resistors in a row on one net chain A (R1.2–R2.1, R2.2–R3.1), each with its reference 1.5 mm above and value on F.Fab. */
function board(extraTop: LayoutShape[] = []): Layout {
  const pad = (n: string, x: number) => ({ number: n, kind: "smd" as const, shape: "roundrect" as const, at: { x: mm(x), y: 0 }, rotation: 0, size: { w: mm(0.8), h: mm(0.95) }, layers: ["F.Cu"], otherLayers: ["F.Paste", "F.Mask"] });
  return {
    layoutSchemaVersion: LAYOUT_SCHEMA_VERSION,
    technology: JLC_2LAYER,
    top: "board",
    cells: [
      {
        name: "board",
        shapes: [{ id: "s1", layer: "Edge.Cuts", purpose: "outline", geom: { ...boxGeom({ x: 0, y: 0 }, { x: mm(50), y: mm(30) }), filled: false } }, ...extraTop],
        instances: ["R1", "R2", "R3"].map((name, k) => ({
          name, cell: "R_0603", at: { x: mm(10 + 5 * k), y: mm(10) }, rotation: 0, mirror: false, mag: 1,
          pcb: {
            side: "top" as const, value: "10k", nets: [k === 0 ? "IN" : `N${k}`, `N${k + 1}`],
            labels: [text(name, 10 + 5 * k, 8.5), { ...text("10k", 10 + 5 * k, 11.5), layer: "F.Fab" }],
            models: [], dnp: false, testPoint: false,
          },
        })),
        vias: [],
        zones: [],
      },
      {
        name: "R_0603",
        libId: "Resistor_SMD:R_0603_1608Metric",
        shapes: [{ layer: "F.CrtYd", purpose: "drawing", geom: { type: "polygon", points: [{ x: mm(-1.48), y: mm(-0.73) }, { x: mm(1.48), y: mm(-0.73) }, { x: mm(1.48), y: mm(0.73) }, { x: mm(-1.48), y: mm(0.73) }], width: mm(0.05), filled: false } }],
        instances: [],
        pads: [pad("1", -0.825), pad("2", 0.825)],
      },
    ],
    source: { format: "zhinu", files: [] },
    warnings: [],
  };
}
const inst = (db: Layout, n: string) => topCell(db).instances.find((i) => i.name === n)!;
const at = (db: Layout, n: string, k = 0) => (inst(db, n).pcb!.labels[k]!.geom as Text);
const track = (a: [number, number], b: [number, number], net: string): LayoutShape => ({ layer: "F.Cu", net, purpose: "track", geom: { type: "path", points: [{ x: mm(a[0]), y: mm(a[1]) }, { x: mm(b[0]), y: mm(b[1]) }], width: mm(0.25), ends: "round" } });

describe("live ratsnest (D0324)", () => {
  it("counts copper: a routed connection drops out, all routed is 0", () => {
    const open = board();
    expect(ratsnest(open)).toHaveLength(2);
    expect(ratsnestSummary(open).text).toMatch(/^Ratsnest: 2 connections to make, \d+\.\d mm/);
    // R1.2 (10.825) to R2.1 (14.175) on N1.
    const one = board([track([10.825, 10], [14.175, 10], "N1")]);
    expect(ratsnest(one).map((r) => r.net)).toEqual(["N2"]);
    const all = board([track([10.825, 10], [14.175, 10], "N1"), track([15.825, 10], [19.175, 10], "N2")]);
    expect(ratsnestSummary(all)).toMatchObject({ connections: 0, text: "Ratsnest: 0 connections to make (every net joined by copper)." });
    // copper: false is the old placement-only count.
    expect(ratsnest(all, { copper: false })).toHaveLength(2);
  });

  it("recomputes after a move and after its undo; a moved part leaves its copper", () => {
    const db = board([track([10.825, 10], [14.175, 10], "N1")]);
    const before = ratsnestSummary(db);
    const r = applyPlaceOps(db, [{ op: "move", names: ["R3"], by: { x: mm(10), y: 0 } }], prov);
    const after = ratsnestSummary(r.db);
    expect(after.connections).toBe(1);
    expect(after.lengthMm).toBeGreaterThan(before.lengthMm + 9);
    expect(ratsnestSummary(applyCommands(r.db, r.inverse, prov).db)).toEqual(before);
    // A drag preview (override) off the track: R2's pad leaves N1's copper.
    const dragged = new Map([["R2", { ...inst(db, "R2"), at: { x: mm(15), y: mm(20) } }]]);
    expect(ratsnest(db, { override: dragged }).map((x) => x.net).sort()).toEqual(["N1", "N2"]);
    // An override that doesn't move anything keeps the copper.
    expect(ratsnest(db, { override: new Map([["R2", inst(db, "R2")]]) }).map((x) => x.net)).toEqual(["N2"]);
  });
});

describe("silk width at any angle (D0325)", () => {
  const silk = (angle: number): LayoutShape => {
    const a = (angle * Math.PI) / 180;
    return { id: `silk${angle}`, layer: "F.SilkS", purpose: "drawing", geom: { type: "path", points: [{ x: mm(30), y: mm(20) }, { x: mm(30 + 3 * Math.cos(a)), y: mm(20 - 3 * Math.sin(a)) }], width: mm(0.12), ends: "round" } };
  };
  for (const angle of [0, 45, 30, 90]) {
    it(`a ${angle}° line of 0.12 mm reads 0.12 mm, as a warning below JLC's 0.15 mm`, () => {
      const db = board([silk(angle)]);
      const r = runDrc(db, resolveRules(db));
      const w = r.findings.filter((f) => f.check === "width" && f.layer === "F.SilkS");
      expect(w).toHaveLength(1);
      expect(w[0]).toMatchObject({ actual: mm(0.12), required: mm(0.15), severity: "warning" });
      expect(w[0]!.message).toMatch(/0\.12 mm wide; needs 0\.15 mm/);
    });
  }
  it("a 0.15 mm line at 45° passes", () => {
    const g = silk(45);
    const db = board([{ ...g, geom: { ...(g.geom as Extract<LayoutShape["geom"], { type: "path" }>), width: mm(0.15) } }]);
    expect(runDrc(db, resolveRules(db)).findings.filter((f) => f.check === "width" && f.layer === "F.SilkS")).toEqual([]);
  });
});

describe("footprint texts move with their footprint, and on their own (D0326)", () => {
  it("move carries the texts by the same offset; undo puts them back exactly", () => {
    const db = board();
    const r = applyPlaceOps(db, [{ op: "move_to", name: "R1", at: { x: mm(30), y: mm(20) } }], prov);
    expect(at(r.db, "R1").at).toEqual({ x: mm(30), y: mm(18.5) });
    expect(at(r.db, "R1", 1).at).toEqual({ x: mm(30), y: mm(21.5) });
    expect(at(r.db, "R2").at).toEqual(at(db, "R2").at);
    expect(applyCommands(r.db, r.inverse, prov).db).toEqual(db);
  });

  it("rotate turns texts about the anchor and keeps them upright (KeepUpright)", () => {
    const db = board();
    const r90 = applyPlaceOps(db, [{ op: "rotate", names: ["R1"], by: 90 }], prov).db;
    // (0, −1.5) relative, turned 90° counter-clockwise (y down): (−1.5, 0).
    expect(at(r90, "R1")).toMatchObject({ at: { x: mm(8.5), y: mm(10) }, rotation: 90 });
    const r180 = applyPlaceOps(db, [{ op: "rotate", names: ["R1"], by: 180 }], prov).db;
    expect(at(r180, "R1")).toMatchObject({ at: { x: mm(10), y: mm(11.5) }, rotation: 0 });
    expect(keepUpright({ ...at(db, "R1"), rotation: 270, justify: ["left"] })).toMatchObject({ rotation: 90, justify: ["right"] });
  });

  it("a text moved on its own keeps its place relative to the part afterwards", () => {
    const db = board();
    const r = applyPlaceOps(db, [{ op: "move_label", name: "R1", which: "reference", by: { x: mm(2), y: 0 } }, { op: "move", names: ["R1"], by: { x: mm(5), y: mm(5) } }], prov);
    expect(at(r.db, "R1").at).toEqual({ x: mm(17), y: mm(13.5) });
    expect(inst(r.db, "R1").at).toEqual({ x: mm(15), y: mm(15) });
    const turned = applyPlaceOps(db, [{ op: "move_label", name: "R2", index: 0, rotation: 90, size: mm(0.8) }], prov).db;
    expect(at(turned, "R2")).toMatchObject({ rotation: 90, size: mm(0.8) });
    expect(() => applyPlaceOps(db, [{ op: "move_label", name: "R2", index: 7 }], prov)).toThrow(/no text 7/);
  });

  it("hit-tests texts on their own", () => {
    const db = board();
    expect(labelsAt(db, { x: mm(10), y: mm(8.5) })).toEqual([{ name: "R1", index: 0 }]);
    expect(labelsAt(db, { x: mm(10), y: mm(8.5) }, { layers: (l) => l !== "F.SilkS" })).toEqual([]);
    const b = textBox(at(db, "R1"));
    expect(b.x0).toBeLessThan(mm(10));
    expect(b.x1).toBeGreaterThan(mm(10));
  });

  it("finds texts left behind at the corner (the batch 14 pile) and place_texts puts them by their parts", () => {
    // What happened on Ben's boards: parts start at (0, 0), move without their texts.
    const piled = board();
    for (const i of topCell(piled).instances) i.pcb!.labels = i.pcb!.labels.map((s) => ({ ...s, geom: { ...(s.geom as Text), at: { x: 0, y: 0 } } }));
    const bad = misplacedLabels(piled);
    expect(bad.map((b) => `${b.name}#${b.index}`).sort()).toEqual(["R1#0", "R1#1", "R2#0", "R2#1", "R3#0", "R3#1"]);
    expect(describePlacementDb(piled)).toMatch(/texts misplaced: R1 "R1" far from its part/);
    const r = applyPlaceOps(piled, [{ op: "place_labels", names: ["R1", "R2", "R3"], only: "misplaced" }], prov);
    expect(misplacedLabels(r.db)).toEqual([]);
    for (const n of ["R1", "R2", "R3"]) {
      const i = inst(r.db, n);
      // Reference above the courtyard, value below, upright.
      expect(at(r.db, n).at.x).toBe(i.at.x);
      expect(at(r.db, n).at.y).toBeLessThan(i.at.y - mm(0.73));
      expect(at(r.db, n, 1).at.y).toBeGreaterThan(i.at.y + mm(0.73));
      expect(at(r.db, n).rotation).toBe(0);
    }
    expect(describePlacementDb(r.db)).toMatch(/texts: all by their parts/);
    expect(applyPlaceOps(r.db, [{ op: "place_labels", names: ["R1"], only: "misplaced" }], prov).text[0]).toMatch(/in place already/);
  });

  it("G46 (dry run 2): each part's value over its reference, all placed in one op: none left over another, and the words agree with get_layout_parts", () => {
    const db = board();
    for (const i of topCell(db).instances) i.pcb!.labels = i.pcb!.labels.map((s, k) => (k === 1 ? { ...s, geom: { ...(s.geom as Text), at: (i.pcb!.labels[0]!.geom as Text).at } } : s));
    expect(misplacedLabels(db).length).toBeGreaterThan(0);
    const r = applyPlaceOps(db, [{ op: "place_labels", names: ["R1", "R2", "R3"] }], prov);
    expect(misplacedLabels(r.db)).toEqual([]);
    expect(r.text[0]).toMatch(/each clear of pads and other texts/);
    expect(describePlacementDb(r.db)).toMatch(/texts: all by their parts/);
    // The reference still goes above: the part's own value, about to move, doesn't block it.
    for (const n of ["R1", "R2", "R3"]) expect(at(r.db, n).at.y).toBeLessThan(inst(r.db, n).at.y);
  });
});

describe("silk texts in the DRC (D0326)", () => {
  it("flags texts on top of each other (silk_overlap) and a text over a pad (silk_over_copper, as KiCad), not texts apart", () => {
    const db = board();
    expect(runDrc(db, resolveRules(db)).findings.filter((f) => f.check.startsWith("silk_"))).toEqual([]);
    const top = topCell(db);
    // R2's reference on R1's, R3's reference on its own pad 1.
    top.instances[1]!.pcb!.labels[0] = { ...top.instances[1]!.pcb!.labels[0]!, geom: { ...(top.instances[1]!.pcb!.labels[0]!.geom as Text), at: { x: mm(10.3), y: mm(8.5) } } };
    top.instances[2]!.pcb!.labels[0] = { ...top.instances[2]!.pcb!.labels[0]!, geom: { ...(top.instances[2]!.pcb!.labels[0]!.geom as Text), at: { x: mm(19.175), y: mm(10) } } };
    const r = runDrc(db, resolveRules(db));
    const overlap = r.findings.filter((f) => f.check === "silk_overlap");
    expect(overlap.map((f) => f.items.map((i) => i.label).sort().join(" / "))).toEqual(['R1 text "R1" on F.SilkS / R2 text "R2" on F.SilkS']);
    expect(overlap[0]!.severity).toBe("warning");
    expect(r.findings.filter((f) => f.check === "silk_over_copper").map((f) => `${f.severity}: ${f.message}`)).toEqual([expect.stringMatching(/^warning: Silkscreen over R3 pad 1.*R3 text "R3"/)]);
  });
});
