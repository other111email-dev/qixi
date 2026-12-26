import { describe, expect, it } from "vitest";
import { applyWaivers, breakerAt, collectDrcItems, describeDrc, gf180RuleBreakers, RULE_BREAKERS, runDrc } from "./index.ts";
import { JLC_2LAYER, JLC_2LAYER_2OZ, JLC_4LAYER } from "./tech.ts";
import { LAYOUT_SCHEMA_VERSION, type Layout } from "./model.ts";
import { compileCondition, constraint, describeRules, parseLength, resolveRules, ruleApplies } from "./rules.ts";

const mm = (v: number) => Math.round(v * 1e6);
const P = (x: number, y: number) => ({ x: mm(x), y: mm(y) });

/** A small 2-layer board: a 0603-ish footprint twice, tracks, a via, an outline. */
function board(extra: (db: Layout) => void = () => {}): Layout {
  const db: Layout = {
    layoutSchemaVersion: LAYOUT_SCHEMA_VERSION,
    technology: { ...JLC_2LAYER, rules: [] },
    top: "board",
    cells: [
      {
        name: "R0603",
        shapes: [{ layer: "F.CrtYd", purpose: "drawing", geom: { type: "polygon", points: [P(-1.5, -0.7), P(1.5, -0.7), P(1.5, 0.7), P(-1.5, 0.7)], width: mm(0.05), filled: false } }],
        instances: [],
        pads: [
          { number: "1", kind: "smd", shape: "rect", at: P(-0.8, 0), rotation: 0, size: { w: mm(0.8), h: mm(0.9) }, layers: ["F.Cu"], otherLayers: ["F.Mask"] },
          { number: "2", kind: "smd", shape: "rect", at: P(0.8, 0), rotation: 0, size: { w: mm(0.8), h: mm(0.9) }, layers: ["F.Cu"], otherLayers: ["F.Mask"] },
        ],
      },
      {
        name: "board",
        shapes: [
          { layer: "Edge.Cuts", purpose: "outline", geom: { type: "polygon", points: [P(0, 0), P(30, 0), P(30, 20), P(0, 20)], width: mm(0.1), filled: false } },
          { id: "t1", layer: "F.Cu", net: "A", purpose: "track", geom: { type: "path", points: [P(5.8, 10), P(10, 10)], width: mm(0.25), ends: "round" } },
        ],
        instances: [
          { name: "R1", cell: "R0603", at: P(5, 10), rotation: 0, mirror: false, mag: 1, pcb: { side: "top", value: "", nets: ["B", "A"], labels: [], models: [], dnp: false, testPoint: false } },
          { name: "R2", cell: "R0603", at: P(20, 10), rotation: 0, mirror: false, mag: 1, pcb: { side: "top", value: "", nets: ["B", "C"], labels: [], models: [], dnp: false, testPoint: false } },
        ],
        vias: [],
      },
    ],
    source: { format: "zhinu", files: [] },
    warnings: [],
  };
  extra(db);
  return db;
}
const top = (db: Layout) => db.cells.find((c) => c.name === db.top)!;

describe("rules (D0266)", () => {
  it("lengths with units, KiCad conditions", () => {
    expect(parseLength("0.2mm")).toBe(200_000);
    expect(parseLength("8mil")).toBe(203_200);
    expect(parseLength("0.5")).toBe(500_000);
    expect(compileCondition("A.NetClass == 'Power' && B.Type != 'Zone'").fn).toBeDefined();
    expect(compileCondition("A.insideArea('x')").error).toMatch(/insideArea/);
  });

  it("project minimums, net classes by pattern, custom rules: last explicit wins, clearance takes the larger class", () => {
    const pro = JSON.stringify({
      board: { design_settings: { rules: { min_clearance: 0.15, min_track_width: 0.2, min_hole_to_hole: 0.25 } } },
      net_settings: { classes: [{ name: "Default", clearance: 0.2, priority: 2147483647 }, { name: "HV", clearance: 1.0, priority: 0 }], netclass_patterns: [{ pattern: "HV*", netclass: "HV" }] },
    });
    const dru = `(version 1)
(rule "usb" (constraint clearance (min 0.3mm)) (condition "A.NetName == 'USB*'"))
(rule "usb tighter" (constraint clearance (min 0.25mm)) (condition "A.NetName == 'USB_D*'"))
(rule "odd" (constraint clearance (min 2mm)) (condition "A.insideArea('k')"))`;
    const rs = resolveRules(board(), { kicadPro: { name: "b.kicad_pro", text: pro }, kicadDru: { name: "b.kicad_dru", text: dru } });
    expect(rs.netClassOf("HV_IN")).toBe("HV");
    expect(constraint(rs, "clearance", { net: "HV_IN" }, { net: "GND" })?.min).toBe(mm(1));
    expect(constraint(rs, "clearance", { net: "X" }, { net: "GND" })?.min).toBe(mm(0.2));
    const usb = constraint(rs, "clearance", { net: "USB_DP" }, { net: "GND" })!;
    expect(usb.min).toBe(mm(0.25));
    expect(usb.rule.name).toBe("usb tighter");
    expect(usb.rule.source.text).toContain("b.kicad_dru");
    expect(constraint(rs, "track_width", { net: "X", layer: "F.Cu" })?.rule.source.text).toContain("min_track_width = 0.2");
    expect(rs.rules.find((r) => r.name === "odd")?.notApplied).toMatch(/insideArea/);
    expect(rs.warnings.join()).toMatch(/odd/);
    expect(describeRules(rs)).toContain("NOT APPLIED");
  });

  it("knowledge rules name their facts", () => {
    const rs = resolveRules(board(), { knowledge: [{ id: "current:/VIN", summary: "/VIN: tracks ≥ 0.8 mm (2 A)", why: "IPC-2221A", nets: ["A"], trackWidth: mm(0.8), facts: [{ uuid: "f1", text: "/VIN carries 2 A" }] }] });
    const r = constraint(rs, "track_width", { net: "A", layer: "F.Cu" })!;
    expect(r.min).toBe(mm(0.8));
    expect(r.rule.facts?.[0]?.text).toBe("/VIN carries 2 A");
  });
});

describe("DRC on a board (D0266)", () => {
  it("a clean board has no errors", () => {
    const db = board((d) => {
      top(d).shapes.push({ id: "t2", layer: "F.Cu", net: "C", purpose: "track", geom: { type: "path", points: [P(20.8, 10), P(25, 10)], width: mm(0.25), ends: "round" } });
      top(d).shapes.push({ id: "t3", layer: "F.Cu", net: "B", purpose: "track", geom: { type: "path", points: [P(4.2, 10), P(4.2, 15), P(19.2, 15), P(19.2, 10)], width: mm(0.25), ends: "round" } });
    });
    const r = runDrc(db, resolveRules(db));
    expect(r.findings.filter((f) => f.severity === "error")).toEqual([]);
  });

  it("clearance, short, track width, unconnected, edge, with the rule and its source", () => {
    const db = board((d) => {
      // 0.15 mm wide track of net C passing 0.1 mm from R1's pad 2 (net A).
      top(d).shapes.push({ id: "t2", layer: "F.Cu", net: "C", purpose: "track", geom: { type: "path", points: [P(5, 10.45 + 0.1 + 0.075), P(12, 10.625)], width: mm(0.15), ends: "round" } });
      // A track of net C crossing net A's track: a short.
      top(d).shapes.push({ id: "t3", layer: "F.Cu", net: "C", purpose: "track", geom: { type: "path", points: [P(9, 8), P(9, 12)], width: mm(0.25), ends: "round" } });
      // Copper 0.1 mm from the edge.
      top(d).shapes.push({ id: "t4", layer: "F.Cu", net: "C", purpose: "track", geom: { type: "path", points: [P(25, 0.225), P(28, 0.225)], width: mm(0.25), ends: "round" } });
    });
    const pro = JSON.stringify({ board: { design_settings: { rules: { min_track_width: 0.2, min_copper_edge_clearance: 0.3 } } }, net_settings: { classes: [{ name: "Default", clearance: 0.2 }] } });
    const rs = resolveRules(db, { kicadPro: { name: "t.kicad_pro", text: pro } });
    const r = runDrc(db, rs);
    const clr = r.findings.find((f) => f.check === "clearance")!;
    expect(clr.actual).toBeCloseTo(mm(0.1), -2);
    expect(clr.required).toBe(mm(0.2));
    expect(clr.rule?.source).toContain('classes "Default".clearance');
    expect(clr.message).toMatch(/R1 pad 2 \(A\)/);
    expect(r.counts.shorting_items).toBe(1);
    expect(r.findings.find((f) => f.check === "track_width")?.actual).toBe(mm(0.15));
    expect(r.findings.find((f) => f.check === "copper_edge_clearance")?.actual).toBeCloseTo(mm(0.1), -2);
    // Net B (R1.1, R2.1) has no track: one missing link; net C's tracks don't reach R2.2 (+ the edge stub).
    const unc = r.findings.filter((f) => f.check === "unconnected_items");
    expect(unc.some((f) => /^B is not connected/.test(f.message))).toBe(true);
    expect(describeDrc(r)).toMatch(/errors/);
  });

  it("vias: annular ring, drill, diameter, hole to hole; dangling", () => {
    const db = board((d) => {
      top(d).vias = [
        { at: P(15, 5), net: "A", diameter: mm(0.5), drill: mm(0.35), from: "F.Cu", to: "B.Cu", tented: [] },
        { at: P(15.6, 5), net: "C", diameter: mm(0.6), drill: mm(0.3), from: "F.Cu", to: "B.Cu", tented: [] },
      ];
    });
    const pro = JSON.stringify({ board: { design_settings: { rules: { min_via_annular_width: 0.1, min_through_hole_diameter: 0.3, min_via_diameter: 0.55, min_hole_to_hole: 0.3 } } } });
    const r = runDrc(db, resolveRules(db, { kicadPro: { name: "v.kicad_pro", text: pro } }));
    expect(r.findings.find((f) => f.check === "annular_width")?.actual).toBe(mm(0.075));
    expect(r.counts.via_diameter).toBe(1);
    expect(r.findings.find((f) => f.check === "hole_to_hole")?.actual).toBe(mm(0.6 - 0.175 - 0.15));
    expect(r.counts.via_dangling).toBe(2);
  });

  it("courtyards overlapping on the same side", () => {
    const db = board((d) => {
      top(d).instances[1]!.at = P(7, 10);
    });
    const r = runDrc(db, resolveRules(db), { checks: ["courtyards_overlap"] });
    expect(r.counts.courtyards_overlap).toBe(1);
    expect(r.findings[0]!.message).toMatch(/R1 and R2/);
  });

  it("waivers keep the finding, out of the counts, with who and why", () => {
    const db = board();
    const r = runDrc(db, resolveRules(db));
    const f = r.findings.find((x) => x.check === "unconnected_items")!;
    const w = applyWaivers(r, [{ finding: f.id, check: f.check, reason: "routed later", by: "Ben", origin: "human", at: "2026-11-26T22:00:00Z", status: "kept" }]);
    expect(w.findings.find((x) => x.id === f.id)?.waived?.reason).toBe("routed later");
    expect(w.waived).toBe(1);
    expect(w.errors).toBe(r.errors - 1);
    // An agent's waiver is a proposal: still counted.
    const p = applyWaivers(r, [{ finding: f.id, check: f.check, reason: "x", by: "claude-opus-5-5", origin: "ai", at: "", status: "proposed" }]);
    expect(p.errors).toBe(r.errors);
  });

  it("items are flattened in board coordinates", () => {
    const items = collectDrcItems(board());
    const pad = items.find((i) => i.id.startsWith("pad R2.2"))!;
    expect(pad.net).toBe("C");
    expect(pad.feature.rings![0]!.map((p) => p.x).sort((a, b) => a - b)[0]).toBe(mm(20.4));
  });
});

describe("DRC on a GF180 cell (D0266)", () => {
  it("flags each rule-breaking structure with its rule and nothing on the clean one", () => {
    const db = gf180RuleBreakers();
    const r = runDrc(db, resolveRules(db));
    const flagged = new Map<number, Set<string>>();
    for (const f of r.findings) (flagged.get(breakerAt(f.at.x)) ?? flagged.set(breakerAt(f.at.x), new Set()).get(breakerAt(f.at.x))!).add(f.rule!.id.replace(/^tech:/, ""));
    RULE_BREAKERS.forEach((b, k) => expect([...(flagged.get(k) ?? [])].sort()).toEqual(b.rules));
    expect(r.findings.every((f) => f.rule?.source.includes("gf180mcu_fd_pr@9f992d5"))).toBe(true);
  });
});

describe("LVS on a board (D0267)", () => {
  it("open, short and missing parts against the schematic", async () => {
    const { lvsPcb } = await import("./lvs.ts");
    // Schematic: R1.1–R2.1 (B), R1.2 alone with a track (A), R2.2 (C), plus R3 not on the board.
    const sch = [
      { name: "B", nodes: [{ ref: "R1", pin: "1" }, { ref: "R2", pin: "1" }] },
      { name: "A", nodes: [{ ref: "R1", pin: "2" }, { ref: "R3", pin: "1" }] },
      { name: "C", nodes: [{ ref: "R2", pin: "2" }, { ref: "R3", pin: "2" }] },
    ];
    const open = lvsPcb(board(), sch);
    expect(open.nets).toMatchObject({ total: 1, complete: 0, open: 1, shorted: 0 });
    expect(open.findings.find((f) => f.check === "lvs_open")?.message).toMatch(/^B is in 2 pieces/);
    expect(open.findings.some((f) => f.check === "missing_footprint")).toBe(true);
    // Route B, and short R2.2 (C) to it with a track whose label says B.
    const db = board((d) => {
      top(d).shapes.push({ id: "b", layer: "F.Cu", net: "B", purpose: "track", geom: { type: "path", points: [P(4.2, 10), P(4.2, 15), P(19.2, 15), P(19.2, 10)], width: mm(0.25), ends: "round" } });
      top(d).shapes.push({ id: "x", layer: "F.Cu", net: "B", purpose: "track", geom: { type: "path", points: [P(19.2, 15), P(20.8, 15), P(20.8, 10)], width: mm(0.25), ends: "round" } });
    });
    const r = lvsPcb(db, [...sch, { name: "C2", nodes: [{ ref: "R2", pin: "2" }, { ref: "R1", pin: "2" }] }]);
    expect(r.findings.find((f) => f.check === "lvs_short")?.message).toMatch(/B/);
    expect(r.summary).toMatch(/short/);
  });
});

describe("JLC's hole to track rule (batch 19 item 6, read 2026-11-30)", () => {
  it("a JLC 2-layer board gets a 0.2 mm hole clearance rule from its technology", () => {
    const rs = resolveRules(board((db) => (db.technology = JLC_2LAYER)));
    const r = rs.rules.find((x) => x.id === "tech:hole-to-track");
    expect(r).toMatchObject({ constraint: "hole_clearance", min: 200_000 });
    expect(r!.why).toMatch(/Via hole to track and NPTH to track/);
  });
});

describe("JLC's rules the DRC couldn't check before (batch 21 item H, D0408)", () => {
  const jlc = (extra: (db: Layout) => void) => board((db) => {
    db.technology = JLC_2LAYER;
    extra(db);
  });
  const cellOf = (db: Layout, n: string) => db.cells.find((c) => c.name === n)!;
  const run = (db: Layout) => runDrc(db, resolveRules(db)).findings;

  it("pad to silkscreen 0.15 mm: silk 0.1 mm from a pad's mask opening is flagged, 0.2 mm isn't", () => {
    const line = (y: number) => (db: Layout) => cellOf(db, "R0603").shapes.push({ layer: "F.SilkS", purpose: "drawing", geom: { type: "path", points: [P(-1.2, y), P(1.2, y)], width: mm(0.15), ends: "round" } });
    // Pads end at y = ±0.45; a 0.15 mm line at y 0.625 has its edge at 0.55 (0.1 mm off), at 0.725 → 0.2 mm off.
    const near = run(jlc(line(0.625))).filter((f) => f.check === "silk_over_copper");
    expect(near.length).toBeGreaterThan(0);
    expect(near[0]!.message).toMatch(/Silkscreen 0\.1(00)? mm from R\d pad \d.*needs 0\.15 mm \(pad-to-silk/);
    expect(near[0]!.severity).toBe("warning");
    expect(run(jlc(line(0.725))).filter((f) => f.check === "silk_over_copper")).toEqual([]);
    // Without the technology's rule (the plain board): only an overlap counts, as before.
    expect(runDrc(board(line(0.625)), resolveRules(board(line(0.625)))).findings.filter((f) => f.check === "silk_over_copper")).toEqual([]);
  });

  it("silk over an untented via's mask opening is silk_over_copper (KiCad found one in dry run 2); a tented via isn't", () => {
    const via = (tented: ("top" | "bottom")[]) => jlc((db) => {
      top(db).vias = [{ at: P(12, 10), net: "A", diameter: mm(0.6), drill: mm(0.3), from: "F.Cu", to: "B.Cu", tented }];
      top(db).shapes.push({ layer: "F.SilkS", purpose: "drawing", geom: { type: "path", points: [P(11, 10), P(13, 10)], width: mm(0.15), ends: "round" } });
    });
    expect(run(via([])).filter((f) => f.check === "silk_over_copper" && f.items.some((i) => /^via/.test(i.id))).length).toBe(1);
    expect(run(via(["top", "bottom"])).filter((f) => f.check === "silk_over_copper")).toEqual([]);
  });

  it("smallest SMD pad 0.25 × 0.25 mm", () => {
    const small = jlc((db) => (cellOf(db, "R0603").pads![0]!.size = { w: mm(0.2), h: mm(0.4) }));
    const f = run(small).filter((x) => x.check === "pad_size");
    expect(f.length).toBe(2); // R1 and R2's pad 1
    expect(f[0]!.message).toMatch(/pad 1 .* is 0\.2 mm × 0\.4 mm; the smallest pad is 0\.25 mm each way \(smd-pad-size/);
    expect(run(jlc(() => {})).filter((x) => x.check === "pad_size")).toEqual([]);
  });

  it("plated slot 0.5 mm wide; copper to a routed slot 0.2 mm (a slot is an edge)", () => {
    const slot = (w: number, plated: boolean, at = 1.6) => (db: Layout) => {
      cellOf(db, "R0603").pads!.push({ number: plated ? "3" : "", kind: plated ? "tht" : "npth", shape: "oval", at: P(0, plated ? 1.6 : at), rotation: 0, size: { w: mm(plated ? w + 0.6 : w), h: mm(plated ? 2.6 : 2) }, drill: { w: mm(w), h: mm(2) }, layers: plated ? ["F.Cu", "B.Cu"] : [], otherLayers: [] } as never);
    };
    const narrow = run(jlc(slot(0.4, true))).filter((f) => f.check === "drill_out_of_range" && /Slot/.test(f.message));
    expect(narrow.length).toBe(2);
    expect(narrow[0]!.message).toMatch(/Slot 0\.4 mm wide .* needs at least 0\.5 mm \(plated-slot/);
    expect(run(jlc(slot(0.6, true))).filter((f) => /Slot/.test(f.message))).toEqual([]);
    // An NPTH slot 0.6 × 2 mm at y 1.6: its round end (centre y 0.9, r 0.3) is 0.302 mm from the pads' inner corners
    // (0.4, 0.45) — clear of 0.2 mm; moved up to y 1.35 it is 0.147 mm off: under.
    // KiCad's default copper-to-edge (0.5 mm) is larger than JLC's and wins, as in KiCad; a project setting 0 leaves JLC's.
    const pro = { kicadPro: { name: "t.kicad_pro", text: JSON.stringify({ board: { design_settings: { rules: { min_copper_edge_clearance: 0 } } } }) } };
    const runP = (db: Layout) => runDrc(db, resolveRules(db, pro)).findings;
    expect(runP(jlc(slot(0.6, false))).filter((f) => f.items.some((i) => /^slot /.test(i.id)))).toEqual([]);
    const edge = runP(jlc(slot(0.6, false, 1.35))).filter((f) => f.check === "copper_edge_clearance" && f.items.some((i) => /^slot /.test(i.id)));
    expect(edge.length).toBeGreaterThan(0);
    expect(edge[0]!.message).toMatch(/Copper 0\.1\d+ mm from the board edge: R\d pad [12].*needs 0\.2 mm/);
  });

  it("the rules come from the technology with their source; v3 layouts still read (v4 only grew the enum)", async () => {
    const rs = resolveRules(jlc(() => {}));
    expect(rs.rules.find((r) => r.id === "tech:pad-to-silk")).toMatchObject({ constraint: "silk_clearance", min: 150_000, layers: ["*.Mask"] });
    expect(rs.rules.find((r) => r.id === "tech:smd-pad-size")).toMatchObject({ constraint: "pad_size", min: 250_000 });
    expect(rs.rules.find((r) => r.id === "tech:plated-slot")).toMatchObject({ constraint: "slot_width", min: 500_000, hole: "pth" });
    const { migrateLayout } = await import("./model.ts");
    expect(migrateLayout({ ...jlc(() => {}), layoutSchemaVersion: 3 }).layoutSchemaVersion).toBe(LAYOUT_SCHEMA_VERSION);
  });
});

describe("JLC rows the technology files lacked (batch 22 item D, D0414–D0416)", () => {
  const withTech = (tech: Layout["technology"], extra: (db: Layout) => void) => board((db) => {
    db.technology = tech;
    extra(db);
  });
  const jlc = (extra: (db: Layout) => void) => withTech(JLC_2LAYER, extra);
  const cellOf = (db: Layout, n: string) => db.cells.find((c) => c.name === n)!;
  const run = (db: Layout) => runDrc(db, resolveRules(db)).findings;
  const track = (id: string, net: string, layer: string, pts: [number, number][]) => (db: Layout) =>
    top(db).shapes.push({ id, layer, net, purpose: "track", geom: { type: "path", points: pts.map(([x, y]) => P(x, y)), width: mm(0.25), ends: "round" } } as never);
  /** A through-hole pad of the R0603 cell at (0, -3) (so at (5, 7) on R1): round, drill d, copper d + 0.2. */
  const tht = (d: number, details?: object, at: [number, number] = [0, -3], number = "3") => (db: Layout) =>
    cellOf(db, "R0603").pads!.push({ number, kind: "tht", shape: "circle", at: P(...at), rotation: 0, size: { w: mm(d + 0.2), h: mm(d + 0.2) }, drill: { w: mm(d), h: mm(d) }, layers: ["F.Cu", "B.Cu"], otherLayers: [], ...(details ? { details } : {}) } as never);
  const holeFindings = (db: Layout) => run(db).filter((f) => f.check === "hole_clearance");

  it("PTH to track 0.28 mm: a plated pad hole 0.25 mm from another net's track is flagged; a via hole at that gap (0.2 mm) isn't", () => {
    // Hole edge at y 7.4, the track's edge at 7.775 − 0.125 = 7.65: a 0.25 mm gap.
    const near = (extra: (db: Layout) => void) => jlc((db) => (extra(db), track("t2", "A", "F.Cu", [[3, 7.775], [7, 7.775]])(db)));
    const f = holeFindings(near(tht(0.8)));
    expect(f.length).toBe(1);
    expect(f[0]!.message).toMatch(/Hole clearance 0\.25 mm .* needs 0\.28 mm \(pth-to-track/);
    const viaNear = jlc((db) => {
      top(db).vias = [{ at: P(5, 7), net: "C", diameter: mm(1.0), drill: mm(0.8), from: "F.Cu", to: "B.Cu", tented: [] }];
      track("t2", "A", "F.Cu", [[3, 7.775], [7, 7.775]])(db);
    });
    expect(holeFindings(viaNear)).toEqual([]);
    // 0.3 mm gap is fine for the PTH.
    expect(holeFindings(jlc((db) => (tht(0.8)(db), track("t2", "A", "F.Cu", [[3, 7.825], [7, 7.825]])(db))))).toEqual([]);
  });

  it("inner layers: plated pad hole to inner copper 0.3 mm (0.29 mm is flagged on In1.Cu, fine on F.Cu); via hole 0.2 mm on inner layers only", () => {
    const at = (layer: string) => withTech(JLC_4LAYER, (db) => (tht(0.8)(db), track("t3", "A", layer, [[3, 7.815], [7, 7.815]])(db)));
    // Hole edge 7.4, track edge 7.815 − 0.125 = 7.69: 0.29 mm.
    const inner = holeFindings(at("In1.Cu"));
    expect(inner.length).toBe(1);
    expect(inner[0]!.message).toMatch(/needs 0\.3 mm \(inner-pth-hole-to-copper/);
    expect(holeFindings(at("F.Cu"))).toEqual([]);
    const rs = resolveRules(at("In1.Cu"));
    expect(rs.rules.find((r) => r.id === "tech:inner-via-hole-to-copper")).toMatchObject({ constraint: "hole_clearance", min: 200_000, layers: ["inner"], hole: "via" });
    const viaHole = { kind: "hole" as const, plated: true, via: true };
    const innerVia = rs.rules.find((r) => r.id === "tech:inner-via-hole-to-copper")!;
    expect(ruleApplies(rs, innerVia, viaHole, { kind: "track", layer: "In1.Cu", net: "A" })).toBe(true);
    expect(ruleApplies(rs, innerVia, viaHole, { kind: "track", layer: "F.Cu", net: "A" })).toBe(false);
    expect(ruleApplies(rs, innerVia, { kind: "hole", plated: true }, { kind: "track", layer: "In1.Cu", net: "A" })).toBe(false);
    // A via hole next to inner copper at 0.15 mm is caught (by this and the all-layer rule); the 2-layer file has no inner rules.
    expect(JLC_2LAYER.rules.some((r) => r.hole === "via")).toBe(false);
    expect(JLC_4LAYER.rules.filter((r) => r.layer === "inner").map((r) => [r.id, r.hole, r.min])).toEqual([["inner-via-hole-to-copper", "via", 200_000], ["inner-pth-hole-to-copper", "pth", 300_000]]);
  });

  it("non-plated slot 1.0 mm wide: a 0.6 mm NPTH slot is flagged, a 1.2 mm one isn't; plated slots keep 0.5 mm", () => {
    const slot = (w: number, plated: boolean) => (db: Layout) =>
      cellOf(db, "R0603").pads!.push({ number: plated ? "3" : "", kind: plated ? "tht" : "npth", shape: "oval", at: P(0, plated ? 1.6 : 4), rotation: 0, size: { w: mm(plated ? w + 0.6 : w), h: mm(plated ? 2.6 : 3) }, drill: { w: mm(w), h: mm(2.5) }, layers: plated ? ["F.Cu", "B.Cu"] : [], otherLayers: [] } as never);
    const slots = (db: Layout) => run(db).filter((f) => f.check === "drill_out_of_range" && /Slot/.test(f.message));
    const narrow = slots(jlc(slot(0.6, false)));
    expect(narrow.length).toBe(2);
    expect(narrow[0]!.message).toMatch(/Slot 0\.6 mm wide .* needs at least 1 mm \(npth-slot-width/);
    expect(slots(jlc(slot(1.2, false)))).toEqual([]);
    expect(slots(jlc(slot(0.6, true)))).toEqual([]);
  });

  it("same-net track spacing 0.25 mm: two tracks of one net 0.15 mm apart are a warning; 0.3 mm apart, touching, or other nets aren't", () => {
    const f = (gap: number, net2 = "A") => run(jlc(track("t2", net2, "F.Cu", [[8, 10.25 + gap], [12, 10.25 + gap]]))).filter((x) => x.check === "same_net_spacing");
    const near = f(0.15);
    expect(near.length).toBe(1);
    expect(near[0]!.severity).toBe("warning");
    expect(near[0]!.message).toMatch(/Two tracks of A are 0\.15 mm apart on F\.Cu; the fab needs 0\.25 mm .*same-net-spacing/);
    expect(f(0.3)).toEqual([]);
    expect(f(0.15, "C")).toEqual([]);
    // A second run that starts on the first's end is the same copper.
    expect(run(jlc(track("t2", "A", "F.Cu", [[10, 10], [12, 12]]))).filter((x) => x.check === "same_net_spacing")).toEqual([]);
    // No technology rule, no check.
    expect(run(board(track("t2", "A", "F.Cu", [[8, 10.4], [12, 10.4]]))).filter((x) => x.check === "same_net_spacing")).toEqual([]);
  });

  it("same-net track spacing: a 45° corner (short middle segment) is one piece of copper, not two tracks too close (review b22-review-zhinu)", () => {
    // A → short diagonal → C: the ends of A and C are 0.17 mm apart edge to edge, but the diagonal fills that gap.
    const corner = (split: boolean) => (db: Layout) =>
      split
        ? (track("k1", "K", "F.Cu", [[20, 20], [21, 20]])(db), track("k2", "K", "F.Cu", [[21, 20], [21.3, 20.3]])(db), track("k3", "K", "F.Cu", [[21.3, 20.3], [21.3, 21.3]])(db))
        : track("k1", "K", "F.Cu", [[20, 20], [21, 20], [21.3, 20.3], [21.3, 21.3]])(db);
    expect(run(jlc(corner(true))).filter((x) => x.check === "same_net_spacing")).toEqual([]);
    expect(run(jlc(corner(false))).filter((x) => x.check === "same_net_spacing")).toEqual([]);
    // A real U-turn with a narrow slot is still found: two runs 0.15 mm apart joined 2 mm away.
    const u = (db: Layout) => (track("u1", "K", "F.Cu", [[20, 30], [24, 30]])(db), track("u2", "K", "F.Cu", [[24, 30], [24, 30.4]])(db), track("u3", "K", "F.Cu", [[24, 30.4], [20, 30.4]])(db));
    expect(run(jlc(u)).filter((x) => x.check === "same_net_spacing").length).toBeGreaterThan(0);
  });

  it("castellated holes (pad property castellated): hole 0.5 mm, hole to hole 0.5 mm; an ordinary PTH keeps 0.45 mm", () => {
    const cast = { property: "castellated" };
    const small = run(jlc(tht(0.4, cast))).filter((f) => f.check === "drill_out_of_range");
    expect(small.length).toBe(2); // R1 and R2
    expect(small[0]!.message).toMatch(/needs at least 0\.5 mm \(castellated-drill/);
    expect(run(jlc(tht(0.4))).filter((f) => f.check === "drill_out_of_range")).toEqual([]);
    // Two holes of 0.5 mm with 0.47 mm between their edges: under 0.5 (castellated), over 0.45 (ordinary).
    const two = (details?: object) => jlc((db) => (tht(0.5, details, [0, -3], "3")(db), tht(0.5, details, [0.97, -3], "4")(db)));
    const hh = (db: Layout) => run(db).filter((f) => f.check === "hole_to_hole");
    expect(hh(two(cast)).length).toBeGreaterThan(0);
    expect(hh(two(cast))[0]!.message).toMatch(/needs 0\.5 mm \(castellated-hole-to-hole/);
    expect(hh(two())).toEqual([]);
  });

  it("2 oz copper (D0416): the 2-layer 2 oz file has JLC's 2 oz track / space, annular ring and mask bridge, copper 0.07 mm; everything else as 1 oz", () => {
    const rs = resolveRules(withTech(JLC_2LAYER_2OZ, () => {}));
    expect(constraint(rs, "track_width", { net: "X", layer: "F.Cu" })?.min).toBe(160_000);
    // (KiCad's own 0.2 mm board default is larger and wins in the DRC; the file's rule is what JLC says.)
    expect(rs.rules.find((r) => r.id === "tech:track-spacing")).toMatchObject({ constraint: "clearance", min: 160_000 });
    expect(constraint(rs, "annular_width", { kind: "pad" })?.min).toBe(254_000);
    expect(rs.rules.find((r) => r.id === "tech:mask-bridge")).toMatchObject({ min: 200_000 });
    expect(JLC_2LAYER_2OZ.layers.filter((l) => l.role === "conductor").map((l) => l.thickness)).toEqual([70_000, 70_000]);
    const others = (t: Layout["technology"]) => t.rules.filter((r) => !["track-width", "track-spacing", "annular-ring", "mask-bridge"].includes(r.id)).map(({ cite, source, ...r }) => r);
    expect(others(JLC_2LAYER_2OZ)).toEqual(others(JLC_2LAYER));
    // 1 oz is unchanged.
    expect(constraint(resolveRules(jlc(() => {})), "track_width", { net: "X", layer: "F.Cu" })?.min).toBe(100_000);
  });

  it("the layout format is 10 (blocks to any depth and on the other side, batch 49), and v5 reads as 10", async () => {
    expect(LAYOUT_SCHEMA_VERSION).toBe(10);
    const { migrateLayout } = await import("./model.ts");
    expect(migrateLayout({ ...jlc(() => {}), layoutSchemaVersion: 5 }).layoutSchemaVersion).toBe(10);
  });
});

describe("a no-connect pin with several pads (G47, D0409)", () => {
  const shield = (net: string) => board((db) => {
    db.cells.push({ name: "SHELL", shapes: [], instances: [], pads: [
      { number: "S1", kind: "smd", shape: "rect", at: P(-3, 0), rotation: 0, size: { w: mm(1), h: mm(1) }, layers: ["F.Cu"], otherLayers: ["F.Mask"] },
      { number: "S1", kind: "smd", shape: "rect", at: P(3, 0), rotation: 0, size: { w: mm(1), h: mm(1) }, layers: ["F.Cu"], otherLayers: ["F.Mask"] },
    ] });
    top(db).instances.push({ name: "J1", cell: "SHELL", at: P(15, 4), rotation: 0, mirror: false, mag: 1, pcb: { side: "top", value: "", nets: [net, net], labels: [], models: [], dnp: false, testPoint: false } });
  });

  it("its pads floating apart aren't unconnected items; the report names them for the agent", () => {
    const r = runDrc(shield("unconnected-(J1-SHIELD-PadS1)"), resolveRules(shield("x")));
    expect(r.findings.filter((f) => f.items.some((i) => /J1/.test(i.label)) && f.check === "unconnected_items")).toEqual([]);
    expect(r.floating).toEqual([expect.stringMatching(/^J1 pin S1 \(2 pads, no-connect\): its pads float apart.*tied to GND or its pads joined/)]);
    expect(describeDrc(r)).toMatch(/Floating: J1 pin S1/);
  });

  it("tied to a real net (GND), its pads are unconnected until routed, as any net", () => {
    const r = runDrc(shield("GND"), resolveRules(shield("GND")));
    expect(r.findings.filter((f) => f.check === "unconnected_items" && /GND/.test(f.message)).length).toBe(1);
    expect(r.floating).toBeUndefined();
  });
});
