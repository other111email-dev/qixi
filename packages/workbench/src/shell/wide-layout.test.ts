import { describe, expect, it } from "vitest";
import { backToWide, type LayoutJson } from "./wide-layout.ts";

const leaf = (id: string, views: string[], activeView = views[0]!) => ({ type: "leaf" as const, data: { id, views, activeView }, size: 100 });
const was = (): LayoutJson => ({
  grid: { root: { type: "branch", data: [leaf("g1", ["explorer"]), { type: "branch", data: [leaf("g2", ["schematic-1"]), leaf("g3", ["board"])] }, leaf("g4", ["chat"])] }, width: 1200 },
  panels: { explorer: {}, "schematic-1": { params: { cell: "a" } }, board: {}, chat: {} },
  activeGroup: "g2",
});
const now = (...ids: string[]): LayoutJson => ({ grid: { root: { type: "branch", data: [leaf("g2", ids)] } }, panels: Object.fromEntries(ids.map((id) => [id, { id }])), activeGroup: "g2" });

describe("back from a phone's width to the windows side by side (Q0126)", () => {
  it("the same windows: the arrangement as it was, each window as it is now", () => {
    const all = ["explorer", "schematic-1", "board", "chat"], back = backToWide(was(), now(...all))!;
    expect(back.grid).toEqual(was().grid);
    expect(back.panels["schematic-1"]).toEqual({ id: "schematic-1" });
  });
  it("a window closed meanwhile stays closed, its place goes; one opened meanwhile is in the window in front", () => {
    const back = backToWide(was(), now("schematic-1", "chat", "library"))!;
    expect(back.grid.root).toEqual({ type: "branch", data: [{ type: "branch", data: [leaf("g2", ["schematic-1", "library"], "library")] }, leaf("g4", ["chat"])] });
    expect(Object.keys(back.panels).sort()).toEqual(["chat", "library", "schematic-1"]);
  });
  it("the chat and the files, at the sides on a phone, come back where they were", () => {
    const back = backToWide(was(), now("schematic-1", "board"), ["chat", "explorer", "never-there"])!;
    expect(back.grid).toEqual(was().grid);
    expect(back.panels["chat"]).toEqual({});
  });
  it("nothing of it left: undefined", () => {
    expect(backToWide(was(), now("library"))).toBeUndefined();
  });
});
