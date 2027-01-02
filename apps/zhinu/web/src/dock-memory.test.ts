/** The dock layout kept per cell (batch 36 q2, D0520): what is saved and what comes back. */
import { describe, expect, it } from "vitest";
import { assemblyWindows, layoutToRestore, mergeDockLayouts, restorableLayout, savableLayout, savedBefore, saveLayoutPatch } from "./dock-memory.ts";

const leaf = (id: string, views: string[], activeView = views[0]) => ({ type: "leaf", data: { id, views, activeView }, size: 300 });
const panel = (id: string, contentComponent: string, params?: Record<string, unknown>) => ({ id, contentComponent, ...(params ? { params } : {}) });
const layout = {
  grid: {
    root: { type: "branch", data: [leaf("g1", ["explorer"]), { type: "branch", data: [leaf("g2", ["schematic-1"]), leaf("g3", ["board-x"])], size: 600 }, leaf("g4", ["sim-1"])], size: 800 },
    width: 1200,
    height: 800,
    orientation: "HORIZONTAL",
  },
  panels: {
    explorer: panel("explorer", "explorer"),
    "schematic-1": panel("schematic-1", "schematic", { cell: "a", viewOnly: true, pathAt: 123, path: "/" }),
    "board-x": panel("board-x", "board", { cell: "a", layersHidden: true }),
    "sim-1": panel("sim-1", "lab"),
  },
  activeGroup: "g4",
  popoutGroups: [{ data: {} }],
  floatingGroups: [{ data: {} }],
};

describe("savableLayout", () => {
  it("keeps the grid and windows, drops pop-outs, floating windows and passing parameters", () => {
    const s = savableLayout(layout)!;
    expect(Object.keys(s).sort()).toEqual(["activeGroup", "grid", "panels"]);
    expect((s["panels"] as Record<string, { params?: Record<string, unknown> }>)["schematic-1"]!.params).toEqual({ cell: "a", viewOnly: true, path: "/" });
    expect(savableLayout({ grid: {}, panels: { p: { id: "p", contentComponent: "x", params: { big: "x".repeat(70_000) } } } })).toBeUndefined();
    expect(savableLayout({ panels: {} })).toBeUndefined();
  });
});

describe("a layout window that showed the assembly (Q0099)", () => {
  const w = (id: string, cell?: string) => ({ id, ...(cell ? { params: { cell } } : {}) });
  it("is the 3D window now, where the cell has a breadboard and no PCB", () => {
    const windows = [w("schematic-1"), w("board"), w("board-x", "a"), w("board-y", "b")];
    expect(assemblyWindows(windows, "a", ["schematic", "breadboard"])).toEqual(["board", "board-x"]);
    expect(assemblyWindows(windows, "a", ["schematic", "breadboard", "layout"])).toEqual([]);
    expect(assemblyWindows(windows, "a", ["schematic", "assembly"])).toEqual([]);
    expect(assemblyWindows([...windows, w("view")], "a", ["breadboard"])).toEqual([]);
  });
  it("only in an arrangement saved before that: one saved now says so, and nothing else in it changes", () => {
    const old = { zhinu: { a: { at: "2026-12-13T10:00:00.000Z", layout: { grid: {} } } } };
    expect(savedBefore(old, "a")).toBe(true);
    expect(savedBefore(old, "b")).toBe(false);
    const now = mergeDockLayouts(old, saveLayoutPatch("a", { grid: {} }, "2026-12-27T10:00:00Z"));
    expect(savedBefore(now, "a")).toBe(false);
    expect(layoutToRestore(now, "a", new Set())).toEqual(layoutToRestore(old, "a", new Set()));
  });
});

describe("restorableLayout", () => {
  it("leaves out window kinds this page doesn't have, and their empty rows; keeps View only and Layers", () => {
    const r = restorableLayout(savableLayout(layout), new Set(["explorer", "schematic", "board"]))!;
    expect(Object.keys(r["panels"] as object).sort()).toEqual(["board-x", "explorer", "schematic-1"]);
    const root = (r["grid"] as { root: { data: { data: unknown }[] } }).root;
    expect(root.data).toHaveLength(2); // the lab window's column went with it
    expect(r["activeGroup"]).toBeUndefined(); // it was the lab's
    expect((r["panels"] as Record<string, { params: Record<string, unknown> }>)["schematic-1"]!.params["viewOnly"]).toBe(true);
    expect((r["panels"] as Record<string, { params: Record<string, unknown> }>)["board-x"]!.params["layersHidden"]).toBe(true);
  });
  it("gives up on nothing left or an odd shape", () => {
    expect(restorableLayout(layout, new Set(["chat"]))).toBeUndefined();
    expect(restorableLayout({ grid: { root: leaf("g", ["explorer"]) }, panels: layout.panels }, new Set(["explorer"]))).toBeUndefined();
    expect(restorableLayout("x", new Set(["explorer"]))).toBeUndefined();
    expect(restorableLayout({ grid: {}, panels: {} }, new Set(["explorer"]))).toBeUndefined();
  });
  it("keeps a window once, and picks a kept tab when the active one went", () => {
    const twice = { grid: { root: { type: "branch", data: [leaf("g1", ["sim-1", "schematic-1"], "sim-1"), leaf("g2", ["schematic-1"])] } }, panels: layout.panels };
    const r = restorableLayout(twice, new Set(["schematic"]))!;
    const kids = (r["grid"] as { root: { data: { data: { views: string[]; activeView: string } }[] } }).root.data;
    expect(kids).toHaveLength(1);
    expect(kids[0]!.data).toMatchObject({ views: ["schematic-1"], activeView: "schematic-1" });
  });
});

describe("windows as tabs of one another (D0595)", () => {
  const known = new Set(["explorer", "schematic", "board", "chat"]);
  const mixed = {
    grid: { root: { type: "branch", data: [leaf("g1", ["explorer"]), leaf("g2", ["schematic-1", "chat", "board-x"], "chat")], size: 800 }, width: 1200, height: 800, orientation: "HORIZONTAL" },
    panels: { ...layout.panels, chat: { ...panel("chat", "chat", { hand: true }), title: "Chat" } },
    activeGroup: "g2",
  };
  it("come back as they were: which are together, their order and the one in front", () => {
    const back = restorableLayout(savableLayout(mixed), known)!;
    const kids = (back["grid"] as { root: { data: { data: { views: string[]; activeView: string } }[] } }).root.data;
    expect(kids.map((k) => k.data.views)).toEqual([["explorer"], ["schematic-1", "chat", "board-x"]]);
    expect(kids[1]!.data.activeView).toBe("chat");
    expect((back["panels"] as Record<string, { params?: unknown }>)["chat"]!.params).toEqual({ hand: true });
  });
  it("an arrangement saved before it, one view a window, comes back the same", () => {
    const back = restorableLayout(savableLayout(layout), new Set([...known, "lab"]))!;
    expect(JSON.stringify(back["grid"])).toBe(JSON.stringify(savableLayout(layout)!["grid"]));
  });
});

describe("restorableLayout on garbage (review, chain C)", () => {
  const known = new Set(["explorer", "schematic", "board", "lab"]);
  it("leaves out what `allowed` refuses (an add-on that is off)", () => {
    const r = restorableLayout(savableLayout(layout), known, (id) => id !== "sim-1")!;
    expect(Object.keys(r["panels"] as object).sort()).toEqual(["board-x", "explorer", "schematic-1"]);
  });
  it("restores nothing with odd sizes, a window id twice or prototype names", () => {
    const withSize = (size: unknown) => ({ ...layout, grid: { ...layout.grid, root: { type: "branch", data: [{ ...leaf("g1", ["explorer"]), size }, leaf("g2", ["schematic-1"])] } } });
    expect(restorableLayout(withSize(300), known)).toBeDefined();
    for (const bad of [-5, 1e300, "300", null]) expect(restorableLayout(withSize(bad), known)).toBeUndefined();
    expect(restorableLayout({ ...layout, grid: { ...layout.grid, width: -1 } }, known)).toBeUndefined();
    const twice = { grid: { root: { type: "branch", data: [leaf("g1", ["explorer"]), leaf("g1", ["schematic-1"])] } }, panels: layout.panels };
    expect(restorableLayout(twice, known)).toBeUndefined();
    const proto = { grid: { root: { type: "branch", data: [leaf("g1", ["constructor", "__proto__", "explorer"])] } }, panels: layout.panels };
    expect(Object.keys(restorableLayout(proto, known)!["panels"] as object)).toEqual(["explorer"]);
  });
  it("finds nothing in prefs of the wrong shape", () => {
    for (const all of ["x", 5, { zhinu: "x" }, { zhinu: { a: 7 } }, { zhinu: { a: { at: "2026-12-13T10:00:00Z", layout: "x" } } }]) expect(layoutToRestore(all as never, "a", known)).toBeUndefined();
  });
});

describe("mergeDockLayouts", () => {
  it("merges per cell as the server does", () => {
    const a = mergeDockLayouts(undefined, saveLayoutPatch("a", { grid: {} }, "2026-12-13T10:00:00Z"));
    const ab = mergeDockLayouts(a, saveLayoutPatch("b", { grid: {} }, "2026-12-13T11:00:00Z"));
    expect(Object.keys(ab["zhinu"]!).sort()).toEqual(["a", "b"]);
    expect(mergeDockLayouts(ab, { zhinu: { a: null } })["zhinu"]).toEqual({ b: { at: "2026-12-13T11:00:00.000Z", layout: { grid: {}, layoutIsPcb: true } } });
    expect(mergeDockLayouts(ab, { zhinu: { a: { at: "nope", layout: { grid: {} } } } })).toBe(ab); // a bad patch changes nothing
  });
});
