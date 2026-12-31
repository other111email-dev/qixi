/** What a tool waits for, and what undo takes, when a page has several 3D windows (batch 51 item 6, Qixi Q0105). */
import { afterEach, expect, it, vi } from "vitest";
import { featureFormState, formPicksIn, takePick, waitForEnd } from "./feature-tools.tsx";
import { followPicks, pickEdgesFor, startTool, toolClick, toolState } from "./tools.tsx";
import { cellsShown, putAllAway, putAside, putStrayAway, undoShown } from "./windows-core.tsx";

type S = Parameters<typeof toolClick>[0];
const said: (string | undefined)[] = [];
const at = (id: string) => ({ model: { kind: "item", id }, items: [{ id: "a", title: "Arm" }, { id: "b", title: "Base" }], viewer: { current: undefined }, setError: (e?: string) => void said.push(e) }) as unknown as S;
const face = { kind: "face", body: "x", face: 1, ref: { id: "f1", name: "top" } } as unknown as Parameters<typeof toolClick>[1];
vi.stubGlobal("requestAnimationFrame", () => 0); // a tool puts the cursor in its first field, which needs a page
afterEach(() => { putAllAway(); said.length = 0; });

it("a sketch's picking of edges goes on when another window comes to the front, while a window shows its part", () => {
  pickEdgesFor({ item: "a", sketch: "s", take: () => undefined });
  expect(putAside(["b", "a"])).toBe(false);
  expect(toolState().edgeFor?.item).toBe("a");
  putStrayAway(["b", ""]);
  expect(toolState().edgeFor).toBeUndefined();
});

it("a fillet goes on too, and takes no edge of another part; a direct edit is put away as before", () => {
  startTool({ kind: "edges", feature: "fillet" }, "a");
  expect(putAside(["a", "b"])).toBe(false);
  expect(toolState().tool?.kind).toBe("edges");
  expect(toolClick(at("b"), face)).toBe(true);
  expect(said).toEqual(["Fillet is in Arm: click in the 3D window that shows it; Esc stops picking"]);
  expect(toolState().picks).toEqual([]);
  // Asked for in the other window: it is that part's now, not switched off.
  startTool({ kind: "edges", feature: "fillet" }, "b");
  expect(toolState()).toMatchObject({ tool: { kind: "edges" }, toolItem: "b", picks: [] });
  startTool({ kind: "direct", op: "move" }, "b");
  expect(putAside(["a", "b"])).toBe(true);
  expect(toolState().tool).toBeUndefined();
});

it("a card's Up to face goes on, and the face it gets is one of its own part", () => {
  const got: string[] = [];
  waitForEnd({ feature: "pad-1", item: "a", take: (r) => void got.push(r) });
  expect(putAside(["a", "b"])).toBe(false);
  expect(takePick(at("b"), face)).toBe(true);
  expect(got).toEqual([]);
  expect(said.at(-1)).toContain("is in Arm");
  expect(formPicksIn()).toBe("a");
  expect(takePick(at("a"), face)).toBe(true);
  expect(got).toEqual(["f1"]);
  expect(featureFormState().end).toBeUndefined();
});

it("undo stays in what is looked at: the part, an assembly with its parts, a sketch's part; nothing open is said", async () => {
  const asm = { selected: "asm", model: { id: "asm", instances: [{ view: { item: { id: "a" } } }, { view: { item: { id: "a" } } }, { view: { item: { id: "b" } } }] } } as unknown as Parameters<typeof cellsShown>[0];
  expect(cellsShown(asm)).toEqual(["asm", "a", "b"]);
  expect(cellsShown({ ...asm, selected: "b" })).toEqual(["b"]); // opening another cell: never the one before
  expect(cellsShown(asm, { item: "s" })).toEqual(["s"]);
  const calls: unknown[] = [], client = { call: async (m: string, p: unknown) => (calls.push([m, p]), null) } as unknown as Parameters<typeof undoShown>[0], words: string[] = [];
  undoShown(client, "undo", (t) => void words.push(t), []);
  expect(calls).toEqual([]);
  expect(words).toEqual(["Open a cell in the 3D window first."]);
  undoShown(client, "undo", (t) => void words.push(t), ["b"]);
  await Promise.resolve();
  expect(calls).toEqual([["niulang.undo", { cells: ["b"] }]]);
});

it("a picked face goes on through two changes before the page is drawn again", () => {
  type P = { body: string; faces: number[]; shape?: string };
  let picked: P | undefined = { body: "x", faces: [7], shape: "old" };
  const waits: ((p: P | undefined) => P | undefined)[] = [];
  // As React does it: what is on screen stays as it was, the changes are worked off in order at the next drawing.
  const s = { picked, corners: [], card: undefined, slot: { front: true }, model: { id: "a" }, setPicked: (f: P | undefined | ((p: P | undefined) => P | undefined)) => void waits.push(typeof f === "function" ? f : () => f), setCard: () => undefined, setCorners: () => undefined, setError: () => undefined } as unknown as Parameters<typeof followPicks>[0];
  const v = {} as Parameters<typeof followPicks>[1];
  followPicks(s, v, [{ key: "x", shape: "new", follow: (f) => f.map((n) => n - 1) }]); // one face before it went
  followPicks(s, v, [{ key: "x", shape: "new", follow: (f) => f.map((n) => n - 2) }]);
  for (const f of waits) picked = f(picked);
  expect(picked).toEqual({ body: "x", faces: [4], shape: "new" });
});
