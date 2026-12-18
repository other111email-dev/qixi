/** Minimum widths and folding to a tab (batch 36 M, Q0034): the decision on plain trees. */
import { describe, expect, it } from "vitest";
import { canUnfold, type FitLeaf, type FitNode, fitTree, insertBeside, minWidth, nextFold, placeOf, standingFolds } from "./window-fit.ts";

const leaf = (group: string, min: number, width: number): FitLeaf => ({ group, min, width });
const row = (...kids: FitNode[]): FitNode => ({ row: true, kids });
const col = (...kids: FitNode[]): FitNode => ({ row: false, kids });

/** later.md M's case: Files, Schematic, Chat, Lab, Plot side by side. */
const five = () => row(leaf("files", 180, 90), leaf("sch", 320, 400), leaf("chat", 240, 90), leaf("lab", 260, 300), leaf("plot", 260, 300));

describe("window fit", () => {
  it("adds minimums side by side (with gaps) and takes the widest stacked", () => {
    expect(minWidth(five(), 10)).toBe(180 + 320 + 240 + 260 + 260 + 40);
    expect(minWidth(row(leaf("a", 200, 0), col(leaf("b", 300, 0), leaf("c", 250, 0))), 10)).toBe(510);
  });

  it("folds nothing when every window has room", () => {
    expect(nextFold(five(), 1920, 10)).toBeUndefined();
  });

  it("folds the narrowest into its left neighbour when they don't fit", () => {
    // Files and Chat are both 90 px: the smaller minimum (Files) goes first, into its right neighbour (nothing on its left).
    expect(nextFold(five(), 1280, 10)).toEqual({ group: "files", into: "sch", after: false });
    // With Files folded, Chat is the narrowest: into the schematic on its left.
    const after = row(leaf("sch", 320, 400), leaf("chat", 240, 90), leaf("lab", 260, 300), leaf("plot", 260, 300));
    expect(nextFold(after, 1000, 10)).toEqual({ group: "chat", into: "sch", after: true });
  });

  it("folds sideways out of a column, never into the window above", () => {
    const t = row(leaf("a", 300, 500), col(leaf("b", 300, 200), leaf("c", 200, 200)));
    // The column's widest (b) makes it too wide; it folds into a on its left, not into c below it.
    expect(nextFold(t, 500, 10)).toEqual({ group: "b", into: "a", after: true });
  });

  it("can't help a single window or a column", () => {
    expect(nextFold(row(leaf("a", 400, 300)), 300, 10)).toBeUndefined();
    expect(nextFold(col(leaf("a", 400, 300), leaf("b", 400, 300)), 300, 10)).toBeUndefined();
  });

  it("reads dockview's grid: each level turned the other way from the root", () => {
    const t = fitTree(
      { orientation: "HORIZONTAL", root: { type: "branch", data: [{ type: "leaf", data: { id: "1" } }, { type: "branch", data: [{ type: "leaf", data: { id: "2" } }, { type: "leaf", data: { id: "3" } }] }] } },
      (id) => ({ min: Number(id) * 100, width: 50 }),
    );
    expect(t).toEqual(row(leaf("1", 100, 50), col(leaf("2", 200, 50), leaf("3", 300, 50))));
  });

  // Batch 37 s6: unfolding and heights.
  it("folds, then unfolds to the same place when room comes back", () => {
    const t = five();
    const f = nextFold(t, 1280, 10)!;
    // Where it was, taken before it folds: before the schematic (its only neighbour).
    const place = placeOf(t, f.group, "width");
    expect(place).toEqual({ beside: "sch", side: "left" });
    const after = row(leaf("sch", 320, 400), leaf("chat", 240, 90), leaf("lab", 260, 300), leaf("plot", 260, 300));
    // The same windows on the heights tree (side by side there: a column), no height minimum in this case.
    const trees = (w: FitNode) => ({ width: w, height: col(...(w as { kids: FitNode[] }).kids.map((k) => ({ ...(k as { group: string; width: number }), min: 0 }))) });
    const min = { width: 180, height: 0 };
    // Still 1280 px: no room to come back.
    expect(canUnfold(trees(after), { width: 1280, height: 800 }, place!.beside, place!.side, min, 10)).toBe(false);
    // Plot closed: room again, and it goes back where it was, on the schematic's left.
    const closed = row(leaf("sch", 320, 400), leaf("chat", 240, 90), leaf("lab", 260, 300));
    expect(canUnfold(trees(closed), { width: 1280, height: 800 }, place!.beside, place!.side, min, 10)).toBe(true);
    expect(insertBeside(closed, place!.beside, leaf("files", 180, 0), place!.side, "width")).toEqual(
      row(leaf("files", 180, 0), leaf("sch", 320, 400), leaf("chat", 240, 90), leaf("lab", 260, 300)),
    );
    // Or the app window widened: the same.
    expect(canUnfold(trees(after), { width: 1920, height: 800 }, place!.beside, place!.side, min, 10)).toBe(true);
  });

  it("puts a window back into its column when its old neighbour was above it", () => {
    const t = row(leaf("a", 300, 500), col(leaf("b", 300, 200), leaf("c", 200, 200)));
    expect(placeOf(t, "c", "width")).toEqual({ beside: "b", side: "bottom" });
    const without = row(leaf("a", 300, 500), leaf("b", 300, 200));
    expect(insertBeside(without, "b", leaf("c", 200, 0), "bottom", "width")).toEqual(row(leaf("a", 300, 500), col(leaf("b", 300, 200), leaf("c", 200, 0))));
    // A side across a column splits the window, as dockview does.
    expect(insertBeside(t, "b", leaf("d", 100, 0), "right", "width")).toEqual(row(leaf("a", 300, 500), col(row(leaf("b", 300, 200), leaf("d", 100, 0)), leaf("c", 200, 200))));
  });

  it("a person's tab never unfolds; a fold the person changed is forgotten", () => {
    const fold = { panels: ["files"], host: "g-sch", places: [{ beside: "g-sch", side: "left" as const }] };
    const views: Record<string, string[]> = { "g-sch": ["sch", "files"], "g-lab": ["lab", "plot"] };
    const open = (id: string) => Object.values(views).flat().includes(id);
    // The app's fold stands; the person's own tab (plot in lab's window) was never one, so it is never unfolded.
    expect(standingFolds([fold], (g) => views[g], open)).toEqual([fold]);
    // The person dragged the folded tab into another window: theirs now.
    expect(standingFolds([fold], (g) => ({ "g-sch": ["sch"], "g-lab": ["lab", "plot", "files"] })[g], (id) => id !== "x")).toEqual([]);
    // The folded view closed: nothing to unfold.
    expect(standingFolds([fold], (g) => ({ "g-sch": ["sch"] })[g], (id) => id === "sch")).toEqual([]);
    // The schematic closed: Files has the window to itself, a window again.
    expect(standingFolds([fold], (g) => ({ "g-sch": ["files"] })[g], (id) => id === "files")).toEqual([]);
    // The host window gone (popped out, floated, closed).
    expect(standingFolds([fold], () => undefined, () => true)).toEqual([]);
  });

  it("minimum heights: windows stacked top to bottom fold the lowest into the one above", () => {
    const grid = {
      orientation: "HORIZONTAL",
      root: { type: "branch" as const, data: [
        { type: "leaf" as const, data: { id: "sch" } },
        { type: "branch" as const, data: [{ type: "leaf" as const, data: { id: "lab" } }, { type: "leaf" as const, data: { id: "plot" } }, { type: "leaf" as const, data: { id: "faults" } }] },
      ] },
    };
    const heights: Record<string, number> = { sch: 800, lab: 300, plot: 300, faults: 180 };
    const h = fitTree(grid, (id) => ({ min: 170, width: heights[id]! }), "height");
    // On the heights tree the stacked windows are the row.
    expect(h).toEqual(col(leaf("sch", 170, 800), row(leaf("lab", 170, 300), leaf("plot", 170, 300), leaf("faults", 170, 180))));
    expect(minWidth(h, 0)).toBe(510);
    expect(nextFold(h, 800, 0)).toBeUndefined();
    // 480 px high: the lowest (faults) folds into plot above it.
    const f = nextFold(h, 480, 0)!;
    expect(f).toEqual({ group: "faults", into: "plot", after: true });
    expect(placeOf(h, "faults", "height")).toEqual({ beside: "plot", side: "bottom" });
    // Taller again: it fits back below plot; a width that's too narrow for it still keeps it folded.
    const back = col(leaf("sch", 170, 800), row(leaf("lab", 170, 300), leaf("plot", 170, 300)));
    const w = fitTree(grid, () => ({ min: 300, width: 400 }), "width");
    expect(canUnfold({ width: w, height: back }, { width: 1280, height: 800 }, "plot", "bottom", { width: 300, height: 170 }, 0)).toBe(true);
    expect(canUnfold({ width: w, height: back }, { width: 1280, height: 480 }, "plot", "bottom", { width: 300, height: 170 }, 0)).toBe(false);
    expect(canUnfold({ width: w, height: back }, { width: 500, height: 800 }, "plot", "bottom", { width: 300, height: 170 }, 0)).toBe(false);
  });
});
