/** Ink this page keeps itself: with no cell, for who may only look, and when a save is refused (Qixi Q0575). */
import { afterEach, describe, expect, it, vi } from "vitest";
import type { InkMark, NewInk } from "../adapters.ts";
import { forgetChats } from "../chat/chat-kept.ts";
import { memoryInk } from "./ink-ops.ts";
import { pageInk, type PageMark, tabPageInk, withPageInk } from "./page-ink.ts";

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
  it("a private drawing taken away with a cell open comes back private: undone, redone, pasted", async () => {
    const cell = memoryInk(), page = pageInk(), [id] = await withPageInk(cell, page, at("", true)).change!({ erase: [], add: [ink("a")] });
    const s = withPageInk(cell, page, at("my/blink"));
    // What the undo step has: the stroke as it was drawn, which the store marks before it goes.
    const was = s.asDrawn!(ink("a").strokes[0]!);
    const saved = await cell.add(ink("b"), { keep: true });
    await s.change!({ erase: [id!, saved], add: [] });
    expect(ids(s.marks())).toEqual([]);
    // Clear's undo: one of this page, one of the cell; each goes back to where it was, the ids in the order asked for.
    const back = await s.change!({ erase: [], add: [{ space: chat, strokes: [{ ...was, id: "a2" }] }, ink("b2")] });
    expect(back.map((i) => s.onPage!(i))).toEqual([true, false]);
    await s.change!({ erase: [], add: [{ space: chat, strokes: [{ ...s.marks().find((m) => m.strokes[0]!.id === "a2")!.strokes[0]!, id: "copy" }] }] });
    expect(ids(cell.marks())).toEqual(["b2"]);
    expect(JSON.stringify(cell.marks())).not.toContain("pageOnly");
    // Drawn with no cell, it isn't this cell's now.
    expect(ids(withPageInk(memoryInk(), page, at("my/other")).marks())).toEqual(["a2", "copy"]);
  });
  const lost = () => new Error("Connection closed");
  it("the answer was lost, the stroke was saved: it isn't said to be unsaved, and no second copy is made", async () => {
    const cell = memoryInk();
    const change = vi.fn(async (c: { erase: string[]; add: NewInk[] }): Promise<string[]> => {
      for (const i of c.add) await cell.add(i, { keep: true });
      throw lost();
    });
    const page = pageInk(), s = withPageInk({ ...cell, marks: cell.marks, change }, page, at("a"));
    await s.add(ink("a"), { keep: true }).catch(() => undefined);
    expect(s.refused!()).toBeUndefined();
    expect(ids(s.marks())).toEqual(["a"]);
    await Promise.resolve();
    expect(page.all()).toEqual([]);
    await s.saveAgain!();
    expect(change).toHaveBeenCalledTimes(1);
  });
  it("the answer was lost and this page hasn't heard: it may be saved; Try again looks first, and runs once at a time", async () => {
    const cell = memoryInk(), there = new Set<string>();
    let no = true;
    const change = vi.fn(async (c: { erase: string[]; add: NewInk[] }) => {
      if (no) throw lost();
      await new Promise((r) => setTimeout(r, 5));
      return Promise.all(c.add.map((i) => cell.add(i, { keep: true })));
    });
    const page = pageInk(), base = { ...cell, marks: cell.marks, change, saved: async () => there };
    const s = withPageInk(base, page, at("a"));
    for (const i of ["a", "b"]) await s.add(ink(i), { keep: true }).catch(() => undefined);
    expect(s.refused!()).toMatchObject({ count: 2, maybe: true });
    there.add("a");
    no = false;
    // The page is drawn anew between two presses, so each has a store of its own.
    await Promise.all([s.saveAgain!(), withPageInk(base, page, at("a")).saveAgain!(), s.saveAgain!()]);
    expect(change.mock.calls.slice(2).map(([c]) => c.add.map((i) => i.strokes[0]!.id))).toEqual([["b"]]);
    expect(page.all()).toEqual([]);
  });
  it("another cell is opened while Try again looks: the stroke isn't saved into that one, and stays as it was", async () => {
    const cell = memoryInk();
    let open = "a", no = true, look: () => void = () => undefined;
    const change = vi.fn(async (c: { erase: string[]; add: NewInk[] }) => {
      if (no) throw lost();
      return Promise.all(c.add.map((i) => cell.add(i, { keep: true })));
    });
    const saved = vi.fn((id: string) => new Promise<Set<string> | undefined>((r) => void (look = () => r(id === open ? new Set() : undefined))));
    const page = pageInk(), base = { ...cell, marks: cell.marks, change, saved, openCell: () => open }, s = withPageInk(base, page, at("a"));
    await s.add(ink("s"), { keep: true }).catch(() => undefined);
    no = false;
    const was = page.all(), press = s.saveAgain!();
    open = "b";
    look();
    await press;
    expect(change).toHaveBeenCalledTimes(1);
    expect(page.all()).toBe(was);
    // The look was answered for the other cell, and this one is open again by then: nothing is known, so nothing is sent.
    const again = s.saveAgain!();
    look();
    open = "a";
    await again;
    expect(change).toHaveBeenCalledTimes(1);
    expect(s.refused!()).toMatchObject({ count: 1, maybe: true });
    // Back in its cell for good: now it is saved there.
    const last = s.saveAgain!();
    look();
    await last;
    expect(ids(cell.marks())).toEqual(["s"]);
    expect(page.all()).toEqual([]);
  });
  it("who may only look takes away their own; others' ink can't be, and isn't", async () => {
    const cell = memoryInk("ben"), other = await cell.add(ink("o"), { keep: true });
    const erase = vi.fn(async () => { throw new Error("You may look here."); });
    const s = withPageInk({ ...cell, marks: cell.marks, erase }, pageInk(), at("a", true)), own = await s.add(ink("m"), { keep: true });
    expect([other, own].map((i) => s.erasable!(i))).toEqual([false, true]);
    await expect(s.change!({ erase: [other, own], add: [] })).rejects.toThrow();
    expect(ids(s.marks())).toEqual(["o"]);
    // Moving others' ink makes no copy.
    await expect(s.change!({ erase: [other], add: [ink("o2")] })).rejects.toThrow();
    expect(ids(s.marks())).toEqual(["o"]);
  });
});

describe("signed out", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("the page's ink goes from the tab, of every person and knowledge base, and isn't written again", async () => {
    const had = new Map([["other", "1"]]);
    // As a page of one knowledge base has it: it can't list what is there.
    vi.stubGlobal("sessionStorage", { getItem: (k: string) => had.get(k) ?? null, setItem: (k: string, v: string) => void had.set(k, v), removeItem: (k: string) => void had.delete(k) });
    vi.stubGlobal("localStorage", { setItem: () => undefined });
    vi.stubGlobal("indexedDB", { databases: async () => [] });
    vi.stubGlobal("location", { pathname: "/k/abc/" });
    pageInk(tabPageInk("ben")).change([], [{ space: chat, strokes: ink("x").strokes }]);
    vi.stubGlobal("location", { pathname: "/" });
    const page = pageInk(tabPageInk("mei"));
    page.change([], [{ space: chat, strokes: ink("y").strokes }]);
    expect(had.size).toBe(4); // the two, and the list of their names
    await forgetChats();
    expect([...had.keys()]).toEqual(["other"]);
    page.change([], [{ space: chat, strokes: ink("late").strokes }]);
    expect([...had.keys()]).toEqual(["other"]);
  });
});
