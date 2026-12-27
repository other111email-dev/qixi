/**
 * A stroke on a 3D view is shown, in the model, from the moment the pen lifts, and saved behind that (Qixi Q0107): what
 * can happen to it before the knowledge base has it, against a server whose answers wait until the test lets them go.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { inkSpaceKey, type InkWorld, type KbInk, type Stroke, type ViewInkSpace } from "@zhinu/core";
import type { InkMark } from "@qixi/workbench";
import { type InkKeep, type KeptInk, RETRY_MS } from "./ink-unsaved.ts";
import { type KbCall, type KbInkEvent, kbInkStore } from "./stores.ts";
import { type ViewInkMark, worldLines } from "./view-ink.ts";

const view = (x: number): ViewInkSpace => ({ type: "view", item: "box", camera: { position: [x, 0, 100], target: [0, 0, 0], up: [0, 0, 1], fov: 40 }, size: [800, 600] });
const A = view(0), TURNED = view(50);
const stroke = (id: string): Stroke => ({ id, points: [{ x: 1, y: 2 }, { x: 30, y: 40 }], width: 3, color: "red", tool: "pen" }) as Stroke;
const read = (id: string): InkWorld => ({ stroke: id, kind: "surface", points: [[0, 0, 10], [1, 0, 10]], words: `on the top ${id}` });
const tick = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };

/** The session: ink by place. While `slow`, a call that writes waits for `go()`; `down`: every call fails so. */
function server() {
  const files = new Map<string, KbInk[]>();
  const waits: (() => void)[] = [];
  const pages = new Set<(e: KbInkEvent) => void>();
  const s = {
    files, slow: false, down: undefined as string | undefined, calls: [] as string[],
    go: async () => { const w = waits.splice(0); for (const f of w) f(); await tick(); },
    all: () => [...files.values()].flat(),
    tell: (space: string) => { for (const f of pages) f({ space, by: "Ben" }); },
    events: (fn: (e: KbInkEvent) => void) => (pages.add(fn), () => void pages.delete(fn)),
    call: (async (method: string, p: never) => {
      const q = p as { space: string; ids: string[]; marks: string[]; strokes: string[]; on: boolean; replaces?: string; ink: { space: never; strokes: Stroke[]; world?: InkWorld[] } };
      s.calls.push(method);
      if (s.slow && /put|remove|through/.test(method)) await new Promise<void>((go) => waits.push(go));
      if (s.down) throw new Error(s.down);
      const list = files.get(q.space) ?? [];
      if (method === "kb.ink.list") return { spaces: [...files].map(([space, ink]) => ({ space, count: ink.length, ink })) };
      if (method === "kb.ink.get") return { ink: list };
      if (method === "kb.ink.remove") { files.set(q.space, list.filter((m) => !q.ids.includes(m.id))); s.tell(q.space); return { removed: 1 }; }
      if (method === "kb.ink.through") { files.set(q.space, list.map((m) => (q.marks.includes(m.id) ? { ...m, world: m.world!.map((w) => { const { through: _, ...r } = w; return q.strokes.includes(w.stroke) && q.on ? { ...r, through: { by: "Ben", at: "now", origin: "human" as const } } : r; }) } : m))); return { changed: 1 }; }
      const twice = list.find((m) => JSON.stringify(m.strokes) === JSON.stringify(q.ink.strokes));
      if (!q.replaces && twice) return { id: twice.id };
      if (q.replaces && !list.some((m) => m.id === q.replaces)) throw new Error(`No ink ${q.replaces}`);
      const m: KbInk = { id: q.replaces ?? `kb-${s.calls.length}`, space: q.ink.space, strokes: q.ink.strokes, by: "Ben", at: "2026-12-27T00:00:00Z", origin: "human", ...(q.ink.world ? { world: q.ink.world } : {}) };
      files.set(q.space, q.replaces ? list.map((x) => (x.id === m.id ? m : x)) : [...list, m]);
      s.tell(q.space); // every window hears it before the answer, as the session does
      return { id: m.id };
    }) as unknown as KbCall,
  };
  return s;
}
const page = (s: ReturnType<typeof server>, keep?: InkKeep) => {
  const store = kbInkStore(s.call, s.events, keep);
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
    s.down = "busy";
    await expect(store.change!({ erase: [now!], add: [{ space: A, strokes: [stroke("a3")] }] })).rejects.toThrow("busy");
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
    s.down = "no";
    for (const x of ["a", "b"]) await store.add({ space: A, strokes: [stroke(x)] }, { keep: true }).catch(() => undefined);
    await store.erase([store.marks()[0]!.id]);
    expect(strokesOf(store.marks())).toEqual(["b"]);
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
    expect(kept.map((k) => k.strokes[0]!.id)).toEqual(["a"]); // the undone one isn't kept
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
});
