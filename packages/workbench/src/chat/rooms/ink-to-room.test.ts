/** Draw's pictures go to the room that is open (Qixi Q0575). */
import type { ChatAttachment } from "@zhinu/core";
import { expect, test } from "vitest";
import { createChatStore } from "../chat-store.ts";
import { drawToChat, inkForRoom, type RoomInk, roomInk, withWords } from "./ink-to-room.ts";

const ink: ChatAttachment = { title: "Ink on Schematic", text: "long words for a model", image: { mediaType: "image/png", data: btoa("x") }, anchors: [], overlays: ["ov-12345678"] };

test("a room's box gets the picture and where it was drawn, not the words for a model", () => {
  const r = inkForRoom([ink]);
  expect([r.files.map((f) => [f.name, f.type, f.size]), r.words]).toEqual([[["drawing-12345678.png", "image/png", 1]], "Drawn on Schematic"]);
});
test("the words go behind what is typed, once, and never past the limit", () => {
  expect(withWords("", "Drawn on A", 99)).toBe("Drawn on A");
  expect(withWords("look", "Drawn on A", 99)).toBe("look\nDrawn on A");
  expect(withWords("look\nDrawn on A", "Drawn on A", 99)).toBe("look\nDrawn on A");
  expect(withWords("look", "Drawn on A", 8)).toBe("look\nDra");
});
test("the open room, else the own chat; one that isn't shown yet gets it later; a refusal is said", () => {
  const store = createChatStore(), own: string[] = [], got: RoomInk[] = [];
  let fronts = 0;
  const to = drawToChat(store, { attachInk: (l) => void own.push(l[0]!.title!) }, () => void fronts++);
  to.attachInk!([ink]);
  store.goTo({ room: { id: "r9" }, side: "shared" });
  expect(to.attachInk!([ink])).toBe(true);
  expect([own.length, got.length, fronts]).toEqual([1, 0, 1]);
  const off = roomInk.taker("r9", (i) => (got.push(i), false));
  expect(got).toHaveLength(1);
  expect(to.attachInk!([ink])).toBe(false);
  off();
  store.goTo({ room: { id: "tasks" } });
  to.attachInk!([ink]);
  expect([own.length, store.place.room]).toEqual([2, undefined]);
});
test("a drawing with no picture doesn't go to a room, and is handed back; the others go", () => {
  const store = createChatStore(), got: RoomInk[] = [], { image: _, ...bare } = { ...ink, title: "Ink across 2 places", overlays: ["across-1"] };
  let fronts = 0;
  const to = drawToChat(store, { attachInk: () => undefined }, () => void fronts++);
  expect(to.attachInk!([bare])).toBeUndefined(); // the own chat reads words
  store.goTo({ room: { id: "r8" }, side: "shared" });
  const off = roomInk.taker("r8", (i) => (got.push(i), true));
  expect(to.attachInk!([bare])).toEqual([bare]);
  expect([got.length, fronts]).toEqual([0, 0]);
  expect(to.attachInk!([ink, bare])).toEqual([bare]);
  expect(got.map((g) => [g.files.length, g.words])).toEqual([[1, "Drawn on Schematic"]]);
  off();
});
