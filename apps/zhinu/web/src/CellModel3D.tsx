/**
 * A library cell's 3D view in Zhinü's Library view (batch 24 item 7, Niulang D0216, Zhinü D0347 rule 1: one
 * library, each tool shows the views it can use): a Niulang part saved as a cell has a stored STEP (its model, or
 * its feature tree's preview at the defaults), read through the session like a footprint's model
 * (board/models3d.ts loadModel, `footprint.model` on a workspace path) and drawn by the board's 3D scene
 * (board/scene3d.ts). Orbit to turn it; double-click fits. A generated model (the standard hardware's recipe) is
 * Niulang's to draw: said in words.
 */
import type { CellOutput, SessionClient } from "@zhinu/core";
import { levelUp } from "@qixi/workbench/orbit";
import { Suspense, useEffect, useRef, useState } from "react";
import { lazyChunk } from "@qixi/workbench";
import type { Footprint } from "@zhinu/core";
import { CellShapeOnPads, useShapeOnPads } from "./CellShapeOnPads.tsx";
import { useFootprint } from "./PartViews.tsx";
import * as THREE from "three";
import { loadModel } from "./board/models3d.ts";
import { createScene, disposeGroup, stepMeshes, webglAvailable } from "./board/scene3d.ts";

/** A cell's 3D view: on its pads as a board shows it (Q0593) where it has pads, else the shape alone. */
export function CellModel3D(p: { out: CellOutput | undefined; client: SessionClient | undefined; offBoard?: boolean; library: string; cell: string }) {
  const stored = p.out?.model3d?.source === "stored" && !p.offBoard;
  const [lies, again] = useShapeOnPads(p.client, p.library, p.cell, stored);
  if (stored && lies === undefined) return <div className="muted libview-empty" data-state="loading">Reading the 3D model…</div>;
  return p.client && lies?.pads && lies.path ? <CellShapeOnPads client={p.client} library={p.library} cell={p.cell} lies={lies} again={again} /> : <ShapeAlone {...p} />;
}

function ShapeAlone({ out, client, offBoard }: { out: CellOutput | undefined; client: SessionClient | undefined; offBoard?: boolean }) {
  const m = out?.model3d;
  const file = m?.source === "stored" ? m.file : undefined;
  const [gl] = useState(webglAvailable);
  const host = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [state, setState] = useState<string>("loading");

  useEffect(() => {
    if (!gl || !file || !client || !canvas.current) return;
    let t: ReturnType<typeof createScene>;
    try {
      t = createScene(canvas.current);
    } catch {
      setState("WebGL failed to start");
      return;
    }
    const bg = getComputedStyle(host.current!).getPropertyValue("--bg").trim();
    t.renderer.setClearColor(bg || "#ffffff");
    const ro = new ResizeObserver(() => t.resize(host.current!.clientWidth, host.current!.clientHeight));
    ro.observe(host.current!);
    let group: THREE.Group | undefined;
    let cancelled = false;
    setState("loading");
    loadModel(client, file, { urgent: true }).then((r) => {
      if (cancelled) return;
      if (!("result" in r)) return setState(r.missing);
      group = stepMeshes(r.result);
      t.scene.add(group);
      const box = new THREE.Box3().setFromObject(group);
      const centre = box.getCenter(new THREE.Vector3());
      const size = Math.max(1, box.getSize(new THREE.Vector3()).length());
      const fit = () => {
        t.controls.target.copy(centre);
        t.camera.position.copy(centre).add(new THREE.Vector3(1, -1.4, 1).normalize().multiplyScalar(size * 1.6));
        // Stand the camera up again after a free orbit past a pole (Q0002).
        levelUp(t.camera);
        t.camera.lookAt(centre);
        t.camera.near = size / 100;
        t.camera.far = size * 20;
        t.camera.updateProjectionMatrix();
        t.controls.update();
        t.render();
      };
      t.renderer.domElement.ondblclick = fit;
      fit();
      setState("ready");
    }, (e: Error) => !cancelled && setState(e.message));
    return () => {
      cancelled = true;
      ro.disconnect();
      if (group) (t.scene.remove(group), disposeGroup(group));
      t.dispose();
    };
  }, [gl, file, client]);

  if (!m) return <div className="muted libview-empty">{offBoard ? "No 3D model of its own yet: an off-board part's whole body (with its leads and plug) is made in Niulang as this cell's 3D view." : "No 3D model."}</div>;
  if (m.source === "error") return <div className="fp-warn libview-empty">{m.error}</div>;
  if (m.source === "generated") return <div className="muted libview-empty">Generated in 3D by {m.generator} v{m.version}: Niulang's Library view draws it and places it in an assembly.</div>;
  if (!gl) return <div className="muted libview-empty" data-state="nogl">3D needs WebGL, which is off in this browser.</div>;
  const at = m.at ? Object.entries(m.at).map(([k, v]) => `${k} ${v}`).join(", ") : "";
  return (
    <>
      <div ref={host} className="libview-3d" data-step={m.file} data-state={state === "loading" || state === "ready" ? state : "error"} role="img" aria-label="Cell in 3D">
        <canvas ref={canvas} />
        {state !== "loading" && state !== "ready" && <div className="fp-warn libview-empty">{state}</div>}
      </div>
      <div className="libview-caption">r{m.revision} · {m.preview ? `${m.generator}: preview at ${at || "its defaults"}; Niulang builds it for the inputs when placed` : "the stored STEP"} · no schematic symbol (a mechanical part)</div>
    </>
  );
}

// three.js and the STEP reader load only when someone asks for 3D (as FootprintView does).
const Footprint3D = lazyChunk(() => import("./Footprint3D.tsx"), "Footprint3D");

/**
 * The 3D model view of a cell with no 3D view of its own (Qixi Q0023, b1; Ben: "it did good job for having 3d model for
 * GL55 in footprint view, but when see in 3d view, see nothing"): its footprint's 3D model (KiCad's, on its pads),
 * labelled as only that, so a part's whole body is still asked for where it isn't one (a solenoid's header isn't the
 * solenoid).
 */
export function FootprintModel3D({ client, libId, fp: given }: { client: SessionClient | undefined; libId: string; fp?: Footprint }) {
  const read = useFootprint(client, given ? undefined : libId);
  const fp = given ?? read?.fp;
  return (
    <>
      {!client && !given ? <div className="muted libview-empty">Footprints are read from KiCad's libraries by the Qixi server.</div>
        : fp ? <Suspense fallback={<div className="fp-3d fp-3d-note muted" data-state="loading">Reading the 3D model…</div>}><Footprint3D fp={fp} {...(client ? { client } : {})} /></Suspense>
        : <div className="muted libview-empty">{read?.error ?? "Reading the footprint…"}</div>}
      <div className="libview-caption" data-fallback="footprint">From the footprint {libId}: its 3D model only, not a 3D view of the whole part (this cell has none yet)</div>
    </>
  );
}
