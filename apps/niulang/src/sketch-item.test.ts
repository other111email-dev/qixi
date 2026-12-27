/** The selected sketch belongs to the part it was clicked in (the review of batch 50's item 3, finding 3): two 3D windows on one page. */
import { expect, it } from "vitest";
import { formBlocked, selectSketch, sketchOf } from "./feature-tools.tsx";
import { surfaceBlocked } from "./forms.tsx";

const showing = (id: string) => ({ model: { id, kind: "item" } }) as never;

it("a form on another part doesn't take it", () => {
  selectSketch("sketch-a-1", "a");
  expect([sketchOf(showing("a")), sketchOf(showing("b"))]).toEqual(["sketch-a-1", undefined]);
  for (const kind of ["revolve", "groove", "hole", "sweep", "loft", "frame"] as const) {
    expect(formBlocked(showing("a"), kind)).toBe(false);
    expect(formBlocked(showing("b"), kind)).toMatch(/Click a sketch/);
  }
  // The page's keys hand over the one selected, whichever window is in front.
  expect(surfaceBlocked(showing("a"), "surface", "sketch-a-1")).toBe(false);
  expect(surfaceBlocked(showing("b"), "surface", "sketch-a-1")).toMatch(/Click a sketch/);
  // Something else selected in b's tree leaves a's selection.
  selectSketch(undefined, "b");
  expect(sketchOf(showing("a"))).toBe("sketch-a-1");
  selectSketch(undefined, "a");
  expect(sketchOf(showing("a"))).toBeUndefined();
});
