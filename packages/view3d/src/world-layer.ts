/**
 * The world an assembly moves in, drawn around it (Niulang 0270): the skins `motion.scene` gives, moved as a run or a drive
 * says, and a floor with lines on it so that one sees it go. Only drawn: nothing here is picked or saved.
 */
import * as THREE from "three";
import type { MotionScene, Transform } from "@niulang/core";
import type { Viewer } from "./viewer.ts";

const NONE: Transform = { translate: [0, 0, 0], rotate: [0, 0, 0, 1] };
/** How far apart the floor's lines are (mm): a tenth to a half of the world's size, a round number. */
export function lineGap(size: number): number {
  const ten = 10 ** Math.floor(Math.log10(Math.max(1, size / 4)));
  return size / 4 / ten >= 5 ? 5 * ten : size / 4 / ten >= 2 ? 2 * ten : ten;
}

export class WorldLayer {
  private group = new THREE.Group();
  private floor?: THREE.Group;
  private parts = new Map<string, THREE.Group>();
  private viewer: Viewer;
  constructor(viewer: Viewer, scene: MotionScene, dark: boolean) {
    this.viewer = viewer;
    for (const p of scene.parts) {
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(p.position), 3));
      g.setIndex(p.index);
      const flat = g.toNonIndexed(); // each face shaded by itself: these are plain shapes
      g.dispose();
      flat.computeVertexNormals();
      const mesh = new THREE.Mesh(flat, new THREE.MeshStandardMaterial({ color: p.colour ?? (dark ? 0x8a8f98 : 0xb9bdc4), roughness: 0.9, metalness: 0, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }));
      const edges = new THREE.LineSegments(new THREE.EdgesGeometry(flat, 30), new THREE.LineBasicMaterial({ color: dark ? 0x1c1f24 : 0x5b616b }));
      let of = this.parts.get(p.part);
      if (!of) { this.parts.set(p.part, (of = new THREE.Group())); this.group.add(of); }
      of.add(mesh, edges);
    }
    viewer.extra.add(this.group);
    if (scene.floor) {
      const size = Math.max(500, new THREE.Box3().setFromObject(this.group).getSize(new THREE.Vector3()).length() || 0), gap = lineGap(size), n = 60;
      this.floor = new THREE.Group();
      this.floor.userData["endless"] = true;
      const plane = new THREE.Mesh(new THREE.PlaneGeometry(gap * n, gap * n), new THREE.MeshBasicMaterial({ color: dark ? 0x23262b : 0xe9ebee, polygonOffset: true, polygonOffsetFactor: 2, polygonOffsetUnits: 2 }));
      const lines = new THREE.GridHelper(gap * n, n, dark ? 0x4a505a : 0xb4b9c2, dark ? 0x363b43 : 0xced2d8);
      lines.rotation.x = Math.PI / 2; // GridHelper lies across y, a plane across z
      this.floor.add(plane, lines);
      this.floor.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(...scene.floor.up).normalize());
      this.floor.position.set(...scene.floor.at);
      viewer.extra.add(this.floor);
    }
    viewer.render();
  }
  /** How far each part has moved from where it stands at the start; one left out stands there. */
  pose(moves: Record<string, Transform>): void {
    for (const [id, g] of this.parts) { const t = moves[id] ?? NONE; g.position.set(...t.translate); g.quaternion.set(...t.rotate); }
    this.viewer.render();
  }
  dispose(): void {
    for (const top of [this.group, ...(this.floor ? [this.floor] : [])]) {
      this.viewer.extra.remove(top);
      top.traverse((o) => { const m = o as THREE.Mesh; m.geometry?.dispose(); (m.material as THREE.Material | undefined)?.dispose(); });
    }
    this.viewer.render();
  }
}
