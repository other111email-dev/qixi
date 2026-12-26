/** Where the parts of an assembly are as designed, whatever is hidden, driven, exploded or in a run just now. */
import type { Transform, Vec3 } from "@niulang/core";
import * as THREE from "three";

/** The range along `normal` that they take up there (their box's corners projected). Nothing is moved. */
export function designedRange(parts: readonly { object: THREE.Object3D; own: Transform }[], normal: Vec3): [number, number] | undefined {
  const box = new THREE.Box3(), one = new THREE.Box3(), unit = new THREE.Vector3(1, 1, 1);
  for (const { object, own } of parts) {
    object.updateWorldMatrix(true, true);
    const now = object.matrixWorld.clone().invert();
    const there = new THREE.Matrix4().compose(new THREE.Vector3(...own.translate), new THREE.Quaternion(...own.rotate), unit);
    object.traverse((o) => {
      const g = (o as THREE.Mesh).geometry as THREE.BufferGeometry | undefined;
      if (!g?.getAttribute("position")) return;
      if (!g.boundingBox) g.computeBoundingBox();
      box.union(one.copy(g.boundingBox!).applyMatrix4(new THREE.Matrix4().multiplyMatrices(now, o.matrixWorld).premultiply(there)));
    });
  }
  if (box.isEmpty()) return undefined;
  const ds: number[] = [];
  for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) ds.push(x * normal[0] + y * normal[1] + z * normal[2]);
  return [Math.min(...ds), Math.max(...ds)];
}
