import { autoroute, boardFromLayout, JLC_2LAYER, LAYOUT_SCHEMA_VERSION, type Layout, resolveRules, topCell, unrouteOps } from "@zhinu/board";
import type { LayoutProposal } from "@zhinu/core";
import { describe, expect, it } from "vitest";
import { afterLayout, bigList, changeCounts, changeGroupsOf, layoutChanges } from "./proposal-board.ts";

const mm = (v: number) => Math.round(v * 1e6);
const P = (x: number, y: number) => ({ x: mm(x), y: mm(y) });
const agent = { kind: "agent" as const, id: "chat-1234abcd", model: "claude-opus-5-5", provider: "Zhinü chat" };

/** Two 0603s with crossing nets (as route.test.ts). */
function board(): Layout {
  const pad = (n: string, x: number) => ({ number: n, kind: "smd" as const, shape: "rect" as const, at: P(x, 0), rotation: 0, size: { w: mm(0.8), h: mm(0.9) }, layers: ["F.Cu"], otherLayers: ["F.Mask"] });
  const inst = (name: string, x: number, nets: string[]) => ({ name, cell: "R0603", at: P(x, 12), rotation: 0, mirror: false, mag: 1, pcb: { side: "top" as const, value: "", nets, labels: [], models: [], dnp: false, testPoint: false } });
  return {
    layoutSchemaVersion: LAYOUT_SCHEMA_VERSION,
    technology: { ...JLC_2LAYER, rules: [] },
    top: "board",
    cells: [
      { name: "R0603", shapes: [], instances: [], pads: [pad("1", -0.8), pad("2", 0.8)] },
      { name: "board", shapes: [{ id: "edge", layer: "Edge.Cuts", purpose: "outline", geom: { type: "polygon", points: [P(0, 0), P(40, 0), P(40, 24), P(0, 24)], width: mm(0.1), filled: false } }], instances: [inst("R1", 6, ["A", "B"]), inst("R2", 34, ["B", "A"])], vias: [] },
    ],
    source: { format: "zhinu", files: [] },
    warnings: [],
  } as Layout;
}

const proposal = (p: Partial<LayoutProposal>): LayoutProposal => ({ id: "p1", by: agent, at: "2026-11-27T00:00:00Z", why: "test", parts: [], ...p });

describe("layout proposals drawn as they will be (D0309, D0310)", () => {
  it("an autoroute proposal: the after board has its tracks on their own layers at their width; the before is untouched", async () => {
    const db = board();
    const r = await autoroute(db, resolveRules(db));
    const p = proposal({ ops: r.ops, opsStatus: "pending" });
    const { db: after, applied, failed } = afterLayout(db, [p]);
    expect(applied).toEqual(["p1"]);
    expect(failed).toEqual([]);
    expect(topCell(db).shapes.filter((s) => s.purpose === "track")).toHaveLength(0);
    const tracks = topCell(after).shapes.filter((s) => s.purpose === "track");
    expect(tracks.length).toBe(r.ops.filter((o) => o.op === "add_shape").length);
    // The board view draws them as copper: board tracks on F.Cu / B.Cu, not a ghost colour.
    const b = boardFromLayout(after);
    expect(b.tracks.length).toBeGreaterThan(0);
    expect(new Set(b.tracks.map((t) => t.layer)).size).toBeGreaterThan(0);
    for (const t of b.tracks) expect(["F.Cu", "B.Cu"]).toContain(t.layer);

    const ch = layoutChanges(db, [p]);
    expect(ch.filter((c) => c.kind === "track")).toHaveLength(tracks.length);
    expect(ch.every((c) => c.points.length > 0)).toBe(true);
    expect(changeCounts(ch)).toMatch(/\d+ tracks?/);
  });

  it("a drawn text an agent changes is listed by what it will say, framed where it will be (D0597)", () => {
    const db = board();
    const text = (t: string, x: number) => ({ type: "text" as const, at: P(x, 5), text: t, size: mm(1), rotation: 0, mirrored: false });
    topCell(db).shapes.push({ id: "t1", layer: "F.SilkS", purpose: "drawing", geom: text("TP62", 10) });
    const ch = layoutChanges(db, [proposal({ ops: [{ op: "command", command: { op: "set_shape", cell: "board", id: "t1", geom: text("TP26", 12) } }], opsStatus: "pending" })]);
    expect(ch).toMatchObject([{ kind: "other", mark: "~", text: 'text "TP62" → text "TP26" on F.SilkS changed', points: [P(12, 5)] }]);
  });

  it("vias an agent would cover are one line, framed where they are (D0597)", () => {
    const db = board(), via = { at: P(20, 12), net: "A", diameter: mm(0.6), drill: mm(0.3), from: "F.Cu", to: "B.Cu", tented: [] };
    topCell(db).vias = [via, { ...via, at: P(25, 12), net: "B" }];
    const ch = layoutChanges(db, [proposal({ ops: [{ op: "cover_vias", tented: ["top", "bottom"], nets: ["A"] }], opsStatus: "pending" })]);
    expect(ch).toMatchObject([{ kind: "via", mark: "~", text: "1 via of A covered with solder mask on both sides", points: [P(20, 12)] }]);
  });

  it("teardrops and stitching vias are listed and framed as what they are (D0551)", () => {
    const db = board(), at = P(20, 12);
    const via = { at, net: "A", diameter: mm(0.6), drill: mm(0.3), from: "F.Cu", to: "B.Cu", tented: [], stitch: "A stitching 1" };
    const zone = { net: "A", layers: ["F.Cu"], fills: [], outline: [P(1, 1), P(2, 1), P(2, 2)], teardrop: "padvia" as const };
    const ch = layoutChanges(db, [proposal({ ops: [{ op: "command", command: { op: "add_vias", cell: "board", vias: [via, { ...via, at: P(25, 12) }], set: { set: "A stitching 1", kind: "grid", pitch: mm(5) } } }, { op: "command", command: { op: "add_zone", cell: "board", zone } }], opsStatus: "pending" })]);
    expect(ch.map((c) => [c.kind, c.text])).toEqual([["via", "via A at (20, 12), 0.6/0.3 mm"], ["via", "via A at (25, 12), 0.6/0.3 mm"], ["teardrop", "teardrop A on F.Cu"]]);
    expect(ch.every((c) => c.points.length > 0)).toBe(true);
    expect(changeCounts(ch)).toBe("2 vias, 1 teardrop");
  });

  it("a placement proposal moves the part (and flips it) in the after board only", () => {
    const db = board();
    const p = proposal({ parts: [{ name: "R2", at: P(20, 6), rotation: 90, side: "bottom", why: "near R1", status: "pending" }] });
    const { db: after } = afterLayout(db, [p]);
    const r2 = topCell(after).instances.find((i) => i.name === "R2")!;
    expect(r2.at).toEqual(P(20, 6));
    expect(r2.rotation).toBe(90);
    expect(r2.pcb?.side).toBe("bottom");
    expect(topCell(db).instances.find((i) => i.name === "R2")!.at).toEqual(P(34, 12));
    const ch = layoutChanges(db, [p]);
    expect(ch).toHaveLength(1);
    expect(ch[0]).toMatchObject({ kind: "part", part: "R2", mark: "~" });
    expect(ch[0]!.text).toContain("to the bottom");
    expect(ch[0]!.title).toBe("near R1");
  });

  it("decided parts and kept ops aren't drawn; an unroute lists what goes away", async () => {
    const db0 = board();
    const routed = afterLayout(db0, [proposal({ ops: (await autoroute(db0, resolveRules(db0))).ops, opsStatus: "pending" })]).db;
    const un = proposal({ id: "p2", ops: unrouteOps(routed), opsStatus: "pending", parts: [{ name: "R1", at: P(1, 1), rotation: 0, why: "", status: "rejected" }] });
    const ch = layoutChanges(routed, [un]);
    expect(ch.every((c) => c.kind === "removed" && c.mark === "−")).toBe(true);
    expect(ch.some((c) => c.shape?.purpose === "track")).toBe(true);
    const { db: after } = afterLayout(routed, [un]);
    expect(topCell(after).shapes.filter((s) => s.purpose === "track")).toHaveLength(0);
    expect(topCell(after).instances.find((i) => i.name === "R1")!.at).toEqual(P(6, 12));
    expect(layoutChanges(routed, [{ ...un, opsStatus: "accepted" }])).toEqual([]);
  });

  it("a proposal that no longer applies is left out, not thrown", () => {
    const db = board();
    const { db: after, failed } = afterLayout(db, [proposal({ ops: [{ op: "remove_via", index: 7 }], opsStatus: "pending" })]);
    expect(failed).toEqual(["p1"]);
    expect(after).toBe(db);
  });

  it("a big proposal is grouped by kind (D0191)", () => {
    const db = board();
    const ops = Array.from({ length: 10 }, (_, i) => ({ op: "add_via" as const, via: { at: P(10 + i, 3), net: "A", diameter: mm(0.6), drill: mm(0.3), from: "F.Cu", to: "B.Cu", tented: [] } }));
    const ch = layoutChanges(db, [proposal({ ops, opsStatus: "pending", parts: [{ name: "R1", at: P(8, 8), rotation: 0, why: "", status: "pending" }] })]);
    expect(bigList(ch)).toBe(true);
    expect(changeGroupsOf(ch).map((g) => [g.name, g.lines.length])).toEqual([["Parts", 1], ["Vias", 10]]);
    expect(changeCounts(ch)).toBe("1 part, 10 vias");
  });
});
