/** The shared whiteboard core on an in-memory store (batch 9, D0228): boards, shapes, notes, blocks from drawings, provenance. */
import type { Stroke } from "@zhinu/core";
import { describe, expect, it } from "vitest";
import { freeName, memoryWhiteboards, whiteboardEditor } from "./editor.ts";

const ben = { kind: "human" as const, id: "Ben" };
const loop: Stroke = { id: "s1", points: [{ x: 10, y: 10 }, { x: 40, y: 10 }, { x: 40, y: 30 }, { x: 10, y: 30 }, { x: 10, y: 10 }], width: 0.5, color: "red", tool: "pen" };

describe("whiteboard editor over a WhiteboardStore", () => {
  it("makes, names, renames and removes whiteboards", async () => {
    const store = memoryWhiteboards();
    const ed = whiteboardEditor(store, ben);
    const a = await ed.create();
    const b = await ed.create();
    expect((await store.list()).map((x) => x.name)).toEqual(["Whiteboard 1", "Whiteboard 2"]);
    await ed.rename(a, "  Fit ideas ");
    expect((await store.get(a)).name).toBe("Fit ideas");
    await ed.remove(b);
    expect((await store.list()).map((x) => x.id)).toEqual([a]);
    expect(freeName(["Whiteboard 1", "whiteboard 2"])).toBe("Whiteboard 3");
    // Names the knowledge base keeps in the same file as "Whiteboard N" (trimmed, leading dots dropped) are taken too.
    expect(freeName([" Whiteboard 1 ", ".Whiteboard 2", "whiteboard 3"])).toBe("Whiteboard 4");
  });

  it("the same new note sent twice (the first answer never came) is one note", async () => {
    const store = memoryWhiteboards(), ed = whiteboardEditor(store, ben);
    const id = await ed.create("Lid");
    const note = { id: "n1", kind: "sticky" as const, at: { x: 1, y: 2 }, text: "Too thin", w: 40, h: 30, color: "yellow" as const, strokes: [], source: "typed" as const, by: ben };
    await ed.put(id, [note]);
    await ed.put(id, [note]);
    expect((await store.get(id)).shapes).toHaveLength(1);
  });

  it("puts notes, moves and removes shapes, each saved whole with who made it", async () => {
    const store = memoryWhiteboards();
    let saves = 0;
    store.subscribe!(() => saves++);
    const ed = whiteboardEditor(store, ben);
    const id = await ed.create("Lid");
    const note = await ed.note(id, { x: 5, y: 5 }, "M3 standoffs here?");
    let b = await store.get(id);
    expect(b.shapes).toHaveLength(1);
    expect(b.shapes[0]).toMatchObject({ id: note, kind: "sticky", text: "M3 standoffs here?", by: ben });
    await ed.move(id, [note], 10, -2);
    b = await store.get(id);
    expect(b.shapes[0]).toMatchObject({ at: { x: 15, y: 3 } });
    await ed.put(id, [{ ...(b.shapes[0] as Extract<(typeof b.shapes)[number], { kind: "sticky" }>), text: "M2.5" }]);
    expect((await store.get(id)).shapes[0]).toMatchObject({ text: "M2.5" });
    await ed.removeShapes(id, [note]);
    expect((await store.get(id)).shapes).toEqual([]);
    expect(saves).toBe(5); // create, note, move, put, remove
  });

  it("turns a drawing into a block in its box, in one save, and keeps the pen strokes' authors", async () => {
    const store = memoryWhiteboards();
    const ed = whiteboardEditor(store, ben);
    const id = await ed.create();
    await ed.addStrokes(id, [loop, { ...loop, id: "s2", by: { kind: "agent", model: "m" } }]);
    let b = await store.get(id);
    expect(b.strokes.map((s) => s.by?.kind)).toEqual(["human", "agent"]);
    const block = await ed.makeBlock(id, "s1", "Board");
    b = await store.get(id);
    expect(b.strokes.map((s) => s.id)).toEqual(["s2"]);
    const made = b.shapes.find((s) => s.id === block)!;
    expect(made).toMatchObject({ kind: "block", label: "Board", source: "drawn", strokes: ["s1"], by: ben });
    if (made.kind !== "block") throw new Error("not a block");
    expect(made.box.x).toBeLessThanOrEqual(10);
    expect(made.box.x + made.box.w).toBeGreaterThanOrEqual(40);
    await ed.eraseStrokes(id, ["s2"]);
    expect((await store.get(id)).strokes).toEqual([]);
    await expect(ed.makeBlock(id, "nope", "x")).rejects.toThrow(/No drawing/);
  });
});
