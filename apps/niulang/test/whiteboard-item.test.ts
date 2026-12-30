/** A whiteboard change stays with the cell it was asked for in, also when the window moves to another before it is done (batch 47 item 7). */
import { whiteboardEditor } from "@qixi/workbench";
import type { KbWhiteboard } from "@zhinu/core";
import { expect, it } from "vitest";
import { type KbCall, kbWhiteboardStore } from "../src/stores.ts";

/** Two copied cells: their whiteboards have the same id. */
const setUp = () => {
  const kept: Record<string, KbWhiteboard> = { x: { id: "w", name: "X's", strokes: [], shapes: [] }, y: { id: "w", name: "Y's", strokes: [], shapes: [] } };
  let wait: Promise<void> | undefined;
  const call = (async (m: string, p: { id?: string; item: string; whiteboard?: KbWhiteboard }) => {
    if (m === "kb.whiteboard.get") {
      const w = wait;
      wait = undefined;
      await w;
      return { whiteboard: structuredClone(kept[p.item]) };
    }
    if (m === "kb.whiteboard.put") kept[p.item] = structuredClone(p.whiteboard!);
    return {};
  }) as unknown as KbCall;
  const store = kbWhiteboardStore(call, "x");
  return { kept, store, ed: whiteboardEditor(store, { kind: "human", id: "Ben" }), hold: () => { let go!: () => void; wait = new Promise((r) => (go = r)); return go; } };
};
const texts = (w: KbWhiteboard | undefined) => w?.shapes.map((s) => (s.kind === "sticky" ? s.text : ""));

it("the cell is switched before the whiteboard is read: the note is X's, and Y's stays as it was", async () => {
  const { kept, store, ed, hold } = setUp(), go = hold();
  const first = ed.note("w", { x: 0, y: 0 }, "for X"), second = ed.note("w", { x: 9, y: 9 }, "for X too");
  store.setItem("y");
  // Y's own change doesn't wait for X's.
  await ed.note("w", { x: 0, y: 0 }, "for Y");
  expect(texts(kept.y)).toEqual(["for Y"]);
  go();
  await Promise.all([first, second]);
  expect([kept.x!.name, texts(kept.x)]).toEqual(["X's", ["for X", "for X too"]]);
  expect([kept.y!.name, texts(kept.y)]).toEqual(["Y's", ["for Y"]]);
});
