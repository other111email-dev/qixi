/**
 * A stroke on a 3D view is shown, in the model, from the moment the pen lifts, and saved behind that (Qixi Q0107): what
 * can happen to it before the knowledge base has it, against a server whose answers wait until the test lets them go.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { inkSpaceKey, type InkWorld, type KbInk, type Stroke, type ViewInkSpace } from "@zhinu/core";
import type { InkMark } from "@qixi/workbench";
import { type InkKeep, keptInkName, type KeptInk, RETRY_MS } from "./ink-unsaved.ts";
import { type KbCall, type KbInkEvent, kbInkStore } from "./stores.ts";
import { type ViewInkMark, worldLines } from "./view-ink.ts";

const view = (x: number): ViewInkSpace => ({ type: "view", item: "box", camera: { position: [x, 0, 100], target: [0, 0, 0], up: [0, 0, 1], fov: 40 }, size: [800, 600] });
const A = view(0), TURNED = view(50);
const stroke = (id: string): Stroke => ({ id, points: [{ x: 1, y: 2 }, { x: 30, y: 40 }], width: 3, color: "red", tool: "pen" }) as Stroke;
const read = (id: string): InkWorld => ({ stroke: id, kind: "surface", points: [[0, 0, 10], [1, 0, 10]], words: `on the top ${id}` });
const tick = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };

/**
 * The session: ink by place. While `slow`, a call that writes waits for `go()`; `down`: every call fails so; `refuse`: calls
 * of that name do; `lose`: the next of that name is done, and its answer lost with the connection (every call fails then
 * until `down` is cleared).
 */
function server() {
  const files = new Map<string, KbInk[]>();
  const waits: (() => void)[] = [];
  const pages = new Set<(e: KbInkEvent) => void>();
  const s = {
    files, slow: false, down: undefined as string | undefined, refuse: undefined as string | undefined, lose: undefined as string | undefined, listing: undefined as Promise<void> | undefined, calls: [] as string[],
    go: async () => { const w = waits.splice(0); for (const f of w) f(); await tick(); },
    all: () => [...files.values()].flat(),
    tell: (space: string) => { for (const f of pages) f({ space, by: "Ben" }); },
    events: (fn: (e: KbInkEvent) => void) => (pages.add(fn), () => void pages.delete(fn)),
    call: (async (method: string, p: never) => {
      const r = await s.answer(method, p);
      if (s.lose !== method) return r;
      s.lose = undefined;
      s.down = "Connection closed";
      throw new Error(s.down);
    }) as unknown as KbCall,
    answer: async (method: string, p: never): Promise<unknown> => {
      const q = p as { space: string; ids: string[]; marks: string[]; strokes: string[]; on: boolean; replaces?: string; ink: { space: never; strokes: Stroke[]; world?: InkWorld[] } };
      s.calls.push(method);
      if (s.slow && /put|remove|through/.test(method)) await new Promise<void>((go) => waits.push(go));
      if (s.down) throw new Error(s.down);
      if (s.refuse === method) throw new Error("not now");
      const list = files.get(q.space) ?? [];
      if (method === "kb.ink.list") {
        const was = { spaces: [...files].map(([space, ink]) => ({ space, count: ink.length, ink })) };
        await s.listing; // it is on its way for a while, as it was when it was read
        return was;
      }
      if (method === "kb.ink.get") return { ink: list };
      if (method === "kb.ink.remove") { files.set(q.space, list.filter((m) => !q.ids.includes(m.id))); s.tell(q.space); return { removed: 1 }; }
      if (method === "kb.ink.through") { files.set(q.space, list.map((m) => (q.marks.includes(m.id) ? { ...m, world: m.world!.map((w) => { const { through: _, ...r } = w; return q.strokes.includes(w.stroke) && q.on ? { ...r, through: { by: "Ben", at: "now", origin: "human" as const } } : r; }) } : m))); return { changed: 1 }; }
      q.replaces ??= list.find((m) => String(m.strokes.map((x) => x.id)) === String(q.ink.strokes.map((x) => x.id)))?.id as never; // as the session does (kb-ink.test.ts)
      if (q.replaces && !list.some((m) => m.id === q.replaces)) throw new Error(`No ink ${q.replaces}`);
      const m: KbInk = { id: q.replaces ?? `kb-${s.calls.length}`, space: q.ink.space, strokes: q.ink.strokes, by: "Ben", at: "2026-12-27T00:00:00Z", origin: "human", ...(q.ink.world ? { world: q.ink.world } : {}) };
      files.set(q.space, q.replaces ? list.map((x) => (x.id === m.id ? m : x)) : [...list, m]);
      s.tell(q.space); // every window hears it before the answer, as the session does
      return { id: m.id };
    },
  };
  return s;
}
const page = (s: ReturnType<typeof server>, keep?: InkKeep) => {
  const store = kbInkStore(s.call, s.events, keep, "Ben");
  store.addEmbed("0", "box", (ink) => ink.strokes.map((x) => read(x.id)));
  return store;
};
const strokesOf = (marks: InkMark[]) => marks.flatMap((m) => m.strokes.map((x) => x.id));
/** What the 3D view draws in the model once the camera has turned. */
const inModel = (marks: InkMark[]) => worldLines(marks, TURNED).map((l) => l.stroke);
const kinds = (marks: { world?: InkWorld[] }[]) => marks.map((m) => m.world?.map((w) => w.kind).join());

describe("ink on a 3D view while it is being saved", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("is in the model at once, once, and never out of sight or drawn twice as the saved mark arrives", async () => {
    const s = server(), store = page(s);
    s.slow = true;
    const seen: string[][] = [];
    store.subscribe(() => seen.push(inModel(store.marks())));
    const id = store.add({ space: A, strokes: [stroke("a")] }, { keep: true });
    expect(inModel(store.marks())).toEqual(["a"]); // before anything was awaited
    expect(store.saving!()).toBe(1);
    expect(store.marks()).toBe(store.marks());
    await s.go();
    expect(await id).toBe(s.all()[0]!.id);
    expect(store.marks().map((m) => m.id)).toEqual([s.all()[0]!.id]);
    expect(store.saving!()).toBe(0);
    expect(new Set(seen.map(String))).toEqual(new Set(["a"]));
  });

  it("several quick strokes each stay, and each is kept once", async () => {
    const s = server(), store = page(s);
    s.slow = true;
    const all = ["a", "b", "c"].map((x) => store.add({ space: A, strokes: [stroke(x)] }, { keep: true }));
    expect(inModel(store.marks())).toEqual(["a", "b", "c"]);
    await s.go();
    await Promise.all(all);
    expect(strokesOf(store.marks()).sort()).toEqual(["a", "b", "c"]);
    expect(strokesOf(s.all() as never).sort()).toEqual(["a", "b", "c"]);
  });

  it("erased (or undone) before it is saved, it goes at once, doesn't come back, and isn't left in the file", async () => {
    const s = server(), store = page(s);
    s.slow = true;
    void store.add({ space: A, strokes: [stroke("a")] }, { keep: true });
    const seen: number[] = [];
    const gone = store.erase([store.marks()[0]!.id]);
    expect(store.marks()).toEqual([]);
    store.subscribe(() => seen.push(store.marks().length));
    await s.go();
    await s.go();
    await gone;
    expect(s.all()).toEqual([]);
    expect(Math.max(0, ...seen)).toBe(0);
  });

  it("a saved stroke erased is out of sight at once; not erased after all, it is back and that is said", async () => {
    const s = server(), store = page(s);
    const id = await store.add({ space: A, strokes: [stroke("a")] }, { keep: true });
    s.down = "busy";
    const gone = store.erase([id]);
    expect(store.marks()).toEqual([]);
    await expect(gone).rejects.toThrow("busy");
    expect(strokesOf(store.marks())).toEqual(["a"]);
  });

  it("Keep it flat, Put it in 3D and Show through before it is saved show at once and reach the file", async () => {
    const s = server(), store = page(s);
    s.slow = true;
    void store.add({ space: A, strokes: [stroke("a")] }, { keep: true });
    const shown = store.marks()[0]!.id;
    const flat = store.flatten(shown);
    expect(inModel(store.marks())).toEqual([]);
    expect(store.flat!(store.marks()[0]!, "a")).toBe(true);
    await s.go();
    await s.go();
    await flat;
    expect(kinds(s.all())).toEqual(["flat"]);
    expect(s.all()).toHaveLength(1);
    // Back, by the id the button still has from before it was saved.
    const back = store.putIn3d([shown]);
    await s.go();
    await back;
    expect(kinds(s.all())).toEqual(["surface"]);

    void store.add({ space: A, strokes: [stroke("b")] }, { keep: true });
    const b = store.marks().find((m) => m.strokes[0]!.id === "b")!;
    const through = store.through([{ mark: b.id, stroke: "b" }], true);
    expect((store.marks().find((m) => m.id === b.id) as ViewInkMark).world![0]!.through).toBeTruthy();
    for (let i = 0; i < 4; i++) await s.go();
    await through;
    expect(s.all().find((m) => m.strokes[0]!.id === "b")!.world![0]!.through).toMatchObject({ by: "Ben" });
  });

  it("two 3D places at once and another page: the other page gets each stroke once, this one shows its own throughout", async () => {
    const s = server(), store = page(s), other = page(s);
    s.slow = true;
    void store.add({ space: A, strokes: [stroke("a")] }, { keep: true });
    void other.add({ space: A, strokes: [stroke("b")] }, { keep: true });
    await s.go();
    await tick();
    expect(strokesOf(store.marks()).sort()).toEqual(["a", "b"]);
    expect(strokesOf(other.marks()).sort()).toEqual(["a", "b"]);
  });

  it("changed (a new colour): the new one is there as the old one goes, and the old one is back if the change fails", async () => {
    const s = server(), store = page(s);
    const id = await store.add({ space: A, strokes: [stroke("a")] }, { keep: true });
    s.slow = true;
    const change = store.change!({ erase: [id], add: [{ space: A, strokes: [stroke("a2")] }] });
    expect(strokesOf(store.marks())).toEqual(["a2"]);
    await s.go();
    await s.go();
    const [now] = await change;
    expect(s.all().map((m) => m.id)).toEqual([now]);
    s.slow = false;
    s.refuse = "kb.ink.remove";
    await expect(store.change!({ erase: [now!], add: [{ space: A, strokes: [stroke("a3")] }] })).rejects.toThrow("not now");
    expect(strokesOf(store.marks())).toEqual(["a2"]);
  });

  it("a save that fails is said, the stroke stays in the model, and it is tried again until it is kept", async () => {
    const s = server(), store = page(s);
    s.down = "the disk is full";
    await expect(store.add({ space: A, strokes: [stroke("a")] }, { keep: true })).rejects.toMatchObject({ message: "Not saved yet: the disk is full. The drawing stays here and is tried again.", kept: [store.marks()[0]!.id] });
    expect(inModel(store.marks())).toEqual(["a"]);
    expect(store.notSaved("box")).toEqual({ count: 1, why: "the disk is full" });
    expect(store.notSaved("lid")).toBeUndefined();
    await vi.advanceTimersByTimeAsync(RETRY_MS[0]!);
    expect(store.notSaved("box")).toBeTruthy();
    s.down = undefined;
    await vi.advanceTimersByTimeAsync(RETRY_MS[1]!);
    expect(store.notSaved("box")).toBeUndefined();
    expect(strokesOf(s.all() as never)).toEqual(["a"]);
    expect(strokesOf(store.marks())).toEqual(["a"]);
  });

  it("one that failed can be tried again by hand, or erased with nothing sent", async () => {
    const s = server(), store = page(s);
    s.refuse = "kb.ink.put";
    for (const x of ["a", "b"]) await store.add({ space: A, strokes: [stroke(x)] }, { keep: true }).catch(() => undefined);
    await store.erase([store.marks()[0]!.id]);
    expect(strokesOf(store.marks())).toEqual(["b"]);
    expect(s.calls).not.toContain("kb.ink.remove");
    s.refuse = undefined;
    s.down = "no";
    await expect(store.saveAgain()).rejects.toThrow("Not saved yet: no.");
    s.down = undefined;
    await store.saveAgain();
    expect(strokesOf(s.all() as never)).toEqual(["b"]);
    await vi.advanceTimersByTimeAsync(200_000);
    expect(s.all()).toHaveLength(1);
  });

  it("the page gone before the save: the next one shows it again and it is kept once, also when the first save had arrived", async () => {
    const s = server();
    let kept: KeptInk[] = [];
    const keep: InkKeep = { read: () => kept, write: (l) => void (kept = JSON.parse(JSON.stringify(l)) as KeptInk[]) };
    const first = page(s, keep);
    s.slow = true;
    for (const x of ["a", "b"]) void first.add({ space: A, strokes: [stroke(x)] }, { keep: true }).catch(() => undefined);
    void first.erase([first.marks()[1]!.id]);
    expect(kept.map((k) => [k.strokes[0]!.id, k.gone])).toEqual([["a", undefined], ["b", true]]); // the undone one as undone: it was sent
    first.close();
    s.slow = false;
    const second = page(s, keep);
    const loaded = second.load();
    expect(inModel(second.marks())).toEqual(["a"]); // before the server has said anything
    await loaded;
    await s.go(); // the first page's own save lands late
    await s.go();
    await tick();
    expect(s.files.get(inkSpaceKey(A))!.map((m) => m.strokes[0]!.id)).toEqual(["a"]);
    expect(strokesOf(second.marks())).toEqual(["a"]);
    expect(kept).toEqual([]);
  });

  /** The tab's own storage, over a reload. */
  const tab = () => {
    let kept: KeptInk[] = [];
    return { list: () => kept, keep: { read: () => kept, write: (l: KeptInk[]) => void (kept = JSON.parse(JSON.stringify(l)) as KeptInk[]) } as InkKeep };
  };

  it("a stroke saved while the page's first list is on its way stays: one brought back, and one of another window", async () => {
    const s = server(), t = tab();
    t.keep.write([{ space: A, strokes: [stroke("a")], at: "2026-12-27T00:00:00Z" }]);
    let listed = () => {};
    s.listing = new Promise((go) => (listed = go));
    s.slow = true;
    const store = page(s, t.keep), other = page(s);
    const loaded = store.load(), otherLoaded = other.load();
    await tick();
    expect(s.all()).toEqual([]); // both lists are read by now
    await s.go();
    expect(strokesOf(s.all() as never)).toEqual(["a"]);
    listed();
    await Promise.all([loaded, otherLoaded]);
    expect(strokesOf(store.marks())).toEqual(["a"]);
    expect(strokesOf(other.marks())).toEqual(["a"]);
    // What is newer in the list than here still counts.
    s.listing = undefined;
    s.files.clear();
    await store.load();
    expect(store.marks()).toEqual([]);
  });

  it("saved, but the answer was lost: erased, it goes from the file too, also from the next page", async () => {
    for (const reload of [false, true]) {
      const s = server(), t = tab(), store = page(s, t.keep);
      s.lose = "kb.ink.put";
      await store.add({ space: A, strokes: [stroke("a")] }, { keep: true }).catch(() => undefined);
      expect(strokesOf(s.all() as never)).toEqual(["a"]);
      await expect(store.erase([store.marks()[0]!.id])).rejects.toThrow("Not erased from the knowledge base yet: Connection closed.");
      expect(store.marks()).toEqual([]);
      if (reload) store.close();
      s.down = undefined;
      const now = reload ? page(s, t.keep) : store;
      if (reload) await now.load();
      else await vi.advanceTimersByTimeAsync(RETRY_MS[0]! + RETRY_MS[1]!);
      await tick();
      expect(s.all()).toEqual([]);
      expect(now.marks()).toEqual([]);
      expect(t.list()).toEqual([]);
    }
  });

  it("saved, but the answer was lost: Keep it flat, and following its face, reach that one mark", async () => {
    const s = server(), store = page(s);
    s.lose = "kb.ink.put";
    await store.add({ space: A, strokes: [stroke("a")] }, { keep: true }).catch(() => undefined);
    s.down = undefined;
    await store.flatten(store.marks()[0]!.id);
    expect(kinds(s.all())).toEqual(["flat"]);
    s.lose = "kb.ink.put";
    await store.add({ space: TURNED, strokes: [stroke("b")] }, { keep: true }).catch(() => undefined);
    s.down = undefined;
    const b = store.marks().find((m) => m.strokes[0]!.id === "b") as ViewInkMark;
    await store.rewrite([{ id: b.id, world: b.world!, strokes: [{ ...stroke("b"), points: [{ x: 9, y: 9 }, { x: 10, y: 10 }] }] }]);
    await tick();
    expect(s.files.get(inkSpaceKey(TURNED))!.map((m) => m.strokes[0]!.points[0]!.x)).toEqual([9]);
    expect(strokesOf(store.marks()).sort()).toEqual(["a", "b"]);
  });

  it("changed, and the answer to the old one's removal was lost: the new one isn't let go, and one of them is left", async () => {
    const s = server(), t = tab(), store = page(s, t.keep);
    const id = await store.add({ space: A, strokes: [stroke("a")] }, { keep: true });
    s.lose = "kb.ink.remove";
    await store.change!({ erase: [id], add: [{ space: A, strokes: [stroke("a2")] }] }).catch(() => undefined);
    expect(s.all()).toEqual([]);
    expect(strokesOf(store.marks())).toEqual(["a2"]);
    expect(t.list().filter((k) => !k.gone).map((k) => k.strokes[0]!.id)).toEqual(["a2"]);
    s.down = undefined;
    await vi.advanceTimersByTimeAsync(RETRY_MS[0]!);
    expect(strokesOf(s.all() as never)).toEqual(["a2"]);
    // The connection gone before the removal arrived: the old one is still there, and goes later.
    s.down = "Connection closed";
    await store.change!({ erase: [s.all()[0]!.id], add: [{ space: A, strokes: [stroke("a3")] }] }).catch(() => undefined);
    expect(strokesOf(store.marks())).toEqual(["a3"]);
    s.down = undefined;
    await vi.advanceTimersByTimeAsync(RETRY_MS[0]!);
    expect(strokesOf(s.all() as never)).toEqual(["a3"]);
    expect(strokesOf(store.marks())).toEqual(["a3"]);
    expect(t.list()).toEqual([]);
  });

  it("Show through asked for before the save outlives a reload; kept flat after that, nothing is left to show through", async () => {
    const s = server(), t = tab(), store = page(s, t.keep);
    s.down = "away";
    await store.add({ space: A, strokes: [stroke("a")] }, { keep: true }).catch(() => undefined);
    await store.through([{ mark: store.marks()[0]!.id, stroke: "a" }], true).catch(() => undefined);
    store.close();
    s.down = undefined;
    const next = page(s, t.keep);
    await next.load();
    await tick();
    expect(s.all()[0]!.world![0]!.through).toMatchObject({ by: "Ben" });
    s.down = "away";
    await next.add({ space: TURNED, strokes: [stroke("b")] }, { keep: true }).catch(() => undefined);
    const b = next.marks().find((m) => m.strokes[0]!.id === "b")!;
    await next.through([{ mark: b.id, stroke: "b" }], true).catch(() => undefined);
    s.down = undefined;
    await next.flatten(b.id);
    expect(s.calls.filter((c) => c === "kb.ink.through")).toHaveLength(1);
  });

  it("an unsaved stroke is its person's, so it goes along to the chat; the tab keeps it by person and knowledge base", () => {
    const s = server(), store = page(s);
    s.slow = true;
    void store.add({ space: A, strokes: [stroke("a")] }, { keep: true });
    expect(store.marks()[0]!.by).toBe("Ben");
    expect(keptInkName("Ben", "/niulang/")).toBe("qixi.unsavedInk:Ben");
    expect(keptInkName("Ben", "/k/team/niulang/")).toBe("qixi.unsavedInk:/k/team:Ben");
    expect(keptInkName("Ben", "/k/mine/")).not.toBe(keptInkName("Ben", "/k/team/"));
  });

  it("a stroke whose cell is gone is said in another cell's window, and can be given up there", async () => {
    const s = server(), t = tab(), store = page(s, t.keep);
    s.refuse = "kb.ink.put";
    await store.add({ space: { ...A, item: "gone", title: "Old lid" } as never, strokes: [stroke("a")] }, { keep: true }).catch(() => undefined);
    expect(store.notSaved("box")).toBeUndefined();
    expect(store.notSavedElsewhere("gone")).toBeUndefined();
    expect(store.notSavedElsewhere("box")).toEqual({ count: 1, why: "not now", cells: ["Old lid"] });
    await store.discardElsewhere("box");
    expect(store.notSavedElsewhere("box")).toBeUndefined();
    expect(t.list()).toEqual([]);
  });
});
