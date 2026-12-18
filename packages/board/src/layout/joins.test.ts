import { describe, expect, it } from "vitest";
import { collectDrcItems, runDrc } from "./drc.ts";
import { JOIN_BREAKERS, testLedBoard } from "./join-fixtures.ts";
import { padAnchors } from "./joins.ts";
import type { Layout } from "./model.ts";
import { applyPlaceOps } from "./placement.ts";
import { autoroute, planRoute, trackEndsOffAnchors } from "./route.ts";
import { resolveRules } from "./rules.ts";

const mm = (v: number) => Math.round(v * 1e6);
const prov = { by: "test", origin: "human" as const, at: "2026-11-27T00:00:00Z" };
const JOIN = ["acid_trap", "track_end_off_pad", "track_pad_overlap", "copper_sliver"] as const;

const endsOffAnchors = trackEndsOffAnchors;

const joinCounts = (db: Layout) => {
  const r = runDrc(db, resolveRules(db), { checks: [...JOIN] });
  const c: Record<string, number> = {};
  for (const f of r.findings) c[f.check] = (c[f.check] ?? 0) + 1;
  return { counts: c, findings: r.findings };
};

describe("pad anchors (D0311)", () => {
  it("centre, and on an oblong pad the two long-axis points (KiCad rectBreakouts' d_offset)", () => {
    const db = testLedBoard();
    const j11 = collectDrcItems(db).find((i) => i.kind === "pad" && i.label.startsWith("J1 pad 1"))!;
    // J1.1: 2.51 × 1 mm at (2.345, 4.73): ±(2.51 − 1)/2 = ±0.755 mm along x.
    expect(padAnchors(j11)).toEqual([{ x: mm(2.345), y: mm(4.73) }, { x: mm(3.1), y: mm(4.73) }, { x: mm(1.59), y: mm(4.73) }]);
  });
});

describe("join checks (D0312, D0313)", () => {
  for (const b of JOIN_BREAKERS) {
    it(`${b.name}: ${b.breaks ? `breaks ${b.breaks} and nothing else of the join checks` : "breaks none"}`, () => {
      const { counts, findings } = joinCounts(b.db());
      expect(Object.keys(counts), findings.map((f) => f.message).join("\n")).toEqual(b.breaks ? [b.breaks] : []);
      for (const f of findings) expect(f.rule?.source, f.check).toBeTruthy();
    });
  }

  it("test LED routed as before D0311: every grazing end is flagged (overlap); severities as planned", () => {
    const { counts, findings } = joinCounts(testLedBoard({ grazing: true }));
    expect(counts.track_pad_overlap, findings.map((f) => f.message).join("\n")).toBe(6);
    expect(findings.find((f) => f.check === "track_pad_overlap")!.severity).toBe("error");
    expect(findings.find((f) => f.check === "track_pad_overlap")!.message).toMatch(/reaches only 0\.0\d+ mm into/);
  });

  it("acid trap and off-pad are warnings; the project's rule_severities can change them", () => {
    const db = JOIN_BREAKERS.find((b) => b.name === "acid-trap")!.db();
    expect(runDrc(db, resolveRules(db), { checks: ["acid_trap"] }).findings[0]!.severity).toBe("warning");
    const pro = { name: "x.kicad_pro", text: JSON.stringify({ board: { design_settings: { rule_severities: { acid_trap: "error" } } } }) };
    expect(runDrc(db, resolveRules(db, { kicadPro: pro }), { checks: ["acid_trap"] }).findings[0]!.severity).toBe("error");
  });

  it("thresholds come from the technology (JLC's 0.1 mm spacing)", () => {
    const rs = resolveRules(testLedBoard());
    const r = rs.rules.find((x) => x.id === "join:acid_trap")!;
    expect(r.min).toBe(mm(0.1));
    expect(r.source.text).toMatch(/JLCPCB/);
  });
});

describe("join checks on other technologies (D0314)", () => {
  it("a package substrate gets them, with its own spacing as the acid-trap width", () => {
    const db = testLedBoard({ grazing: true });
    db.technology = { ...db.technology, id: "pkg", name: "test substrate", kind: "package", rules: [{ id: "cu-space", check: "spacing", layer: "*.Cu", min: 15_000, why: "test", source: "test" }] };
    const rs = resolveRules(db);
    expect(rs.rules.find((r) => r.id === "join:acid_trap")!.min).toBe(15_000);
    const r = runDrc(db, rs);
    expect(r.checks).toContain("track_pad_overlap");
    // 0.019 mm of overlap is more than half of 15 µm: no overlap finding, but every end is off its pad's anchor.
    expect(r.counts.track_pad_overlap ?? 0).toBe(0);
    expect(r.counts.track_end_off_pad).toBe(6);
  });

  it("an IC cell doesn't (no join rules, no join checks)", () => {
    const db = testLedBoard({ grazing: true });
    db.technology = { ...db.technology, kind: "ic", rules: [] };
    const rs = resolveRules(db);
    expect(rs.rules.some((r) => r.id.startsWith("join:"))).toBe(false);
    expect(runDrc(db, rs).checks).not.toContain("acid_trap");
  });
});

describe("routing ends at pad anchors (D0311)", () => {
  it("autoroutes test LED: every end at an anchor, no join findings, no DRC errors", async () => {
    const db = testLedBoard();
    const rs = resolveRules(db);
    const r = await autoroute(db, rs);
    expect(r.unrouted, r.text).toBe(0);
    const after = applyPlaceOps(db, r.ops, prov).db;
    expect(endsOffAnchors(after)).toEqual([]);
    const drc = runDrc(after, rs);
    expect(drc.findings.filter((f) => f.severity === "error").map((f) => f.message)).toEqual([]);
    expect(drc.findings.filter((f) => (JOIN as readonly string[]).includes(f.check)).map((f) => f.message)).toEqual([]);
  });

  it("the Path tool's plan ends at the other pad's anchor when it joins", () => {
    const db = testLedBoard();
    const rs = resolveRules(db);
    // From R1.2's centre to the cursor near LED1.2's edge.
    const p = planRoute(db, rs, { net: "N1", layer: "F.Cu", from: { x: mm(11.9125), y: mm(4) }, to: { x: mm(12.3), y: mm(7.9) } });
    expect(p.joined, p.text).toBe(true);
    const end = p.points.at(-1)!;
    // LED1.2 is 0.975 × 1.4 mm: its anchors are the centre and ±0.2125 mm along y; from above, the upper one.
    expect([{ x: mm(11.9375), y: mm(8.5) }, { x: mm(11.9375), y: mm(8.2875) }, { x: mm(11.9375), y: mm(8.7125) }]).toContainEqual(end);
  });

  it("reports a net unrouted rather than grazing when no join to an anchor is clear", async () => {
    const db = testLedBoard();
    // Another net's track hugging R1.1 and LED1.1 all round at 0.2 mm (clearance): only grazing ends would fit.
    const top = db.cells.find((c) => c.name === db.top)!;
    const ring = (x0: number, y0: number, x1: number, y1: number) => ({ layer: "F.Cu", net: "X", purpose: "track" as const, geom: { type: "path" as const, points: [{ x: mm(x0), y: mm(y0) }, { x: mm(x1), y: mm(y0) }, { x: mm(x1), y: mm(y1) }, { x: mm(x0), y: mm(y1) }, { x: mm(x0), y: mm(y0) }], width: mm(0.1), ends: "round" as const } });
    top.shapes.push(ring(9.575 - 0.25, 3.3 - 0.25, 10.6 + 0.25, 4.7 + 0.25));
    const r = await autoroute(db, resolveRules(db), { layers: ["F.Cu"], rounds: 1 });
    expect(r.failed).toContain("VIN");
    const after = applyPlaceOps(db, r.ops, prov).db;
    expect(joinCounts(after).counts.track_pad_overlap ?? 0).toBe(0);
  });
});
