import { expect, it } from "vitest";
import { isClear, talkWindowOf } from "./clear-talk.ts";

it("see-through only where every window seen was chosen; one that isn't in the list counts as other", () => {
  expect(["schematic", "board", "view", "nl-library", "explorer", "account", "pdf"].map(talkWindowOf)).toEqual(["schematic", "layout", "3d", "library", "files", "other", "other"]);
  expect([isClear(["schematic"], ["schematic"]), isClear(["schematic"], ["schematic", "library"]), isClear(["schematic", "library"], ["schematic", "library"]), isClear([], ["schematic"]), isClear(["other"], [])]).toEqual([true, false, true, false, false]);
});
