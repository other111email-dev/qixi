/**
 * The ink layer over a store that isn't a design (batch 9, D0227): ink on a 3D view (`view` space) and a
 * whiteboard kept in memory, as Niulang keeps it in a knowledge base. One mark per stroke, a stroke taken
 * out of a mark shared with others, one change, and the words for the ink with no design to read.
 */
import { type InkSpace, inkSpaceKey, type Stroke } from "@zhinu/core";
import { describe, expect, it } from "vitest";
import { applyInkChange, describeMarks, inkRemoval, memoryInk, newInk, putBack, sameFlat, sameKept, strokeKey } from "./ink-ops.ts";

const view: InkSpace = { type: "view", item: "ecc83-enclosure", title: "ECC83 enclosure", camera: { position: [100, 80, 120], target: [0, 0, 0], up: [0, 1, 0], fov: 45 }, size: [800, 600] };
const turned: InkSpace = { ...view, camera: { ...view.camera, position: [-100, 80, 120] } } as InkSpace;
const stroke = (id: string, x: number): Stroke => ({ id, points: [{ x, y: 100 }, { x: x + 50, y: 100 }, { x: x + 50, y: 150 }], width: 3, color: "red", tool: "pen" });

describe("ink layer with a non-design InkStore", () => {
  it("keeps a 3D view's ink with its camera: another camera is another place", () => {
    expect(inkSpaceKey(view)).toBe("view:ecc83-enclosure@100,80,120,0,0,0");
    expect(inkSpaceKey(turned)).not.toBe(inkSpaceKey(view));
  });

  it("adds one mark per stroke, erases a stroke from a shared mark and keeps the rest, in one change each", async () => {
    const store = memoryInk("Ben");
    const ids = await applyInkChange(store, { erase: [], add: newInk([{ space: view, stroke: stroke("a", 10) }, { space: turned, stroke: stroke("b", 300) }]) });
    expect(ids).toEqual(["ink-1", "ink-2"]);
    expect(store.marks().map((m) => [m.space.type, m.strokes.map((s) => s.id), m.kept, m.by])).toEqual([["view", ["a"], true, "Ben"], ["view", ["b"], true, "Ben"]]);

    // A mark with two strokes (an agent's, or one drawn before): erase one, the other comes back on its own.
    await applyInkChange(store, { erase: [], add: [{ space: view, strokes: [stroke("c", 20), stroke("d", 40)] }] });
    const r = inkRemoval(store.marks(), new Set([strokeKey(view, "c")]));
    expect(r.erase).toEqual(["ink-3"]);
    expect(r.add.map((x) => x.strokes.map((s) => s.id))).toEqual([["d"]]);
    // One that was flat on the 3D view goes back flat, not read into the model (Qixi Q0088).
    expect(r.add[0]!.flat).toBeUndefined();
    expect(inkRemoval(store.marks(), new Set([strokeKey(view, "c")]), (_m, id) => id === "d").add).toEqual([{ space: view, strokes: [stroke("d", 40)], flat: true }]);
    await applyInkChange(store, r);
    expect(store.marks().flatMap((m) => m.strokes.map((s) => s.id))).toEqual(["a", "b", "d"]);
  });

  it("a stroke put back by an undo gets a new id, and the steps that name it follow; what is on its way stays as sent", () => {
    const a = { space: view, stroke: stroke("a", 10) }, before = { space: view, stroke: stroke("a", 10) }, after = { space: view, stroke: stroke("b", 10) };
    const steps = [{ kind: "multi", steps: [{ kind: "add", items: [a] }] }, { kind: "design" }, { kind: "replace", before: [before], after: [after] }];
    const sent = putBack([before], steps, () => "a2");
    expect([sent[0]!.stroke.id, a.stroke.id, before.stroke.id, after.stroke.id]).toEqual(["a2", "a2", "a2", "b"]);
    expect(sent[0]!.stroke.points).toEqual(stroke("a", 10).points);
    putBack([before], steps, () => "a3");
    expect([sent[0]!.stroke.id, a.stroke.id, before.stroke.id]).toEqual(["a2", "a3", "a3"]);
  });

  it("undoing a colour or a move leaves a stroke flat, or in 3D, as it is now (Qixi Q0088)", () => {
    const item = (id: string, flat?: boolean) => ({ space: view, stroke: stroke(id, 10), ...(flat ? { flat } : {}) });
    // Flat, recoloured, then Put it in 3D: the old colour comes back in 3D. The other way round it comes back flat.
    const wasFlat = item("a", true), wasIn3d = item("a"), notHere = item("a", true);
    sameFlat([item("b", true)], [wasFlat], () => false);
    sameFlat([item("b")], [wasIn3d], () => true);
    sameFlat([item("b")], [notHere], () => undefined);
    expect(newInk([wasFlat, wasIn3d, notHere]).map((x) => x.flat)).toEqual([undefined, true, true]);
  });

  it("undone while Put it in 3D or Keep it flat is still on its way: what was remembered of the other kind isn't put back", () => {
    const kept = (flat: boolean) => ({ space: view, stroke: stroke("a", 10), ...(flat ? { flat } : { reading: { kind: "ring" } }) });
    const step = (flat: boolean) => ({ kept: kept(flat) as ReturnType<typeof kept> | undefined }) as { kept?: ReturnType<typeof kept> };
    const wasFlat = step(true), wasIn3d = step(false), same = step(true), unknown = step(true), look = step(true);
    sameKept(wasFlat, false, undefined);
    sameKept(wasIn3d, true, undefined, stroke("a", 10));
    sameKept(same, true, undefined);
    sameKept(unknown, undefined, undefined);
    sameKept(look, false, kept(false), { ...stroke("b", 99), color: "blue" });
    expect([wasFlat.kept, wasIn3d.kept, same.kept, unknown.kept]).toEqual([undefined, undefined, kept(true), kept(true)]);
    expect(look.kept).toEqual({ ...kept(false), stroke: { ...stroke("a", 10), color: "blue" } });
  });

  it("says what the ink is on with no design to read: the 3D view of the item, where on it", () => {
    const store = memoryInk("Ben");
    void store.add({ space: view, strokes: [stroke("a", 10)] }, { keep: true });
    const d = describeMarks(view, store.marks(), (m) => m.strokes, { name: "the 3D view of ECC83 enclosure", size: { w: 800, h: 600 } });
    expect(d.where).toContain("the 3D view of ECC83 enclosure");
    expect(d.text).toMatch(/3D view of ECC83 enclosure/);
    // Without the view's own info, the place's name.
    expect(describeMarks(view, store.marks(), (m) => m.strokes, undefined).text).toMatch(/the 3D view of ECC83 enclosure/);
  });

  it("whiteboard ink in memory: session-only places aren't kept", async () => {
    const store = memoryInk();
    await applyInkChange(store, { erase: [], add: newInk([{ space: { type: "scratch", page: "wb1", name: "Lid" }, stroke: stroke("w", 0) }, { space: { type: "panel", panel: "fit", view: "fit" }, stroke: stroke("p", 0) }]) });
    expect(store.marks().map((m) => [m.space.type, m.kept])).toEqual([["scratch", true], ["panel", false]]);
  });
});
