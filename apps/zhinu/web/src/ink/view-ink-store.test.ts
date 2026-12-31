/** Ink over a 3D window never lands in the open schematic, nor the other way (Qixi Q0089). */
import { describe, expect, it, vi } from "vitest";
import type { InkMark, InkStore } from "@qixi/workbench";
import { withViewInk } from "./view-ink-store.ts";

const fake = (name: string) => {
  let marks: InkMark[] = [];
  let n = 0;
  const add = (space: unknown, strokes: unknown) => { const id = `${name}-${++n}`; marks = [...marks, { id, space, strokes, by: "x", origin: "human", kept: true } as InkMark]; return id; };
  const store = {
    marks: () => marks, subscribe: () => () => undefined,
    add: vi.fn(async (i: { space: unknown; strokes: unknown }) => add(i.space, i.strokes)),
    erase: vi.fn(async (ids: string[]) => void (marks = marks.filter((m) => !ids.includes(m.id)))),
    describe: () => ({ where: name, marks: [], text: name, anchors: [] }),
  };
  return store as typeof store & InkStore;
};
const v3d = { type: "view", item: "lid", camera: {} } as never, sheet = { type: "sheet", path: "/" } as never;
const st = [{ id: "s" }] as never;

describe("ink with a 3D window open", () => {
  it("each stroke goes to its own store, in the order asked for", async () => {
    const z = fake("z"), v = fake("v"), both = withViewInk(z, v);
    expect(await both.add({ space: v3d, strokes: st }, { keep: true })).toBe("v-1");
    expect(await both.add({ space: sheet, strokes: st }, { keep: true })).toBe("z-1");
    expect(await both.change!({ erase: ["v-1", "z-1"], add: [{ space: sheet, strokes: st }, { space: v3d, strokes: st }, { space: sheet, strokes: st }] })).toEqual(["z-2", "v-2", "z-3"]);
    expect(v.marks().map((m) => m.id)).toEqual(["v-2"]);
    expect(z.marks().map((m) => m.id)).toEqual(["z-2", "z-3"]);
    expect(z.add.mock.calls.every(([i]) => (i.space as { type: string }).type === "sheet")).toBe(true);
  });
  it("a change over the 3D is one change of its store, when it can: the new stroke is there as the old one goes (Q0107)", async () => {
    const z = fake("z"), v = fake("v"), change = vi.fn(async (c: { add: unknown[] }) => c.add.map((_, i) => `new-${i}`));
    await v.add({ space: v3d, strokes: st } as never);
    const both = withViewInk(z, { ...v, change, saving: () => 2 });
    expect(await both.change!({ erase: ["v-1"], add: [{ space: v3d, strokes: st }, { space: sheet, strokes: st }, { space: v3d, strokes: st }] })).toEqual(["new-0", "z-1", "new-1"]);
    expect(change).toHaveBeenCalledTimes(1);
    expect(v.erase).not.toHaveBeenCalled();
    expect(both.saving!()).toBe(2);
  });
  it("a stroke kept flat over the 3D is known as flat, so moving it or undoing doesn't put it in 3D; a sheet's is never asked", () => {
    const flat = vi.fn(() => true), both = withViewInk(fake("z"), { ...fake("v"), flat });
    expect(both.flat!({ space: v3d } as never, "s")).toBe(true);
    expect(both.flat!({ space: sheet } as never, "s")).toBe(false);
    expect(flat).toHaveBeenCalledTimes(1);
  });
  it("the same array until marks change, words over the 3D are replaced, and with no 3D window nothing changes", async () => {
    const z = fake("z"), v = fake("v"), both = withViewInk(z, v);
    await both.add({ space: v3d, strokes: st }, { keep: true });
    expect(both.marks()).toBe(both.marks());
    expect(both.editsText!(both.marks()[0]!)).toBe(false);
    expect(both.describe!(v3d, [], undefined).text).toBe("v");
    expect(both.describe!(sheet, [], undefined).text).toBe("z");
    expect(withViewInk(z, undefined)).toBe(z);
    // Flat over the 3D is the 3D's store's to know, or Undo would put the stroke back into the model.
    const flat = withViewInk(z, { ...v, flat: () => true });
    expect([flat.flat!(both.marks()[0]!, "s"), flat.flat!({ ...both.marks()[0]!, space: sheet }, "s")]).toEqual([true, false]);
  });
  it("over the 3D ink is shown and kept as the 3D's store says, for the window asked about (Niulang 0269); a sheet's never asks it", () => {
    const onPart = [{ id: "s", points: [{ x: 9, y: 9 }] }] as never, kept = { space: v3d, stroke: onPart[0] };
    const shown = vi.fn(() => onPart), asKept = vi.fn(() => kept as never);
    const both = withViewInk(fake("z"), { ...fake("v"), shown, asKept });
    const over = { space: v3d, strokes: st } as never, sheets = { space: sheet, strokes: st } as never;
    expect(both.shown!(over, "view:1:lid")).toBe(onPart);
    expect(shown).toHaveBeenCalledWith(over, "view:1:lid");
    expect(both.asKept!(over, "s")).toBe(kept);
    expect([both.shown!(sheets), both.asKept!(sheets, "s")]).toEqual([st, undefined]);
    expect([shown.mock.calls.length, asKept.mock.calls.length]).toEqual([1, 1]);
  });
});
