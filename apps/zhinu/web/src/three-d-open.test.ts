import { describe, expect, it } from "vitest";
import { isNiulangWindow, planThreeD, type ThreeDParams } from "./three-d-open.ts";

const dock = (open: Record<string, ThreeDParams>) => ({ getPanel: (id: string) => (id in open ? { id, params: open[id] } : undefined) }) as never;

describe("which 3D window answers", () => {
  it("opens one that follows the open cell, and brings it forward the next time", () => {
    expect(planThreeD(dock({}), {}, "a", 1)).toEqual({ add: "view", params: {} });
    expect(planThreeD(dock({ view: {} }), {}, "a", 1)).toEqual({ show: "view" });
    expect(planThreeD(dock({ view: {} }), { cell: "a" }, "a", 1)).toEqual({ show: "view" });
  });
  it("another cell gets a window of its own, never the one following the open cell", () => {
    expect(planThreeD(dock({ view: {} }), { cell: "b" }, "a", 1)).toEqual({ add: "view:1", params: { cell: "b" } });
    expect(planThreeD(dock({ view: {}, "view:1": { cell: "b" } }), { cell: "b" }, "a", 1)).toEqual({ show: "view:1" });
  });
  it("asked for the open cell with only a window kept on another one, opens one more", () => {
    expect(planThreeD(dock({ view: { cell: "b" } }), {}, "a", 1)).toEqual({ add: "view:1", params: {} });
    expect(planThreeD(dock({ view: { cell: "a" } }), {}, "a", 1)).toEqual({ show: "view" });
  });
  it("an empty one starts with its search; four are all there are", () => {
    expect(planThreeD(dock({}), { another: true }, "a", 7)).toEqual({ add: "view", params: { cell: "", searchFirst: 7 } });
    const four = dock({ view: {}, "view:1": { cell: "b" }, "view:2": { cell: "c" }, "view:3": { cell: "d" } });
    expect(planThreeD(four, { another: true }, "a", 1)).toEqual({ full: true });
    expect(planThreeD(four, { cell: "e" }, "a", 1, () => true)).toEqual({ full: true });
    expect(planThreeD(four, {}, "a", 1)).toEqual({ show: "view" });
  });
  it("a link takes the window that is on a cell of its own, unless something is half done there", () => {
    const two = dock({ view: {}, "view:1": { cell: "b", view: "breadboard", viewOf: "b" } });
    expect(planThreeD(two, { cell: "c" }, "a", 5)).toEqual({ show: "view:1", params: { cell: "c", view: undefined, viewOf: undefined, searchFirst: undefined, asked: 5 } });
    expect(planThreeD(two, { cell: "c" }, "a", 5, (id) => id === "view:1")).toEqual({ add: "view:2", params: { cell: "c" } });
    expect(planThreeD(dock({ view: { cell: "b" }, "view:1": { cell: "", searchFirst: 2 } }), { cell: "c" }, "a", 5)).toMatchObject({ show: "view:1", params: { cell: "c" } });
    expect(planThreeD(two, { another: true }, "a", 5)).toEqual({ add: "view:2", params: { cell: "", searchFirst: 5 } });
  });
  it("the whole assembly where the window has the breadboard alone (Q0099)", () => {
    const alone = { view: "breadboard", viewOf: "a", asked: 1 } as const;
    expect(planThreeD(dock({ view: alone }), { cell: "a", view: "assembly" }, "a", 5)).toEqual({ show: "view", params: { view: undefined, viewOf: undefined, asked: 5 } });
    expect(planThreeD(dock({ view: {}, "view:1": { ...alone, cell: "b" } }), { cell: "b", view: "assembly" }, "a", 5)).toEqual({ show: "view:1", params: { cell: "b", view: undefined, viewOf: undefined, asked: 5 } });
    expect(planThreeD(dock({}), { cell: "a", view: "breadboard" }, "a", 5)).toEqual({ add: "view", params: { view: "breadboard", viewOf: "a", asked: 5 } });
  });
  it("which windows go with the add-on", () => {
    expect(["view", "view:2", "sketch:x", "drawing:x", "nl-library", "schematic-1", "board", "library"].map((x) => isNiulangWindow(x))).toEqual([true, true, true, true, true, false, false, false]);
  });
});
