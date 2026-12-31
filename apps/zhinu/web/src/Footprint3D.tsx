/**
 * A library footprint in 3D (D0305): its own 3D model(s) on its pads, on a small piece of board, drawn
 * by the board's 3D scene (board/scene3d.ts: same renderer, lights, orbit camera, board faces and part
 * boxes as the board's 3D view, D0066).
 *
 * - The model files come from the server (`footprint.model`, D0304: resolved on this computer, never
 *   downloaded), are read with @qixi/step (occt-import-js) and kept per path for the page's life, in the
 *   cache the board's 3D view shares (board/models3d.ts, D0379).
 * - Each model is placed as KiCad 9.0.8's 3D viewer places it (core model3d.ts footprintModelMatrix,
 *   citing render_3d_opengl.cpp get3dModelsFromFootprint), on the board's top face.
 * - No model, or its file isn't here (D0392): no box when the height isn't known (the pads stay visible), a
 *   see-through box when it is, with a note saying which.
 * - No WebGL (the in-app browser may have it off): a note instead of a blank box.
 * - Batch 22 H1 (D0425, D0426): a recorded model's line (source, date, checks, verification) under it; a KiCad library
 *   model that isn't on this computer gets a "Fetch KiCad's model" button (the person's click fetches it into the
 *   workspace, with its record; the agent's way is fetch_kicad_model).
 */
import { footprintModelMatrix, type Footprint, type FootprintModel, type SessionClient } from "@zhinu/core";
import type { OcctResult } from "@qixi/step";
import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { footprintBoard } from "./board/footprint-board.ts";
import { boardObjects, createScene, disposeGroup, fitCamera, stepMeshes, webglAvailable, type Scene3D } from "./board/scene3d.ts";
import { boardBounds } from "./board/geometry.ts";
import { fileName, forgetModels, loadModel, type ModelRead } from "./board/models3d.ts";

type State = { kind: "loading" } | { kind: "model"; files: string[]; missing: string[]; records: string[]; drawn?: string[] } | { kind: "box"; reason?: string; fetchable?: string[] };
const toast = (text: string) => window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: text }));

export function Footprint3D({ fp, client }: { fp: Footprint; client?: SessionClient }) {
  const [gl] = useState(webglAvailable);
  const host = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const three = useRef<Scene3D | null>(null);
  const board = useMemo(() => footprintBoard(fp), [fp]);
  const wanted: FootprintModel[] = fp.models ?? [];
  const [state, setState] = useState<State>(wanted.length && client ? { kind: "loading" } : { kind: "box" });
  const [reload, setReload] = useState(0);
  const [fetching, setFetching] = useState(false);
  const fetchKicad = async (paths: string[]) => {
    if (!client) return;
    setFetching(true);
    try {
      for (const path of paths) toast((await client.call("models3d.fetchKicad", { path })).text);
      forgetModels(wanted.map((m) => m.path));
      setReload((n) => n + 1);
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setFetching(false);
    }
  };

  useEffect(() => {
    if (!gl) return;
    let t: Scene3D;
    try {
      t = createScene(canvas.current!);
    } catch {
      return;
    }
    const bg = getComputedStyle(host.current!).getPropertyValue("--bg").trim();
    t.renderer.setClearColor(bg || "#ffffff");
    const ro = new ResizeObserver(() => t.resize(host.current!.clientWidth, host.current!.clientHeight));
    ro.observe(host.current!);
    three.current = t;
    return () => {
      ro.disconnect();
      t.dispose();
      three.current = null;
    };
  }, [gl]);

  // The piece of board with the pads (and the courtyard box until a model is in).
  useEffect(() => {
    const t = three.current;
    if (!t) return;
    const objects = boardObjects(board);
    t.scene.add(objects.group);
    // Framed for small parts too (a 3 mm QFN): the distance scales with the piece of board, plus the model's height.
    let fit = () => fitCamera(t, boardBounds(board), "top", 1.7, 0.5, 0.35);
    fit();
    t.renderer.domElement.ondblclick = fit;
    let group: THREE.Group | undefined;
    let cancelled = false;
    if (!wanted.length || !client) {
      setState({ kind: "box", ...(wanted.length ? { reason: "no connection to the server, which reads the model files" } : {}) });
    } else {
      setState({ kind: "loading" });
      Promise.all(wanted.map((m) => loadModel(client, m.path, { urgent: true }).then((r) => ({ m, r }), (e: Error) => ({ m, r: { missing: e.message } }))))
        .then((all) => {
          if (cancelled) return;
          const found = all.filter((x): x is { m: FootprintModel; r: Extract<ModelRead, { result: OcctResult }> } => "result" in x.r);
          const missing = all.flatMap((x) => ("missing" in x.r ? [`${fileName(x.m.path)}: ${x.r.missing}`] : []));
          const fetchable = all.flatMap((x) => ("missing" in x.r && (x.r as Extract<ModelRead, { missing: string }>).fetchable ? [x.m.path] : []));
          if (!found.length) {
            setState({ kind: "box", reason: missing.join("; "), ...(fetchable.length ? { fetchable } : {}) });
            return;
          }
          group = new THREE.Group();
          for (const { m, r } of found) {
            const g = stepMeshes(r.result);
            // On the board's top face (KiCad: BOARD_ADAPTER::GetFootprintZPos), then the model's own matrix.
            const placed = new THREE.Matrix4().makeTranslation(0, 0, board.thickness / 2).multiply(new THREE.Matrix4().fromArray(footprintModelMatrix(m)));
            g.matrixAutoUpdate = false;
            g.matrix.copy(placed);
            group.add(g);
          }
          objects.boxes.visible = false;
          t.scene.add(group);
          // The model's own colours (D0391), for tests and tools: "rrggbb" per colour run, as read from the STEP.
          const colours = new Set<string>();
          group.traverse((o) => { for (const c of (o.userData.colours as (string | null)[] | undefined) ?? []) if (c) colours.add(c); });
          if (host.current) host.current.dataset["colours"] = [...colours].sort().join(" ");
          // Fit the model too (tall parts).
          const box = new THREE.Box3().setFromObject(group);
          const bb = boardBounds(board);
          const span = { min: { x: Math.min(bb.min.x, box.min.x), y: Math.min(bb.min.y, -box.max.y) }, max: { x: Math.max(bb.max.x, box.max.x), y: Math.max(bb.max.y, -box.min.y) } };
          fit = () => fitCamera(t, span, "top", 1.7, 0.5 + Math.max(0, box.max.z), 0.35);
          t.renderer.domElement.ondblclick = fit;
          fit();
          setState({ kind: "model", files: found.map((x) => fileName(x.r.file)), missing, records: found.flatMap((x) => (x.r.record ? [x.r.record] : [])), ...(found.some((x) => x.r.drawn) ? { drawn: found.flatMap((x) => (x.r.drawn && x.r.fetchable ? [x.m.path] : [])) } : {}) });
        });
    }
    t.render();
    return () => {
      cancelled = true;
      t.scene.remove(objects.group);
      disposeGroup(objects.group);
      if (group) {
        t.scene.remove(group);
        disposeGroup(group);
      }
    };
  }, [board, client, gl, reload]);

  if (!gl) return <div className="fp-3d fp-3d-note muted" data-state="nogl">3D needs WebGL, which is off in this browser. The 2D view still works.</div>;
  return (
    <div className="fp-3d-wrap">
      <div ref={host} className="fp-3d" data-state={state.kind} role="img" aria-label={`Footprint ${fp.name} in 3D`}>
        <canvas ref={canvas} className="board-canvas" />
      </div>
      <div className={`fp-3d-status muted${(state.kind === "model" && state.records.length) || (state.kind === "box" && state.fetchable) || (state.kind === "model" && state.drawn) ? " wrap" : ""}`}>
        {state.kind === "loading" && "Reading the 3D model…"}
        {state.kind === "box" && <>{state.fetchable && <><button className="mini" disabled={fetching} title={`From KiCad's 3D library (gitlab.com, CC-BY-SA 4.0 with its design exception) into this knowledge base, with a record of where it came from`} onClick={() => void fetchKicad(state.fetchable!)}>{fetching ? "Fetching…" : "Fetch KiCad's model"}</button>{" "}</>}{noModelNote(board.footprints[0]?.height)}{state.reason ? ` (${state.reason})` : ""}</>}
        {state.kind === "model" && state.drawn && <>{state.drawn.length > 0 && <><button className="mini" disabled={fetching} title="From KiCad's 3D library (gitlab.com, CC-BY-SA 4.0 with its design exception) into this knowledge base, with a record of where it came from" onClick={() => void fetchKicad(state.drawn!)}>{fetching ? "Fetching…" : "Fetch KiCad's model"}</button>{" "}</>}drawn by Qixi from the footprint{state.missing.length ? ` · not found: ${state.missing.join("; ")}` : ""}</>}
        {state.kind === "model" && !state.drawn && <>{state.records.length ? <span className="fp-3d-record" data-records={state.records.length}>{state.records.join(" · ")}</span> : state.files.join(", ")}{state.missing.length ? ` · not found: ${state.missing.join("; ")}` : ""}</>}
      </div>
    </div>
  );
}

/** The note under a footprint with no 3D model (D0392): which stand-in, if any, is drawn. */
export function noModelNote(height: number | undefined): string {
  return height !== undefined && height > 0 ? `no 3D model: box from its height, ${Math.round(height * 100) / 100} mm` : "no 3D model";
}
