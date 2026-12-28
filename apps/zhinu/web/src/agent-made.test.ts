import { expect, it } from "vitest";
import { openedSince, withMade, without } from "./agent-made.ts";

it("one entry per cell, gone once it is opened after it was made, in either app", () => {
  const at = Date.parse("2026-12-27T20:00:00Z"), a = { cell: "a", title: "A", at }, b = { cell: "b", title: "B", at };
  const list = withMade(withMade(withMade([], a), b), { ...a, title: "A2" });
  expect(list.map((m) => m.title)).toEqual(["B", "A2"]);
  expect(without(list, ["c"])).toBe(list);
  expect(without(list, ["b"]).map((m) => m.cell)).toEqual(["a"]);
  expect(openedSince(list, undefined, { zhinu: [{ id: "a", at: "2026-12-27T19:00:00Z" }] })).toBe(list); // before it was made
  expect(openedSince(list, "b", undefined).map((m) => m.cell)).toEqual(["a"]);
  expect(openedSince(list, undefined, { niulang: [{ id: "a", at: "2026-12-27T20:01:00Z" }] }).map((m) => m.cell)).toEqual(["b"]);
});
