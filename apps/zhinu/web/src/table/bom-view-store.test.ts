/** The window's state (Qixi Q0115): Undo goes back to before the agent's first set-up, Keep hands over what is to be kept. */
import { expect, it } from "vitest";
import { bomViews } from "./bom-view-store.ts";

it("two set-ups, then Undo: what the person had", () => {
  bomViews.set("a", { all: true, find: "x", columns: ["refs"] });
  bomViews.setUp("a", { view: "list", build: { s: 1 }, columns: [], note: "one" }, "m");
  bomViews.setUp("a", { view: "tree", variant: "all", onlyDifferences: true, note: "two" }, "m");
  expect(bomViews.get("a")).toMatchObject({ view: "tree", all: true, diff: true, find: "", ai: { note: "two" } });
  expect(bomViews.get("a").build).toBeUndefined();
  bomViews.undo("a");
  expect(bomViews.get("a")).toMatchObject({ view: "tree", all: true, diff: false, find: "x", columns: ["refs"] });
  expect(bomViews.get("a").ai).toBeUndefined();
});

it("Keep: the view stays, and its numbers and columns are handed over", () => {
  bomViews.setUp("b", { view: "list", build: { s: 3 }, columns: [], closed: ["Boards"], note: "n" }, "m");
  expect(bomViews.keep("b")).toEqual({ build: { s: 3 }, columns: [] });
  expect(bomViews.get("b")).toMatchObject({ view: "list" });
  expect(bomViews.get("b").ai).toBeUndefined();
});
