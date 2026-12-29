import { expect, it } from "vitest";
import { inView, isViewFolder } from "./view-paths.ts";

it("a view is touched by a file in it, by its folder and by the folder of all views", () => {
  for (const p of ["a/b/views/assembly/assembly.jsonl", "a/b/views/assembly/derived/x.step", "a/b/views/assembly", "a/b/views", "views/assembly"]) expect(inView(p, "assembly"), p).toBe(true);
  for (const p of ["a/b/views/3d/3d.jsonl", "a/b/views/3d", "a/b/views/assembly-old/x", "a/b/reviews/assembly", "a/b/assembly", "a/b"]) expect(inView(p, "assembly"), p).toBe(false);
});
it("the folders themselves", () => {
  expect(["a/views", "a/views/3d", "views"].map(isViewFolder)).toEqual([true, true, true]);
  expect(["a/views/3d/x.step", "a/previews", "a"].map(isViewFolder)).toEqual([false, false, false]);
});
