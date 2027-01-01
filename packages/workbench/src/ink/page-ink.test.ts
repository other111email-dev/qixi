/** Ink this page keeps itself: with no cell, for who may only look, and when a save is refused (Qixi Q0575). */
import { describe, expect, it, vi } from "vitest";
import type { InkMark, NewInk } from "../adapters.ts";
import { memoryInk } from "./ink-ops.ts";
import { pageInk, type PageMark, withPageInk } from "./page-ink.ts";

const chat = { type: "panel", panel: "chat", view: "chat" } as const, sheet = { type: "sheet", path: "/" } as const;
const ink = (id: string, space: NewInk["space"] = chat): NewInk => ({ space, strokes: [{ id, points: [{ x: 1, y: 1 }], width: 3, color: "red", tool: "pen" }] });
const ids = (l: InkMark[]) => l.map((m) => m.strokes[0]!.id);
function keep() {
  let list: PageMark[] = [];
  return { read: () => list, write: (l: PageMark[]) => void (list = l) };
}
const at = (cell: string, onlyHere = false) => ({ cell, onlyHere, who: "mei" });

describe("ink the page keeps", () => {
  it("with no cell nothing is sent; it is the person's, and there after a reload and when a cell opens", async () => {
    const cell = memoryInk(), change = vi.fn(), k = keep();
    const s = withPageInk({ ...cell, change }, pageInk(k), at("", true));
    const [id] = await s.change!({ erase: [], add: [ink("a")] });
    expect(change).not.toHaveBeenCalled();
    expect(s.marks()[0]).toMatchObject({ id, by: "mei", origin: "human" });
    expect(s.marks()).toBe(s.marks());
    expect(s.onPage!(id!)).toBe(true);
    expect(s.refused!()).toBeUndefined();
    const later = withPageInk(cell, pageInk(k), at("my/blink"));
    expect(ids(later.marks())).toEqual(["a"]);
    await later.change!({ erase: [id!], add: [ink("a2")] }); // recoloured with a cell open: still only this person's
    expect(cell.marks()).toEqual([]);
    expect(ids(later.marks())).toEqual(["a2"]);
  });
  it("who may only look: a sheet's ink shows with its cell only", async () => {
    const page = pageInk(), cell = memoryInk();
    await withPageInk(cell, page, at("a", true)).add(ink("s", sheet), { keep: true });
    expect(ids(withPageInk(cell, page, at("a", true)).marks())).toEqual(["s"]);
    expect(withPageInk(cell, page, at("b", true)).marks()).toEqual([]);
  });
  it("refused, a stroke stays and is said; Try again saves it once, Discard lets go", async () => {
    const cell = memoryInk();
    let no = true;
    const change = vi.fn(async (c: { erase: string[]; add: NewInk[] }) => {
      if (no) throw new Error("The disk is full.");
      return Promise.all(c.add.map((i) => cell.add(i, { keep: true })));
    });
    const s = withPageInk({ ...cell, marks: cell.marks, change }, pageInk(), at("a"));
    await expect(s.change!({ erase: [], add: [ink("a")] })).rejects.toMatchObject({ kept: ["page-a"] });
    expect(ids(s.marks())).toEqual(["a"]);
    expect(s.refused!()).toEqual({ count: 1, why: "The disk is full." });
    await expect(s.saveAgain!()).rejects.toThrow("The disk is full.");
    expect(ids(s.marks())).toEqual(["a"]);
    no = false;
    await s.saveAgain!();
    expect(s.refused!()).toBeUndefined();
    expect(ids(s.marks())).toEqual(["a"]);
    expect(ids(cell.marks())).toEqual(["a"]);
    no = true;
    await s.add(ink("b"), { keep: true }).catch(() => undefined);
    s.discard!();
    expect(ids(s.marks())).toEqual(["a"]);
  });
  it("a refused move of a saved stroke keeps no second copy", async () => {
    const cell = memoryInk(), id = await cell.add(ink("a"), { keep: true });
    const s = withPageInk({ ...cell, change: async () => { throw new Error("no"); } }, pageInk(), at("a"));
    await expect(s.change!({ erase: [id], add: [ink("a2")] })).rejects.toThrow("no");
    expect(ids(s.marks())).toEqual(["a"]);
  });
});
