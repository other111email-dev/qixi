/**
 * Batch 14 items 13 and 14 (D0319, D0320): the clean-up pass after the grid search (straight 0° / 45° / 90°
 * runs, no staircases, no acute corners, ends at pad anchors), one route per connection, and router vias
 * that pass the DRC of every technology in the repo.
 */
import { describe, expect, it } from "vitest";
import { applyPlaceOps } from "./placement.ts";
import { runDrc } from "./drc.ts";
import { LAYOUT_SCHEMA_VERSION, type Layout, topCell } from "./model.ts";
import { autoroute, cleanPath, cornerCost, planRoute, routeItems, routerVia, trackEndsOffAnchors, unroutedNets } from "./route.ts";
import { constraint, resolveRules } from "./rules.ts";
import { clockAmpBoard } from "./route-fixtures.ts";
import { JLC_2LAYER, TECHNOLOGIES } from "./tech.ts";
import { acuteAt } from "./joins.ts";
import type { Pt } from "./poly.ts";

const mm = (v: number) => Math.round(v * 1e6);
const P = (x: number, y: number) => ({ x: mm(x), y: mm(y) });
const prov = { by: "test", origin: "human" as const, at: "2026-11-27T00:00:00Z" };
const VIA_CHECKS = ["annular_width", "via_diameter", "drill_out_of_range"] as const;

/** Segment directions are 0° / 45° / 90° (multiples of 45°). */
const on45 = (a: Pt, b: Pt) => a.x === b.x || a.y === b.y || Math.abs(b.x - a.x) === Math.abs(b.y - a.y);

describe("the clean-up pass (D0319)", () => {
  it("turns a grid staircase into one 45° segment", () => {
    // A staircase from (0,0) to (5,5) mm in 0.25 mm steps: right, down, right, down…
    const st: Pt[] = [P(0, 0)];
    for (let i = 0; i < 20; i++) {
      st.push({ x: st.at(-1)!.x + mm(0.25), y: st.at(-1)!.y });
      st.push({ x: st.at(-1)!.x, y: st.at(-1)!.y + mm(0.25) });
    }
    const ends = st.at(-1)!;
    expect(ends).toEqual(P(5, 5));
    expect(cleanPath(st, () => true, mm(0.5))).toEqual([P(0, 0), P(5, 5)]);
  });

  it("an off-45° run becomes the two-segment 45° posture, ends kept", () => {
    const st: Pt[] = [P(0, 0)];
    for (let i = 0; i < 10; i++) {
      st.push({ x: st.at(-1)!.x + mm(0.5), y: st.at(-1)!.y });
      st.push({ x: st.at(-1)!.x + mm(0.25), y: st.at(-1)!.y + mm(0.25) });
    }
    const out = cleanPath(st, () => true, mm(0.5));
    expect(out).toHaveLength(3);
    expect(out[0]).toEqual(P(0, 0));
    expect(out.at(-1)).toEqual(st.at(-1));
    for (let i = 1; i < out.length; i++) expect(on45(out[i - 1]!, out[i]!)).toBe(true);
  });

  it("keeps clearance: a bypass that would collide isn't taken", () => {
    // An L round a blocked corner: the diagonal short-cut through (2.5, 2.5) is blocked.
    const l: Pt[] = [P(0, 0), P(0, 5), P(5, 5)];
    const blocked = (a: Pt, b: Pt) => !(a.x !== b.x && a.y !== b.y); // only straight segments allowed
    expect(cleanPath(l, blocked)).toEqual(l);
  });

  it("never makes an acute corner", () => {
    const zig: Pt[] = [P(0, 0), P(4, 0), P(4, 1), P(1, 1), P(1, 3)];
    const out = cleanPath(zig, () => true);
    for (let i = 1; i < out.length - 1; i++) expect(acuteAt(out[i - 1]!, out[i]!, out[i + 1]!)).toBe(false);
  });

  it("uses KiCad's corner costs (COST_ESTIMATOR::CornerCost)", () => {
    expect(cornerCost(P(0, 0), P(1, 0), P(2, 0))).toBe(5);
    expect(cornerCost(P(0, 0), P(1, 0), P(2, 1))).toBe(10);
    expect(cornerCost(P(0, 0), P(1, 0), P(1, 1))).toBe(30);
    expect(cornerCost(P(0, 0), P(1, 0), P(0, 1))).toBe(50);
  });
});

describe("autorouting a test-clock-amp-like board (batch 14 items 13, 14)", () => {
  it("routes every connection once, in straight 45° runs, with vias that pass, and no DRC errors", async () => {
    const db = clockAmpBoard();
    const rs = resolveRules(db);
    expect(topCell(db).instances).toHaveLength(14);
    const r = await autoroute(db, rs);
    void r.text;
    expect(r.unrouted, r.text).toBe(0);
    const after = applyPlaceOps(db, r.ops, prov).db;
    expect(unroutedNets(routeItems(after)).size).toBe(0);
    // One route per connection: a net in n pieces gets n − 1 connections, and no second autoroute work.
    for (const n of r.nets) expect(n.made, n.net).toBe(n.needed);
    expect((await autoroute(after, rs)).ops).toEqual([]);
    const tracks = topCell(after).shapes.filter((s) => s.purpose === "track");
    const w = Math.min(...tracks.map((t) => (t.geom.type === "path" ? t.geom.width : Infinity)));
    let short = 0, segs = 0;
    for (const t of tracks) {
      if (t.geom.type !== "path") continue;
      const p = t.geom.points;
      for (let i = 1; i < p.length; i++) {
        segs++;
        // 0° / 45° / 90°, except a join's last step onto a pad anchor (off the grid).
        if (i > 1 && i < p.length - 1) expect(on45(p[i - 1]!, p[i]!), `${t.net}: ${JSON.stringify([p[i - 1], p[i]])}`).toBe(true);
        if (i > 1 && i < p.length - 1 && Math.hypot(p[i]!.x - p[i - 1]!.x, p[i]!.y - p[i - 1]!.y) < 2 * w) short++;
      }
      for (let i = 1; i < p.length - 1; i++) expect(acuteAt(p[i - 1]!, p[i]!, p[i + 1]!), `${t.net} acute at ${JSON.stringify(p[i])}`).toBe(false);
    }
    // Inner steps shorter than 2 × width: only where pads force them (a few), never a staircase.
    expect(short, `${short} short steps of ${segs}`).toBeLessThanOrEqual(Math.ceil(segs * 0.05));
    expect(trackEndsOffAnchors(after)).toEqual([]);
    // Vias: the technology's (JLC: 0.18 mm ring), every one passes.
    for (const v of topCell(after).vias ?? []) expect((v.diameter - v.drill) / 2).toBeGreaterThanOrEqual(mm(0.18));
    const drc = runDrc(after, rs);
    expect(drc.findings.filter((f) => f.severity === "error").map((f) => `${f.check}: ${f.message}`)).toEqual([]);
  }, 300_000);

  it("the Path tool (W) gets the same clean-up: 45° runs from the click to the pad", () => {
    const db = clockAmpBoard();
    const rs = resolveRules(db);
    // OUT: from U1.6 to R6.1, on F.Cu.
    const p = planRoute(db, rs, { net: "OUT", layer: "F.Cu", from: P(27.475, 20.635), to: P(35.0875, 22) });
    expect(p.joined, p.text).toBe(true);
    for (let i = 2; i < p.points.length - 1; i++) expect(on45(p.points[i - 1]!, p.points[i]!)).toBe(true);
    expect(p.points.length).toBeLessThanOrEqual(4);
  });

  it("a wider track for more current: one track at the asked width, not two", async () => {
    const db = clockAmpBoard();
    const rs = resolveRules(db);
    const r = await autoroute(db, rs, { nets: ["+12V"], widths: { "+12V": mm(0.6) } });
    const t = r.ops.filter((o) => o.op === "add_shape");
    expect(t.length).toBeGreaterThan(0);
    for (const o of t) if (o.op === "add_shape" && o.shape.geom.type === "path") expect(o.shape.geom.width).toBe(mm(0.6));
    expect(r.nets[0]!.made).toBe(r.nets[0]!.needed);
    expect(r.nets[0]!.rules).toMatch(/asked for/);
  }, 120_000);
});

describe("router vias follow the technology's rules (D0320)", () => {
  it("JLC: the NPTH drill minimum is for unplated holes, not vias", () => {
    const db = clockAmpBoard();
    const rs = resolveRules(db);
    expect(constraint(rs, "hole_size", { kind: "hole", plated: false })?.min).toBe(mm(0.5));
    expect(constraint(rs, "hole_size", { kind: "hole", plated: true, via: true })?.min).toBeLessThan(mm(0.5));
    const v = routerVia(rs, "GND");
    expect(v.problems).toEqual([]);
    expect(v.via.drill).toBe(mm(0.3));
    expect((v.via.diameter - v.via.drill) / 2).toBeGreaterThanOrEqual(mm(0.18));
    expect(v.why).toMatch(/ring/);
  });

  for (const tech of TECHNOLOGIES) {
    it(`${tech.id}: the router's via passes drc.ts`, () => {
      const outline = tech.layers.find((l) => l.role === "outline")!.id;
      const cu = tech.layers.filter((l) => l.role === "conductor").sort((a, b) => a.order - b.order).map((l) => l.id);
      const db: Layout = {
        layoutSchemaVersion: LAYOUT_SCHEMA_VERSION, technology: tech, top: "t", source: { format: "zhinu", files: [] }, warnings: [],
        cells: [{ name: "t", instances: [], vias: [], zones: [], shapes: [{ id: "o", layer: outline, purpose: "outline", geom: { type: "polygon", points: [P(0, 0), P(10, 0), P(10, 10), P(0, 10)], width: 0, filled: false } }] }],
      };
      const rs = resolveRules(db);
      const v = routerVia(rs, null);
      if (tech.kind === "ic") {
        expect(v.problems.length).toBeGreaterThan(0); // no through vias on a chip: the router says so
        return;
      }
      expect(v.problems).toEqual([]);
      const withVia = applyPlaceOps(db, [{ op: "add_via", via: { at: P(5, 5), net: null, diameter: v.via.diameter, drill: v.via.drill, from: cu[0]!, to: cu.at(-1)!, tented: [] } }], prov).db;
      const f = runDrc(withVia, rs, { checks: [...VIA_CHECKS] }).findings;
      expect(f.map((x) => x.message)).toEqual([]);
    });
  }

  it("says so when no via can pass (a drill maximum under the minimum)", () => {
    const db = clockAmpBoard();
    const rs = resolveRules(db);
    rs.rules.push({ id: "t", name: "tiny holes", constraint: "hole_size", max: mm(0.1), severity: "error", explicit: false, why: "test", source: { kind: "default", ref: "t", text: "test" } });
    const v = routerVia(rs, null);
    expect(v.problems.join(" ")).toMatch(/over the 0.1 mm maximum/);
  });
});

void JLC_2LAYER;
