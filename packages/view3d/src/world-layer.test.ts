import * as THREE from "three";
import { describe, expect, it } from "vitest";
import type { MotionScene } from "@niulang/core";
import type { Viewer } from "./viewer.ts";
import { lineGap, WorldLayer } from "./world-layer.ts";

const scene = (floor = true): MotionScene => ({
  assembly: "yard", title: "Yard", stand: { translate: [0, 0, 0], rotate: [0, 0, 0, 1] }, up: [0, 0, 1], front: [1, 0, 0], missing: [],
  parts: [{ part: "@world/box", title: "Box", colour: "#ff0000", position: [0, 0, 0, 100, 0, 0, 0, 100, 0, 0, 0, 100], index: [0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3] }],
  ...(floor ? { floor: { at: [0, 0, -5] as [number, number, number], up: [0, 0, 1] as [number, number, number] } } : {}),
});
const stub = () => { const v = { extra: new THREE.Group(), drawn: 0, render() { v.drawn++; } }; return v; };

describe("the world around an assembly", () => {
  it("draws its parts and a floor that Fit leaves out, moves what moved, and leaves nothing behind", () => {
    const v = stub(), l = new WorldLayer(v as unknown as Viewer, scene(), false);
    expect(v.extra.children.map((o) => !!o.userData["endless"])).toEqual([false, true]);
    const box = v.extra.children[0]!;
    l.pose({ "@world/box": { translate: [30, 0, 0], rotate: [0, 0, 0, 1] } });
    expect(new THREE.Box3().setFromObject(box).min.x).toBeCloseTo(30);
    l.pose({});
    expect(new THREE.Box3().setFromObject(box).min.x).toBeCloseTo(0);
    // The floor lies flat at its height.
    const floor = new THREE.Box3().setFromObject(v.extra.children[1]!);
    expect(floor.min.z).toBeCloseTo(-5); expect(floor.max.z).toBeCloseTo(-5);
    l.dispose();
    expect(v.extra.children).toHaveLength(0);
    expect(v.drawn).toBeGreaterThanOrEqual(4);
  });
  it("puts the floor's lines a round distance apart", () => {
    expect([500, 1000, 3000, 30].map(lineGap)).toEqual([100, 200, 500, 5]);
  });
});
