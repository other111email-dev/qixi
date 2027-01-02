/** Batch 49, review of item 0: a breadboard nobody placed doesn't jump when a part is hidden, driven or exploded. */
import type { Transform, Vec3 } from "@niulang/core";
import * as THREE from "three";
import { expect, test } from "vitest";
import { designedRange } from "./designed.ts";

const X: Vec3 = [1, 0, 0], own = (x: number): Transform => ({ translate: [x, 0, 0], rotate: [0, 0, 0, 1] }) as unknown as Transform;
const part = (x: number, size: number) => {
  const object = new THREE.Group();
  object.add(new THREE.Mesh(new THREE.BoxGeometry(size, size, size)));
  object.position.set(x, 0, 0);
  return { object, own: own(x) };
};

test("the same place while a part is hidden, moved or turned", () => {
  const stand = part(0, 10), arm = part(30, 20);
  new THREE.Group().add(stand.object, arm.object);
  expect(designedRange([stand, arm], X)).toEqual([-5, 40]);
  arm.object.visible = false;
  stand.object.position.set(-500, 3, 9);
  arm.object.quaternion.setFromAxisAngle(new THREE.Vector3(0, 0, 1), 1);
  const [a, b] = designedRange([stand, arm], X)!;
  expect(a).toBeCloseTo(-5, 6);
  expect(b).toBeCloseTo(40, 6);
  expect(stand.object.position.x).toBe(-500); // only measured
});

test("a board without a STEP body, drawn as a plate, is kept clear too", () => {
  const plate = { object: new THREE.Mesh(new THREE.BoxGeometry(100, 40, 2)), own: own(-60) };
  expect(designedRange([part(0, 10), plate], X)).toEqual([-110, 5]);
  expect(designedRange([], X)).toBeUndefined();
});
