/**
 * Batch 36 q1: the `drag` op (KiCad's Drag, drag.ts): tracks on a dragged part's pads follow, bent at 45°;
 * tracks between two dragged parts move whole; `move` leaves every track; one inverse batch undoes it all.
 */
import { describe, expect, it } from "vitest";
import { attachedTracks, dir45, dragEnd, dragLastPoint, dragObstacles, followClearance, followGeometry, initialTrace, simplifyChain } from "./drag.ts";
import { LAYOUT_SCHEMA_VERSION, type Layout, type LayoutShape, topCell } from "./model.ts";
import { applyCommands, applyPlaceOps, boxGeom } from "./placement.ts";
import { JLC_2LAYER } from "./tech.ts";

const prov = { by: "Ben", origin: "human" as const, at: "2026-12-13T00:00:00Z" };
const mm = (v: number) => Math.round(v * 1e6);
const P = (x: number, y: number) => ({ x: mm(x), y: mm(y) });
const track = (id: string, net: string, ...pts: [number, number][]): LayoutShape => ({ id, layer: "F.Cu", net, purpose: "track", geom: { type: "path", points: pts.map(([x, y]) => P(x, y)), width: mm(0.25), ends: "round" } });

/** R1 at (10, 10) and R2 at (20, 11), 0603 pads at ±0.825 mm; nets R1: A, B; R2: A, GND. */
function board(tracks: LayoutShape[]): Layout {
  const pad = (n: string, x: number) => ({ number: n, kind: "smd" as const, shape: "roundrect" as const, at: { x: mm(x), y: 0 }, rotation: 0, size: { w: mm(0.8), h: mm(0.95) }, layers: ["F.Cu", "F.Paste", "F.Mask"] });
  return {
    layoutSchemaVersion: LAYOUT_SCHEMA_VERSION,
    technology: JLC_2LAYER,
    top: "board",
    cells: [
      {
        name: "board",
        shapes: [{ id: "edge", layer: "Edge.Cuts", purpose: "outline", geom: { ...boxGeom({ x: 0, y: 0 }, { x: mm(50), y: mm(30) }), filled: false } }, ...tracks],
        instances: ["R1", "R2"].map((name, k) => ({
          name, cell: "R_0603", at: P(10 + 10 * k, 10 + k), rotation: 0, mirror: false, mag: 1,
          pcb: { side: "top" as const, value: "10k", nets: ["A", k === 1 ? "GND" : "B"], labels: [], models: [], dnp: false, testPoint: false },
        })),
      },
      { name: "R_0603", shapes: [], instances: [], pads: [pad("1", -0.825), pad("2", 0.825)] },
    ],
    source: { format: "zhinu", files: [] },
    warnings: [],
  };
}
const pts = (db: Layout, id: string) => {
  const g = topCell(db).shapes.find((s) => s.id === id)!.geom;
  return g.type === "path" ? g.points : [];
};

describe("DIRECTION_45 and the 45° corner (drag.ts)", () => {
  it("rounds a vector to one of eight directions, north up (y down)", () => {
    expect([dir45({ x: 0, y: -1 }), dir45({ x: 1, y: -1 }), dir45({ x: 1, y: 0 }), dir45({ x: 1, y: 1 }), dir45({ x: 0, y: 1 }), dir45({ x: -1, y: 0 }), dir45({ x: 0, y: 0 })]).toEqual([0, 1, 2, 3, 4, 6, -1]);
  });
  it("builds straight-then-diagonal or diagonal-first, one segment when straight or exactly diagonal", () => {
    expect(initialTrace(P(0, 0), P(4, 1), false)).toEqual([P(0, 0), P(3, 0), P(4, 1)]);
    expect(initialTrace(P(0, 0), P(4, 1), true)).toEqual([P(0, 0), P(1, 1), P(4, 1)]);
    expect(initialTrace(P(0, 0), P(2, 2), false)).toEqual([P(0, 0), P(2, 2)]);
    expect(initialTrace(P(0, 0), P(0, 5), true)).toEqual([P(0, 0), P(0, 5)]);
  });
  it("keeps the track up to the last segment and bends its tail to the new end", () => {
    // An L: down from (5, 20) to (5, 10), then east to (9, 10); its end goes to (9, 12).
    expect(dragLastPoint([P(5, 20), P(5, 10), P(9, 10)], P(9, 12))).toEqual([P(5, 20), P(5, 10), P(7, 10), P(9, 12)]);
    // Straight along the track: it just gets longer.
    expect(dragLastPoint([P(5, 20), P(5, 10), P(9, 10)], P(11, 10))).toEqual([P(5, 20), P(5, 10), P(11, 10)]);
  });
});

describe("drag op: tracks follow a dragged part (batch 36 q1, KiCad's Drag)", () => {
  const tracks = () => [
    track("t1", "A", [9.175, 10], [5, 10], [5, 20]), // R1 pad 1 → away
    track("t2", "B", [10.825, 10], [15, 10]), // R1 pad 2 → away, one segment
    track("t3", "A", [9.175, 10], [9.175, 5], [19.175, 5], [19.175, 11]), // R1 pad 1 → R2 pad 1
    track("t4", "GND", [10.825, 10], [10.825, 4]), // another net on R1 pad 2's spot: not attached
    track("t5", "B", [11, 10.2], [11, 15]), // an end alone inside R1 pad 2, off its centre: follows, offset kept
  ];

  it("bends the tracks on the dragged part's pads, leaves the rest, and one inverse undoes it all", () => {
    const db = board(tracks());
    const r = applyPlaceOps(db, [{ op: "drag", names: ["R1"], by: P(0, 2) }], prov);
    expect(topCell(r.db).instances.find((i) => i.name === "R1")!.at).toEqual(P(10, 12));
    // t1: its pad end at the pad's new place; the rest kept, a 45° bend before the pad.
    expect(pts(r.db, "t1")).toEqual([P(9.175, 12), P(7.175, 10), P(5, 10), P(5, 20)]);
    // t2: one segment from (15, 10): straight then diagonal into the pad.
    const t2 = pts(r.db, "t2");
    expect(t2[0]).toEqual(P(10.825, 12));
    expect(t2[t2.length - 1]).toEqual(P(15, 10));
    expect(t2).toHaveLength(3);
    // t3 (to R2, not dragged): its R1 end follows, its R2 end stays.
    expect(pts(r.db, "t3")[0]).toEqual(P(9.175, 12));
    expect(pts(r.db, "t3").at(-1)).toEqual(P(19.175, 11));
    // t4: another net, stays.
    expect(pts(r.db, "t4")).toEqual(pts(db, "t4"));
    // t5: the end off the pad's centre keeps its offset from the pad.
    expect(pts(r.db, "t5")[0]).toEqual(P(11, 12.2));
    expect(r.text.join(" ")).toMatch(/Dragged R1 by \(0, 2\) mm; 4 tracks followed/);
    // Every following end lands on 45° segments.
    for (const id of ["t1", "t2", "t3", "t5"]) {
      const p = pts(r.db, id);
      for (let i = 1; i < p.length; i++) {
        const dx = Math.abs(p[i]!.x - p[i - 1]!.x), dy = Math.abs(p[i]!.y - p[i - 1]!.y);
        expect(dx === 0 || dy === 0 || dx === dy).toBe(true);
      }
    }
    // One undo puts parts and tracks back.
    expect(applyCommands(r.db, r.inverse, prov).db).toEqual(db);
    expect(applyCommands(db, r.commands, prov).db).toEqual(r.db);
  });

  it("moves a track between two dragged parts whole", () => {
    const db = board(tracks());
    const r = applyPlaceOps(db, [{ op: "drag", names: ["R1", "R2"], by: P(1, 1) }], prov);
    expect(pts(r.db, "t3")).toEqual(pts(db, "t3").map((p) => ({ x: p.x + mm(1), y: p.y + mm(1) })));
    expect(r.text.join(" ")).toMatch(/3 tracks followed, 1 moved with them/);
  });

  it("move (Ctrl+drag) moves the part alone: every track stays", () => {
    const db = board(tracks());
    const r = applyPlaceOps(db, [{ op: "move", names: ["R1"], by: P(0, 2) }], prov);
    expect(topCell(r.db).shapes).toEqual(topCell(db).shapes);
  });

  it("refuses a locked part as move does, and does nothing to tracks for a zero drag", () => {
    const db = board(tracks());
    topCell(db).instances[0]!.locked = true;
    expect(() => applyPlaceOps(db, [{ op: "drag", names: ["R1"], by: P(0, 2) }], prov)).toThrow(/locked/);
    const z = applyPlaceOps(board(tracks()), [{ op: "drag", names: ["R1"], by: P(0, 0) }], prov);
    expect(topCell(z.db).shapes).toEqual(topCell(board(tracks())).shapes);
  });

  it("a track selected with its part (drag + move_shape in one edit) moves once, whole, its pad end on the pad (q1 review)", () => {
    const db = board(tracks());
    for (const ops of [
      [{ op: "drag" as const, names: ["R1"], by: P(0, 2) }, { op: "move_shape" as const, ids: ["t2"], by: P(0, 2) }],
      [{ op: "move_shape" as const, ids: ["t2"], by: P(0, 2) }, { op: "drag" as const, names: ["R1"], by: P(0, 2) }],
    ]) {
      const r = applyPlaceOps(db, ops, prov);
      expect(pts(r.db, "t2")).toEqual([P(10.825, 12), P(15, 12)]);
      // The other tracks still follow.
      expect(pts(r.db, "t1")[0]).toEqual(P(9.175, 12));
      expect(applyCommands(r.db, r.inverse, prov).db).toEqual(db);
    }
  });

  it("a part named twice moves once (q1 review)", () => {
    for (const op of ["drag", "move"] as const) {
      const r = applyPlaceOps(board(tracks()), [{ op, names: ["R1", "R1"], by: P(0, 2) }], prov);
      expect(topCell(r.db).instances.find((i) => i.name === "R1")!.at).toEqual(P(10, 12));
      if (op === "drag") expect(pts(r.db, "t2")[0]).toEqual(P(10.825, 12));
    }
  });

  it("removes a track the pad lands on the far end of, and one undo brings it back (q1 review)", () => {
    const db = board([track("t2", "B", [10.825, 10], [15, 10])]);
    const r = applyPlaceOps(db, [{ op: "drag", names: ["R1"], by: P(4.175, 0) }], prov);
    expect(topCell(r.db).shapes.some((s) => s.id === "t2")).toBe(false);
    expect(r.text.join(" ")).toMatch(/1 removed/);
    expect(applyCommands(r.db, r.inverse, prov).db).toEqual(db);
    expect(applyCommands(db, r.commands, prov).db).toEqual(r.db);
  });
});

describe("drag op: whole lines follow, no kink at the pad (batch 37 s5, NODE::AssembleLine)", () => {
  /** A line as KiCad stores it: two-point pieces end to end. */
  const pieces = (id: string, net: string, ...pts: [number, number][]) => pts.slice(1).map((p, k) => track(`${id}${k + 1}`, net, pts[k]!, p));
  /** The pieces joined into one chain from `from`, walking end to end (what a person sees as one track). */
  const joined = (db: Layout, ids: string[], from: { x: number; y: number }) => {
    const left = ids.filter((id) => topCell(db).shapes.some((s) => s.id === id)).map((id) => pts(db, id));
    const out = [from];
    for (;;) {
      const at = out[out.length - 1]!;
      const k = left.findIndex((p) => (p[0]!.x === at.x && p[0]!.y === at.y) || (p.at(-1)!.x === at.x && p.at(-1)!.y === at.y));
      if (k < 0) break;
      const p = left.splice(k, 1)[0]!;
      out.push(...(p[0]!.x === at.x && p[0]!.y === at.y ? p : [...p].reverse()).slice(1));
    }
    expect(left).toEqual([]); // every piece is on the one chain: nothing broke off
    return simplifyChain(out);
  };
  const corners45 = (p: { x: number; y: number }[]) => p.slice(1).every((q, i) => {
    const dx = Math.abs(q.x - p[i]!.x), dy = Math.abs(q.y - p[i]!.y);
    return dx === 0 || dy === 0 || dx === dy;
  });

  it("a straight line of pieces bends once, at 45° into the pad: no dogleg", () => {
    // R1 pad 2 (10.825, 10) east to (16, 10) in three pieces; R1 dragged down 2 mm.
    const line = pieces("s", "B", [10.825, 10], [12, 10], [14, 10], [16, 10]);
    const db = board(line);
    const r = applyPlaceOps(db, [{ op: "drag", names: ["R1"], by: P(0, 2) }], prov);
    const ids = line.map((s) => s.id!);
    // As KiCad: the line from (16, 10) runs west then one 45° run straight into the pad's new place.
    expect(joined(r.db, ids, P(16, 10))).toEqual([P(16, 10), P(12.825, 10), P(10.825, 12)]);
    // The far piece is untouched (same id, same points); a piece the line no longer needs is removed.
    expect(pts(r.db, "s3")).toEqual(pts(db, "s3"));
    expect(topCell(r.db).shapes.filter((s) => ids.includes(s.id!)).length).toBeLessThan(3);
    expect(r.text.join(" ")).toMatch(/1 track followed/);
    // q1's piece-only drag would have left a vertical stub at the pad (the kink): the last run here is diagonal.
    const j = joined(r.db, ids, P(16, 10));
    expect(Math.abs(j.at(-1)!.x - j.at(-2)!.x)).toBe(Math.abs(j.at(-1)!.y - j.at(-2)!.y));
    expect(applyCommands(r.db, r.inverse, prov).db).toEqual(db);
    expect(applyCommands(db, r.commands, prov).db).toEqual(r.db);
  });

  it("a line with 45° corners keeps them as drawn and gives what LINE::DragCorner gives on the whole line", () => {
    const route: [number, number][] = [[10.825, 10], [12, 10], [14, 12], [14, 16], [18, 20]];
    const line = pieces("c", "B", ...route);
    const db = board(line);
    for (const by of [P(0, 2), P(0, -1.5), P(1, 1), P(-0.5, 3)]) {
      const r = applyPlaceOps(db, [{ op: "drag", names: ["R1"], by }], prov);
      const j = joined(r.db, line.map((s) => s.id!), P(18, 20));
      const pad = { x: P(10.825, 10).x + by.x, y: P(10.825, 10).y + by.y };
      expect(j).toEqual(simplifyChain(dragEnd(route.map(([x, y]) => P(x, y)), 0, pad).reverse()));
      expect(corners45(j)).toBe(true);
      expect(applyCommands(r.db, r.inverse, prov).db).toEqual(db);
    }
  });

  it("stops at a via: the pieces past it stay", () => {
    const line = pieces("v", "B", [10.825, 10], [12, 10], [14, 10], [16, 10]);
    const db = board(line);
    topCell(db).vias = [{ id: "via1", at: P(12, 10), net: "B", diameter: mm(0.6), drill: mm(0.3), from: "F.Cu", to: "B.Cu", tented: [] }];
    const r = applyPlaceOps(db, [{ op: "drag", names: ["R1"], by: P(0, 2) }], prov);
    expect(pts(r.db, "v2")).toEqual(pts(db, "v2"));
    expect(pts(r.db, "v3")).toEqual(pts(db, "v3"));
    // The piece at the pad keeps its stored order (pad end first) and ends at the via.
    expect(pts(r.db, "v1")[0]).toEqual(P(10.825, 12));
    expect(pts(r.db, "v1").at(-1)).toEqual(P(12, 10));
  });

  it("stops at a T (three pieces at one point) and at a change of width", () => {
    const line = pieces("t", "B", [10.825, 10], [12, 10], [14, 10], [16, 10]);
    const branch = track("b", "B", [12, 10], [12, 15]);
    const db = board([...line, branch]);
    const r = applyPlaceOps(db, [{ op: "drag", names: ["R1"], by: P(0, 2) }], prov);
    for (const id of ["t2", "t3", "b"]) expect(pts(r.db, id)).toEqual(pts(db, id));
    expect(pts(r.db, "t1").at(-1)).toEqual(P(12, 10));

    const wide = pieces("w", "B", [10.825, 10], [12, 10], [14, 10]);
    (wide[1]!.geom as { width: number }).width = mm(0.5);
    const db2 = board(wide);
    const r2 = applyPlaceOps(db2, [{ op: "drag", names: ["R1"], by: P(0, 2) }], prov);
    expect(pts(r2.db, "w2")).toEqual(pts(db2, "w2"));
  });

  it("a line of pieces between two dragged parts moves whole", () => {
    const line = pieces("f", "A", [9.175, 10], [9.175, 5], [19.175, 5], [19.175, 11]);
    const db = board(line);
    const r = applyPlaceOps(db, [{ op: "drag", names: ["R1", "R2"], by: P(1, 1) }], prov);
    for (const s of line) expect(pts(r.db, s.id!)).toEqual(pts(db, s.id!).map((p) => ({ x: p.x + mm(1), y: p.y + mm(1) })));
    expect(r.text.join(" ")).toMatch(/1 moved with them/);
  });

  it("checks clearance on the reshaped pieces: the preview marks them, the history line says why, the drop goes through", () => {
    // A GND track crossing where the 45° run into the pad will go.
    const line = pieces("s", "B", [10.825, 10], [12, 10], [14, 10], [16, 10]);
    const gnd = track("g", "GND", [11.8, 9], [11.8, 14]);
    const db = board([...line, gnd]);
    const attached = attachedTracks(db, ["R1"], []);
    const follow = followClearance(dragObstacles(db, ["R1"], attached), followGeometry(attached, P(0, 2)), P(0, 2));
    const clash = follow.filter((f) => f.clash);
    expect(clash.length).toBeGreaterThan(0);
    expect(clash[0]!.clash).toMatch(/from track on F\.Cu \(GND\) \(clearance 0\.2 mm\)/);
    const r = applyPlaceOps(db, [{ op: "drag", names: ["R1"], by: P(0, 2) }], prov);
    expect(r.text.join(" ")).toMatch(/Too close: .*GND/);
    expect(topCell(r.db).instances.find((i) => i.name === "R1")!.at).toEqual(P(10, 12));
    // Nothing near: no clash.
    const quiet = board(line);
    const a2 = attachedTracks(quiet, ["R1"], []);
    expect(followClearance(dragObstacles(quiet, ["R1"], a2), followGeometry(a2, P(0, 2)), P(0, 2)).some((f) => f.clash)).toBe(false);
  });
});
