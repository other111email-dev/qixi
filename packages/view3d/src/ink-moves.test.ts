/** Which parts stand elsewhere than the assembly has them, for the ink on them (Niulang 0269); no picture is drawn. */
import type { Transform } from "@niulang/core";
import * as THREE from "three";
import { expect, test } from "vitest";
import { Viewer } from "./viewer.ts";

const body = (transform: Transform) => {
  const group = new THREE.Group();
  group.position.set(...transform.translate);
  group.quaternion.set(...transform.rotate);
  return { spec: { transform }, group };
};
const moves = (b: Record<string, ReturnType<typeof body>>) => Viewer.prototype.inkMoves.call({ bodies: new Map(Object.entries(b)) } as never);

test("a part at the assembly's own numbers hasn't moved, however its rotation is rounded in the file", () => {
  // Off by 1e-4 in length: its inverse isn't exact, and the part looked moved by hundredths of a mm.
  for (const rotate of [[0, 0, 0.707, 0.707], [0, 0, 0.3826834, 0.9238795], [0, 0, 0, 1]] as Transform["rotate"][]) expect(moves({ a: body({ translate: [123.4, -56.7, 80], rotate }) }).size).toBe(0);
});

test("one that a joint turned has, the others not", () => {
  const arm = body({ translate: [10, 0, 0], rotate: [0, 0, 0, 1] }), base = body({ translate: [0, 0, 0], rotate: [0, 0, 0.707, 0.707] });
  arm.group.quaternion.setFromAxisAngle(new THREE.Vector3(0, 0, 1), 0.01);
  expect([...moves({ arm, base }).keys()]).toEqual(["arm"]);
});
