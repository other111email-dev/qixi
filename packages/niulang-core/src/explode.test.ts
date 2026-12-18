/** Exploded views (Niulang D0172): steps applied in order, part way, made for you, in words. */
import { describe, expect, it } from "vitest";
import { autoExplodeSteps, ExplodedView, explodedTransforms, explodeWords } from "./explode.ts";

const at = (x: number, y: number, z: number) => ({ translate: [x, y, z] as [number, number, number], rotate: [0, 0, 0, 1] as [number, number, number, number] });
const inst = [{ id: "box", transform: at(0, 0, 0) }, { id: "lid", transform: at(0, 0, 10) }, { id: "screw", transform: at(5, 5, 12) }];

describe("exploded views", () => {
  const view = ExplodedView.parse({ id: "e", kind: "exploded-view", schemaVersion: 1, assembly: "a", steps: [
    { id: "s1", instances: ["screw"], direction: [0, 0, 2], distance: 20 },
    { id: "s2", instances: ["lid", "screw"], direction: [0, 0, 1], distance: 15 },
  ] });
  it("adds the steps up in order; the step at `upTo` part way; untouched instances left out", () => {
    expect(explodedTransforms(inst, view)).toEqual({ lid: at(0, 0, 25), screw: at(5, 5, 47) });
    expect(explodedTransforms(inst, view, 1)).toEqual({ screw: at(5, 5, 32) });
    expect(explodedTransforms(inst, view, 1, 0.5).lid).toEqual(at(0, 0, 17.5));
    expect(explodedTransforms(inst, view, 0)).toEqual({});
  });
  it("made for you: the one nearest the middle stays, the others go straight out from it, one step each", () => {
    const steps = autoExplodeSteps([{ id: "a", transform: at(0, 0, 0) }, { id: "b", transform: at(10, 0, 0) }, { id: "c", transform: at(-20, 0, 0) }], 10);
    expect(steps.map((s) => s.instances[0])).toEqual(["b", "c"]);
    expect(steps[0]!.direction[0]).toBeGreaterThan(0);
    expect(steps[1]!.direction[0]).toBeLessThan(0);
    expect(steps[1]!.distance).toBeGreaterThan(steps[0]!.distance);
  });
  it("in words", () => {
    expect(explodeWords(view)).toBe("Exploded, 2 steps: 1. screw 20 mm +z; 2. lid, screw 15 mm +z.");
  });
});
