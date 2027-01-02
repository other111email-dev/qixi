/** Any window may be a tab of any other (Zhinü D0595): the one rule for a drop, and what agents are told. */
import { describe, expect, it } from "vitest";
import { dropCounts, dropOverlay, tabsTogether, type WindowDrop } from "./window-tabs.ts";

const alone = { group: "a", panel: "chat" }, other = { group: "b", tabs: ["x"], over: "x" };
const drop = (d: Partial<WindowDrop>) => dropCounts({ kind: "tab", position: "center", from: alone, to: other, ...d });

describe("where a window may be dropped", () => {
  it("on any other window: its tab, its bar, its middle and its edges", () => {
    for (const kind of ["tab", "header_space", "content", "edge"] as const) for (const panel of ["chat", "file:a.txt", "table:x", "schematic-2", "view"]) {
      expect(drop({ kind, from: { group: "a", panel } }), `${panel} on ${kind}`).toBe(true);
    }
    for (const position of ["left", "right", "top", "bottom"] as const) expect(drop({ kind: "content", position })).toBe(true);
  });
  it("a window with all its tabs: after the last tab there, and only that is lit", () => {
    const from = { group: "a", panel: null }, to = { group: "b", tabs: ["x", "y"] };
    for (const kind of ["header_space", "content", "edge"] as const) expect(drop({ kind, from, to }), kind).toBe(true);
    expect(drop({ from, to: { ...to, over: "y" }, position: "right" })).toBe(true);
    expect(drop({ from, to: { ...to, over: "y" }, position: "left" })).toBe(false);
    expect(drop({ from, to: { ...to, over: "x" }, position: "right" })).toBe(false);
  });
  it("in its own window: an edge, or its tabs in another order; not where it is already", () => {
    const to = { group: "a", tabs: ["chat"] }, three = { group: "a", tabs: ["files", "chat", "view"] };
    for (const kind of ["tab", "header_space", "content"] as const) expect(drop({ kind, to }), kind).toBe(false);
    expect(drop({ kind: "content", position: "right", to })).toBe(false);
    expect(drop({ kind: "header_space", to: three })).toBe(true);
    expect(drop({ kind: "header_space", from: { group: "a", panel: "view" }, to: three })).toBe(false);
    const at = (over: string, position: "left" | "right") => drop({ to: { ...three, over }, position });
    expect([at("files", "left"), at("files", "right"), at("chat", "left"), at("chat", "right"), at("view", "left"), at("view", "right")]).toEqual([true, false, false, false, false, true]);
    expect(drop({ kind: "content", to: three })).toBe(false);
    expect(drop({ kind: "content", position: "right", to: three })).toBe(true);
    // The window with all its tabs, on its own bar.
    expect(drop({ kind: "header_space", from: { group: "a", panel: null }, to: three })).toBe(false);
  });
  it("leaves alone what is not a window of this page", () => {
    expect(drop({ from: undefined })).toBe(true);
    expect(drop({ to: undefined, kind: "edge" })).toBe(true);
  });
  it("lights half a tab, and leaves the other places as they are", () => {
    expect(dropOverlay({ location: "tab" })?.size).toEqual({ type: "percentage", value: 50 });
    for (const location of ["header_space", "content", "edge"]) expect(dropOverlay({ location })).toBeUndefined();
  });
});

describe("what an agent is told", () => {
  it("names the tabs of one window, the one in front first; a window of one view is not in it", () => {
    const p = (id: string, title?: string) => ({ id, title });
    expect(tabsTogether([
      { panels: [p("explorer", "Files")], activePanel: p("explorer") },
      { panels: [p("schematic-1", "Schematic"), p("chat", "Chat"), p("view")], activePanel: p("chat") },
    ])).toEqual([["Chat", "Schematic", "view"]]);
  });
});
