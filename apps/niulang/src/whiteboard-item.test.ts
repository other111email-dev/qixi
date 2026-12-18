/** The cell Niulang's whiteboard window shows while a cell opens (batch 36 f2: never "Open a cell…" then). */
import { describe, expect, it } from "vitest";
import { whiteboardItem } from "./stores.ts";

const items = [{ id: "box" }, { id: "lid" }];

describe("whiteboardItem", () => {
  it("is the cell asked for as soon as it is a known cell, before its 3D model has opened", () => {
    expect(whiteboardItem({ selected: "box", items, model: undefined, opening: { state: "opening" } })).toEqual({ item: "box", opening: false });
    expect(whiteboardItem({ selected: "lid", items, model: { id: "box" } })).toEqual({ item: "lid", opening: false });
  });
  it("is still opening while the cell list hasn't arrived; nothing open is no cell", () => {
    expect(whiteboardItem({ selected: "box", items: [], model: undefined })).toEqual({ item: undefined, opening: true });
    expect(whiteboardItem({ selected: undefined, items, model: undefined })).toEqual({ item: undefined, opening: false });
  });
  it("a cell that is gone or failed to open isn't loading forever", () => {
    expect(whiteboardItem({ selected: "gone", items, model: undefined, opening: { state: "missing" } }).opening).toBe(false);
    expect(whiteboardItem({ selected: "gone", items: [], model: undefined, opening: { state: "failed" } }).opening).toBe(false);
  });
});
