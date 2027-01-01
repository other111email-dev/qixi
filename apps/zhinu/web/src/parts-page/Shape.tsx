/** A part's light 3D shape, turned with the mouse or a finger (Qixi Q0574). Loaded when someone asks for it: it brings three.js. */
import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { createScene, disposeGroup, stepMeshes, webglAvailable } from "../board/scene3d.ts";
import { readShape, shapeMeshes } from "./data.ts";

export function Shape({ from, name }: { from: string; name: string }) {
  const host = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null);
  const [state, setState] = useState<"loading" | "ready" | string>(() => (webglAvailable() ? "loading" : "This browser can't show 3D."));
  const can = state === "loading" || state === "ready";
  useEffect(() => {
    if (!can) return;
    const s = createScene(canvas.current!);
    let live = true, group: THREE.Group | undefined;
    const size = () => s.resize(host.current!.clientWidth, host.current!.clientHeight);
    const watch = new ResizeObserver(size);
    watch.observe(host.current!);
    size();
    s.scene.background = new THREE.Color(getComputedStyle(host.current!).getPropertyValue("--bg").trim() || "#ffffff");
    readShape(from, name).then((f) => {
      if (!live) return;
      group = stepMeshes(shapeMeshes(f));
      s.scene.add(group);
      const ball = new THREE.Box3().setFromObject(group).getBoundingSphere(new THREE.Sphere());
      // As the picture was taken (the library's tools/page.mjs): from the front right and above.
      const far = (1.1 * ball.radius / Math.sin((s.camera.fov / 2) * (Math.PI / 180))) / Math.min(1, s.camera.aspect);
      s.controls.target.copy(ball.center);
      s.camera.position.copy(ball.center).add(new THREE.Vector3(1, -1.4, 1).setLength(far));
      s.camera.near = far / 100;
      s.camera.far = far * 20;
      s.camera.updateProjectionMatrix();
      s.controls.update();
      s.render();
      setState("ready");
    }, (e: Error) => live && setState(e.message));
    return () => { live = false; watch.disconnect(); if (group) disposeGroup(group); s.dispose(); };
  }, [from, name, can]);
  if (!can) return <div className="muted libview-empty">{state}</div>;
  return <div className="libview-3d" ref={host} data-state={state}><canvas ref={canvas} role="img" aria-label={`${name} in 3D`} /></div>;
}
