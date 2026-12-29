/**
 * Ink embedded in 3D on the view (Niulang D0220, batch 25 L4): which strokes the 3D view draws in the model, which
 * stay 2D ghosts with "Back to view", what "In 3D:" says after a drawing, and the words the chat gets.
 */
import { describe, expect, it } from "vitest";
import { fitStrokes, inkSpaceKey, type InkWorld, type ViewInkSpace } from "@zhinu/core";
import { type InkMark, inkRemoval, newInk, strokeKey as strokeKeyOf, withLook } from "@qixi/workbench";
import { flatHere, type FollowedMarks, followMarks, HUNG_ALPHA, lastReading, LOST_ALPHA, markMoved, otherViews, strokeKey, strokeMoved, strokesForReading, type ViewInkMark, worldLines } from "./view-ink.ts";
import { projectPoint } from "@niulang/core";
import { kbInkStore, targetOf } from "./stores.ts";

const view = (x: number): ViewInkSpace => ({ type: "view", item: "box", camera: { position: [x, 0, 100], target: [0, 0, 0], up: [0, 0, 1], fov: 40 }, size: [800, 600] });
const stroke = (id: string, shape?: "text") => ({ id, points: [{ x: 1, y: 2 }, { x: 30, y: 40 }], width: 3, color: "red", tool: "pen" as const, ...(shape ? { shape, text: "hi" } : {}) });
const w = (stroke: string, kind: InkWorld["kind"], words = `${kind} ${stroke}`): InkWorld => ({ stroke, kind, points: kind === "flat" ? [] : [[0, 0, 10], [1, 0, 10]], words });
const mark = (id: string, space: ViewInkSpace, strokes: string[], world?: InkWorld[], at = "2026-12-04T00:00:00Z"): ViewInkMark => ({ id, space, strokes: strokes.map((s) => stroke(s)), by: "Ben", origin: "human", kept: true, at, ...(world ? { world } : {}) });

describe("3D view ink in the model (Niulang D0220)", () => {
  const now = view(0), other = view(50);
  const marks: InkMark[] = [
    mark("old", other, ["o1"]), // before L4: no reading, a 2D ghost
    mark("on", other, ["s1", "s2"], [w("s1", "surface"), w("s2", "ring")]),
    mark("mixed", other, ["h1", "f1"], [w("h1", "hung"), w("f1", "flat")]),
    mark("here", now, ["n1"], [w("n1", "segment")]),
  ];

  it("draws other cameras' readings in the model, hung notes as ghosts; this camera's ink stays the ink layer's", () => {
    const lines = worldLines(marks, now);
    expect(lines.map((l) => [l.stroke, l.kind, l.alpha])).toEqual([["s1", "surface", 1], ["s2", "ring", 1], ["h1", "hung", HUNG_ALPHA]]);
    expect(lines[0]).toMatchObject({ color: "red", width: 3, points: [[0, 0, 10], [1, 0, 10]] });
    expect(worldLines(marks, other).map((l) => l.stroke)).toEqual(["n1"]);
  });

  it("keeps Back for every other camera, 2D ghosts only for ink with no place in the model", () => {
    const o = otherViews(marks, now);
    expect(o).toHaveLength(1);
    expect(o[0]!.marks.map((m) => [m.id, m.strokes.map((s) => s.id)])).toEqual([["old", ["o1"]], ["mixed", ["f1"]]]);
    expect(o[0]!.strokes).toBe(5);
    // A view whose ink all lies on the part is still offered Back, with nothing to fade.
    expect(otherViews([marks[1]!], now)).toMatchObject([{ marks: [], strokes: 2 }]);
  });

  it("says what the newest drawing at this camera was read as", () => {
    expect(lastReading(marks, now)).toEqual({ mark: "here", words: ["segment n1"] });
    expect(lastReading([...marks, mark("later", now, ["k"], [w("k", "flat")], "2026-12-05T00:00:00Z")], now)).toBeUndefined();
    expect(lastReading([], now)).toBeUndefined();
  });

  it("reads strokes, and text and step numbers by their anchor point and box (Niulang 0222)", () => {
    const out = strokesForReading([stroke("a"), { ...stroke("t", "text"), size: 10 }, { ...stroke("n"), shape: "step" as const, text: "2", size: 20 }], (st) => st.points, (t, px) => t.length * px);
    expect(out).toEqual([
      { id: "a", points: [{ x: 1, y: 2 }, { x: 30, y: 40 }] },
      { id: "t", points: [{ x: 1, y: 2 }], text: { w: 20, h: 10, centre: false, label: 'text "hi"' } },
      { id: "n", points: [{ x: 1, y: 2 }], text: { w: 20, h: 20, centre: true, label: "step 2" } },
    ]);
  });
});

describe("Niulang 0222: Show through, lost faces, hole marks, text, the pills", () => {
  const now = view(50);
  const top: ViewInkSpace = { type: "view", item: "box", camera: { position: [0, 0, 100], target: [0, 0, 0], up: [0, 0, 1], fov: 40 }, size: [800, 600] };
  const top2: ViewInkSpace = { ...top, camera: { ...top.camera, position: [1, 0, 100] } };
  const front: ViewInkSpace = { ...top, camera: { ...top.camera, position: [-60, -60, 50] } };
  it("passes Show through and lost on, dims lost ink, draws a hole mark at each end, and text with its stroke", () => {
    const hole: InkWorld = { ...w("h", "hole"), hole: { center: [0, 0, 10], axis: [0, 0, 1], diameter: 6, depth: 10, through: true, ends: [[0, 0, 10], [0, 0, 0]] } };
    const text: InkWorld = { stroke: "t", kind: "text", points: [[1, 2, 10]], words: "", text: { at: [1, 2, 10], normal: [0, 0, 1], right: [1, 0, 0], mmPerPx: 0.1, on: "face" } };
    const m = mark("m", top, ["s", "h", "t"], [{ ...w("s", "surface"), through: { by: "Ben", at: "x", origin: "human" }, lost: true }, hole, text]);
    const lines = worldLines([m], now, { selected: new Set([strokeKey("m", "h")]) });
    expect(lines.map((l) => [l.stroke, l.through, l.lost, l.alpha, !!l.selected])).toEqual([["s", true, true, LOST_ALPHA, false], ["h", false, false, 1, true], ["t", false, false, 1, false]]);
    expect(lines[1]!.copies).toEqual([[[0, 0, 0], [1, 0, 0]]]);
    expect(lines[2]!.text).toMatchObject({ at: [1, 2, 10], stroke: { id: "t" } });
    // The hovered pill's view lit: full strength even when lost.
    expect(worldLines([m], now, { hot: inkSpaceKey(top) })[0]).toMatchObject({ hot: true, alpha: 1 });
  });
  it("names the views by direction, the same whichever is current, with what's in them when two share one; dots and a description", () => {
    const ring: InkWorld = { ...w("r", "ring"), ring: { center: [0, 0, 10], axis: [0, 0, 1], radius: 5, hole: 3 } };
    const a = mark("a", top, ["r"], [ring], "2026-12-04T01:00:00Z");
    const b = { ...mark("b", top2, ["x"], [w("x", "surface", "drawn on the part")], "2026-12-04T02:00:00Z"), strokes: [{ ...stroke("x"), color: "blue" }] };
    const c = mark("c", front, ["y"], undefined, "2026-12-04T03:00:00Z");
    const o = otherViews([a, b, c], now);
    expect(o.map((v) => v.name)).toEqual(["From top · ring Ø6", "From top · on the part", "From front-left, above"]);
    expect(otherViews([a, b, c], front).map((v) => v.name)).toEqual(["From top · ring Ø6", "From top · on the part"]);
    expect(o[1]!.colors).toEqual(["blue"]);
    expect(o[0]!.description).toMatch(/^From top: 1 stroke by Ben/);
    expect(o[0]!.description).toContain("- ring r");
  });
});

describe("the ink store with a 3D reader (Niulang D0220)", () => {
  type Put = { space: string; ink: { strokes: unknown[]; world?: InkWorld[] }; replaces?: string };
  const fake = () => {
    const files = new Map<string, { id: string; space: unknown; strokes: ReturnType<typeof stroke>[]; by: string; at: string; origin: "human"; world?: InkWorld[] }[]>();
    const puts: Put[] = [];
    const throughs: Record<string, unknown>[] = [];
    let n = 0;
    const call = (async (method: string, p: Record<string, unknown>) => {
      if (method === "kb.ink.put") {
        const q = p as unknown as Put;
        puts.push(q);
        if (q.replaces) {
          // Rewritten in place, as the server does: same id, author and time.
          files.set(q.space, (files.get(q.space) ?? []).map((m) => (m.id === q.replaces ? { ...m, strokes: q.ink.strokes as never, ...(q.ink.world ? { world: q.ink.world } : {}) } : m)));
          return { id: q.replaces };
        }
        const id = `m${++n}`;
        files.set(q.space, [...(files.get(q.space) ?? []), { id, space: (p.ink as { space: unknown }).space, strokes: q.ink.strokes as never, by: "Ben", at: `2026-12-04T00:00:0${n}Z`, origin: "human", ...(q.ink.world ? { world: q.ink.world } : {}) }]);
        return { id };
      }
      if (method === "kb.ink.get") return { ink: files.get(p.space as string) ?? [] };
      if (method === "kb.ink.remove") {
        files.set(p.space as string, (files.get(p.space as string) ?? []).filter((m) => !(p.ids as string[]).includes(m.id)));
        return { removed: 1 };
      }
      if (method === "kb.ink.list") return { spaces: [...files.keys()].map((space) => ({ space, count: 1 })) };
      if (method === "kb.ink.through") {
        throughs.push(p);
        return { changed: 1 };
      }
      throw new Error(method);
    }) as Parameters<typeof kbInkStore>[0];
    return { call, puts, throughs };
  };

  it("Show through goes to the session by place; ink that followed its face is rewritten in place (Niulang 0222)", async () => {
    const { call, puts, throughs } = fake();
    const store = kbInkStore(call);
    const id = await store.add({ space: view(0), strokes: [stroke("a"), stroke("b")] }, { keep: true });
    await store.through([{ mark: id, stroke: "b" }], true);
    expect(throughs).toEqual([{ space: puts[0]!.space, marks: [id], strokes: ["b"], on: true }]);
    const moved = [{ ...stroke("a"), points: [{ x: 5, y: 5 }] }, stroke("b")];
    await store.rewrite([{ id, world: [w("a", "surface")], strokes: moved }]);
    expect(puts.at(-1)).toMatchObject({ replaces: id, ink: { strokes: moved, world: [w("a", "surface")] } });
    expect(store.marks()[0]!.strokes[0]!.points).toEqual([{ x: 5, y: 5 }]);
    // A mark that's gone is skipped quietly.
    await store.rewrite([{ id: "nope", world: [], strokes: [] }]);
  });

  it("reads new view ink into the model as it is kept; a failing reader keeps it flat; Keep it flat drops the reading", async () => {
    const { call, puts } = fake();
    const store = kbInkStore(call);
    const space = view(0);
    store.addEmbed("0", "box", (ink) => ink.strokes.map((s) => w(s.id, "ring", "a ring round the Ø8 hole at (0, 0, 10), about its axis (Z)")));
    const id = await store.add({ space, strokes: [stroke("c1")] }, { keep: true });
    expect(puts[0]!.ink.world).toEqual([w("c1", "ring", "a ring round the Ø8 hole at (0, 0, 10), about its axis (Z)")]);
    expect((store.marks()[0] as ViewInkMark).world?.[0]?.kind).toBe("ring");
    // The chat's words carry the reading, exact.
    const d = store.describe!(space, store.marks(), undefined);
    expect(d.text).toContain("In the model (read by code from the drawing camera, mm):\n- a ring round the Ø8 hole at (0, 0, 10), about its axis (Z)");
    // Keep it flat: kept again with no place in the model.
    await store.flatten(id);
    expect(puts.at(-1)!.replaces).toBe(id);
    expect(store.marks()).toHaveLength(1);
    expect(store.marks()[0]).toMatchObject({ id, by: "Ben", at: "2026-12-04T00:00:01Z" });
    expect((store.marks()[0] as ViewInkMark).world?.map((x) => x.kind)).toEqual(["flat"]);
    expect(lastReading(store.marks(), space)).toBeUndefined();
    // A reader that throws never stops the ink being kept.
    store.addEmbed("0", "box", () => { throw new Error("boom"); });
    await store.add({ space, strokes: [stroke("c2")] }, { keep: true });
    expect(puts.at(-1)!.ink.world).toBeUndefined();
  });

  it("flat ink: asked flat it isn't read; Put it in 3D reads it in place, from its own camera; flat stays flat until then (Qixi Q0088)", async () => {
    const { call, puts } = fake();
    const store = kbInkStore(call);
    const space = view(0);
    const off = store.addEmbed("0", "box", (ink) => ink.strokes.map((s) => w(s.id, "ring")));
    const a = await store.add({ space, strokes: [stroke("a")], flat: true }, { keep: true });
    await store.add({ space, strokes: [stroke("b")] }, { keep: true });
    const kinds = () => store.marks().map((m) => (m as ViewInkMark).world?.map((x) => x.kind));
    expect(kinds()).toEqual([["flat"], ["ring"]]);
    expect(store.marks().map((m) => store.flat!(m, m.strokes[0]!.id))).toEqual([true, false]);
    expect(flatHere(store.marks(), space)).toEqual({ marks: [a], strokes: 1 });
    expect(flatHere(store.marks(), view(50))).toEqual({ marks: [], strokes: 0 });
    await store.putIn3d([a]);
    expect(puts.at(-1)).toMatchObject({ replaces: a, ink: { space, strokes: [stroke("a")], world: [w("a", "ring")] } });
    expect(kinds()).toEqual([["ring"], ["ring"]]);
    expect(flatHere(store.marks(), space).strokes).toBe(0);
    // No 3D window can read it: said, and it stays flat.
    await store.flatten(a);
    off();
    await expect(store.putIn3d([a])).rejects.toThrow("stays flat");
    expect(kinds()[0]).toEqual(["flat"]);
  });

  it("an Undo pressed before Put it in 3D or Keep it flat has come back asks a page that knows (GitHub, 2026-12-26)", async () => {
    const { call } = fake();
    let hold: Promise<void> | undefined;
    const store = kbInkStore((async (m: string, p: never) => { const r = await call(m as never, p); if (m === "kb.ink.put") await hold; return r; }) as unknown as typeof call);
    store.addEmbed("0", "box", (ink) => ink.strokes.map((s) => w(s.id, "ring")));
    const a = await store.add({ space: view(0), strokes: [stroke("a")], flat: true }, { keep: true });
    const flat = () => store.flat!(store.marks()[0]!, "a");
    for (const [change, now] of [[() => store.putIn3d([a]), false], [() => store.flatten(a), true]] as const) {
      let go = () => {};
      hold = new Promise<void>((r) => (go = r));
      const done = change();
      // The session has it, this page hasn't read it back: its marks are the old ones, its answer the new one.
      await new Promise((r) => setTimeout(r));
      expect((store.marks()[0] as ViewInkMark).world![0]!.kind).toBe(now ? "ring" : "flat");
      expect(flat()).toBe(now);
      go();
      await done;
      expect((store.marks()[0] as ViewInkMark).world![0]!.kind).toBe(now ? "flat" : "ring");
      expect(flat()).toBe(now);
    }
  });

  it("an older reading of a place that comes in after a newer one doesn't put the old ink back", async () => {
    const { call } = fake();
    let hold: Promise<void> | undefined;
    let tell: (e: { space?: string }) => void = () => {};
    const store = kbInkStore((async (m: string, p: never) => { const wait = hold, r = await call(m as never, p); if (m === "kb.ink.get") await wait; return r; }) as unknown as typeof call, ((fn: typeof tell) => ((tell = fn), () => {})) as never);
    store.addEmbed("0", "box", (ink) => ink.strokes.map((s) => w(s.id, "ring")));
    const a = await store.add({ space: view(0), strokes: [stroke("a")], flat: true }, { keep: true });
    let go = () => {};
    hold = new Promise<void>((r) => (go = r));
    tell({ space: inkSpaceKey(view(0)) });
    await new Promise((r) => setTimeout(r));
    hold = undefined;
    await store.putIn3d([a]);
    go();
    await new Promise((r) => setTimeout(r));
    expect((store.marks()[0] as ViewInkMark).world![0]!.kind).toBe("ring");
  });

  it("one reader per 3D window: each cell's ink is read by a window showing it; closing one leaves the others' (batch 26 review)", async () => {
    const { call, puts } = fake();
    const store = kbInkStore(call);
    const lid = (x: number): ViewInkSpace => ({ ...view(x), item: "lid" });
    // Window 0 shows box, window 1 (opened later) shows lid: ink drawn in window 0 is still read by window 0.
    const off0 = store.addEmbed("0", "box", () => [w("x", "surface")]);
    const off1 = store.addEmbed("1", "lid", () => [w("x", "hung")]);
    await store.add({ space: view(0), strokes: [stroke("x")] }, { keep: true });
    expect(puts.at(-1)!.ink.world?.[0]?.kind).toBe("surface");
    await store.add({ space: lid(0), strokes: [stroke("x")] }, { keep: true });
    expect(puts.at(-1)!.ink.world?.[0]?.kind).toBe("hung");
    // Closing window 1 doesn't take window 0's reader.
    off1();
    await store.add({ space: view(0), strokes: [stroke("y")] }, { keep: true });
    expect(puts.at(-1)!.ink.world?.[0]?.kind).toBe("surface");
    // Two windows on the same cell: the one whose camera it was drawn at reads it first.
    const off2 = store.addEmbed("2", "box", () => [w("x", "ring")], (ink) => (ink.space as ViewInkSpace).camera.position[0] === 50);
    await store.add({ space: view(50), strokes: [stroke("x")] }, { keep: true });
    expect(puts.at(-1)!.ink.world?.[0]?.kind).toBe("ring");
    await store.add({ space: view(0), strokes: [stroke("x")] }, { keep: true });
    expect(puts.at(-1)!.ink.world?.[0]?.kind).toBe("surface");
    // Only the first window open on a cell writes followed ink back; when it closes, the next one does.
    expect(store.follows("0", "box")).toBe(true);
    expect(store.follows("2", "box")).toBe(false);
    off0();
    expect(store.follows("2", "box")).toBe(true);
    off2();
    await store.add({ space: view(0), strokes: [stroke("z")] }, { keep: true });
    expect(puts.at(-1)!.ink.world).toBeUndefined();
  });
});

describe("ink on a part moved for show (batch 52)", () => {
  const space: ViewInkSpace = { type: "view", item: "box", camera: { position: [0, -20, 100], target: [0, 0, 0], up: [0, 0, 1], fov: 40 }, size: [800, 600] };
  const face = { body: "arm", face: { surface: "plane", centroid: [0, 0, 5], area: 1 }, frame: { o: [0, 0, 5], x: [1, 0, 0], z: [0, 0, 1] } } as unknown as NonNullable<InkWorld["anchors"]>[number];
  const quarter = new Map([["arm", { translate: [0, 0, 0] as [number, number, number], rotate: [0, 0, Math.SQRT1_2, Math.SQRT1_2] as [number, number, number, number] }]]);
  const pts3 = Array.from({ length: 5 }, (_, i) => [10 + 2 * i, 0, 5] as [number, number, number]);
  const world: InkWorld = { stroke: "s", kind: "surface", points: pts3, words: "", anchors: [face] };
  const px = (p: [number, number, number]) => projectPoint({ position: [0, -20, 100], target: [0, 0, 0], up: [0, 0, 1], fov: 40 }, [800, 600], p)!;
  const freehand = { ...stroke("s"), points: pts3.map(px) };
  const m: ViewInkMark = { ...mark("m", space, []), strokes: [freehand], world: [world] };
  const same = (a: { x: number; y: number }[], b: { x: number; y: number }[]) => { expect(a).toHaveLength(b.length); a.forEach((p, i) => expect(Math.hypot(p.x - b[i]!.x, p.y - b[i]!.y)).toBeLessThan(0.1)); };

  it("the stroke at its own camera turns with the part, and comes back as drawn", () => {
    const seen = markMoved(m, quarter, (st) => st.points);
    same(seen.strokes[0]!.points, pts3.map(([x, y, z]) => px([-y, x, z])));
    same(strokeMoved(seen.strokes[0]!, seen.world![0]!, world, space, (st) => st.points).points, freehand.points);
    expect(markMoved(m, new Map(), (st) => st.points)).toBe(m);
    expect(markMoved(m, new Map([["other", quarter.get("arm")!]]), (st) => st.points)).toBe(m);
  });
  it("a view that is higher now shows the stroke on the same place of the part", () => {
    const [got] = fitStrokes([freehand], space, { ...space, size: [700, 660] });
    same(got!.points, pts3.map((p) => projectPoint({ position: [0, -20, 100], target: [0, 0, 0], up: [0, 0, 1], fov: 40 }, [700, 660], p)!));
    expect(got!.width).toBeCloseTo(freehand.width * 1.1);
  });
  it("a drawn arrow stays an arrow, a rectangle that turned is its outline", () => {
    const arrow = { ...freehand, shape: "arrow" as const, points: [freehand.points[0]!, freehand.points[4]!] };
    const got = markMoved({ ...m, strokes: [arrow] }, quarter, () => freehand.points).strokes[0]!;
    expect(got.shape).toBe("arrow");
    same(got.points, [px([0, 10, 5]), px([0, 18, 5])]);
    const rect = markMoved({ ...m, strokes: [{ ...arrow, shape: "rect" as const }] }, quarter, () => freehand.points).strokes[0]!;
    expect(rect.shape).toBeUndefined();
    expect(rect.points).toHaveLength(5);
  });
  it("the store keeps the strokes the reader carried back, and shows them as the window has the part", async () => {
    const puts: { ink: { strokes: typeof freehand[]; world?: InkWorld[] } }[] = [];
    const store = kbInkStore((async (method: string, p: never) => { if (method === "kb.ink.put") { puts.push(p); return { id: "k1" }; } return { ink: [], spaces: [] }; }) as never);
    const drawn = markMoved(m, quarter, (st) => st.points);
    store.addEmbed("0", "box", (ink) => ({ world: [world], strokes: ink.strokes.map((x) => strokeMoved(x, drawn.world![0]!, world, space, (st) => st.points)) }));
    let moves = quarter;
    store.showAs("0", "box", (x) => markMoved(x, moves, (st) => st.points).strokes, () => true);
    const saved = store.add({ space, strokes: drawn.strokes }, { keep: true });
    same(store.shown!(store.marks()[0]!)[0]!.points, drawn.strokes[0]!.points);
    moves = new Map();
    same(store.shown!(store.marks()[0]!)[0]!.points, freehand.points);
    await saved;
    same(puts[0]!.ink.strokes[0]!.points, freehand.points);
  });
  it("Keep it flat on a moved part keeps it where it is seen, in px of the view it was drawn in", async () => {
    const puts: { ink: { strokes: typeof freehand[]; world?: InkWorld[] } }[] = [];
    const store = kbInkStore((async (method: string, p: never) => { if (method === "kb.ink.put") { puts.push(p); return { id: "k1" }; } return { ink: [m], spaces: [{ space: inkSpaceKey(space), count: 1, ink: [m] }] }; }) as never);
    await store.load();
    store.showAs("0", "box", (x) => markMoved(x, quarter, (st) => st.points).strokes, () => true);
    await store.flatten("m");
    expect(puts[0]!.ink.world![0]!.kind).toBe("flat");
    same(puts[0]!.ink.strokes[0]!.points, pts3.map(([x, y, z]) => px([-y, x, z])));
  });

  /** A store over a file in memory whose reader counts, and reads everything somewhere wrong. */
  const counted = async (file: ViewInkMark[]) => {
    let list = file, n = 0, reads = 0;
    const store = kbInkStore((async (method: string, p: { space: string; ids: string[]; ink: ViewInkMark; replaces?: string }) => {
      if (method === "kb.ink.put") { const id = p.replaces ?? `k${++n}`; list = [...list.filter((x) => x.id !== id), { ...p.ink, id, by: "Ben", origin: "human", kept: true, at: "2026-12-27T00:00:00Z" }]; return { id }; }
      if (method === "kb.ink.remove") { list = list.filter((x) => !p.ids.includes(x.id)); return {}; }
      return { ink: list, spaces: list.length ? [{ space: inkSpaceKey(space), count: list.length, ink: list }] : [] };
    }) as never);
    await store.load();
    store.addEmbed("0", "box", (ink) => { reads++; return ink.strokes.map((x) => ({ ...world, stroke: x.id, points: [[99, 99, 99]] as [number, number, number][], anchors: [{ ...face, body: "in front" }] })); });
    store.showAs("0", "box", (x) => markMoved(x, quarter, (st) => st.points).strokes, () => true);
    return { store, file: () => list, reads: () => reads };
  };
  it("another colour, and put back after an erase: never read again, the rectangle still one, its place to the last digit", async () => {
    const rect = { ...freehand, shape: "rect" as const, points: [freehand.points[0]!, freehand.points[4]!] };
    const { store, file, reads } = await counted([{ ...m, strokes: [rect] }]);
    const kept = store.asKept!(store.marks()[0]!, "s")!;
    await store.change!({ erase: ["m"], add: newInk([{ space, stroke: { ...store.shown!(store.marks()[0]!)[0]!, id: "blue", color: "blue" }, kept: withLook(kept, { ...rect, color: "blue" }) }]) });
    expect(file()).toMatchObject([{ strokes: [{ ...rect, id: "blue", color: "blue" }], world: [{ ...world, stroke: "blue" }] }]);
    const blue = store.asKept!(store.marks()[0]!, "blue")!;
    await store.erase([store.marks()[0]!.id]);
    expect(file()).toEqual([]);
    await store.change!({ erase: [], add: newInk([{ space, stroke: { ...freehand, id: "back" }, kept: blue }]) });
    expect(file()).toMatchObject([{ strokes: [{ ...rect, id: "back", color: "blue" }], world: [{ ...world, stroke: "back" }] }]);
    expect(reads()).toBe(0);
  });
  it("Show through stays with a stroke that is dragged, on screen and in the file", async () => {
    const through = { by: "Ben", at: "2026-12-27T00:00:00Z", origin: "human" as const };
    const calls: { strokes?: string[]; on?: boolean }[] = [];
    let list: ViewInkMark[] = [{ ...m, world: [{ ...world, through }] }];
    const store = kbInkStore((async (method: string, p: { ids: string[]; ink: ViewInkMark; strokes?: string[]; on?: boolean }) => {
      if (method === "kb.ink.put") { list = [...list, { ...p.ink, id: "k1", by: "Ben", origin: "human", kept: true }]; return { id: "k1" }; }
      if (method === "kb.ink.remove") { list = list.filter((x) => !p.ids.includes(x.id)); return {}; }
      if (method === "kb.ink.through") { calls.push(p); return { changed: 1 }; }
      return { ink: list, spaces: list.length ? [{ space: inkSpaceKey(space), count: 1, ink: list }] : [] };
    }) as never);
    await store.load();
    store.addEmbed("0", "box", (ink) => ink.strokes.map((x) => ({ ...world, stroke: x.id })));
    const kept = store.asKept!(store.marks()[0]!, "s")!;
    const sent = store.change!({ erase: ["m"], add: newInk([{ space, stroke: { ...freehand, id: "d" }, kept, dragged: true }]) });
    expect((store.marks().find((x) => x.strokes[0]!.id === "d") as ViewInkMark).world![0]!.through).toEqual(through);
    await sent;
    expect(calls).toMatchObject([{ strokes: ["d"], on: true }]);
  });
  it("one stroke of a mark erased: the others stay as they are kept", async () => {
    const { store, file, reads } = await counted([{ ...m, strokes: [freehand, { ...freehand, id: "t" }], world: [world, { ...world, stroke: "t" }] }]);
    await store.change!(inkRemoval(store.marks(), new Set([strokeKeyOf(space, "s")]), store.flat, store.asKept));
    expect(file()).toMatchObject([{ strokes: [{ ...freehand, id: "t" }], world: [{ ...world, stroke: "t" }] }]);
    expect(reads()).toBe(0);
  });
  it("two windows at one camera: the one a stroke was drawn in reads it, and each shows it as it has the part", async () => {
    const { store, file } = await counted([]);
    store.addEmbed("1", "box", (ink) => ink.strokes.map((x) => ({ ...world, stroke: x.id })), () => true);
    store.showAs("1", "box", (x) => x.strokes, () => true);
    await store.add(newInk([{ space, stroke: freehand, from: targetOf("0", "box") }])[0]!, { keep: true });
    expect(file()[0]!.world![0]!.points).toEqual([[99, 99, 99]]);
    await store.erase([store.marks()[0]!.id]);
    await store.add(newInk([{ space, stroke: freehand, from: targetOf("1", "box") }])[0]!, { keep: true });
    expect(file()[0]!.world![0]!.points).toEqual(world.points);
    same(store.shown!(store.marks()[0]!, targetOf("1", "box"))[0]!.points, freehand.points);
    same(store.shown!(store.marks()[0]!, targetOf("0", "box"))[0]!.points, pts3.map(([x, y, z]) => px([-y, x, z])));
  });
  it("marks are followed once: asked again on the same bodies, the same marks and nothing worked out", () => {
    const known: FollowedMarks = new WeakMap(), bodies = [{ id: "arm", get meshes(): never[] { looked++; return []; } }] as never;
    let looked = 0;
    const first = followMarks([m], "box", bodies, known), n = looked;
    const again = followMarks([m, { ...m, id: "new" }], "box", bodies, known);
    expect(again.marks[0]).toBe(first.marks[0]);
    expect(n).toBeGreaterThan(0);
    expect(looked).toBe(2 * n); // only the new one
  });
});
