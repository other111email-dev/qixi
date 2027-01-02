/**
 * 3D board view (D0066), three.js (MIT). World axes: x = board x, y = -board y
 * (board files are y-down), z up; the board's top face at z = +thickness/2.
 *
 * - Board body: the outline extruded by the thickness, with cut-outs and drills.
 * - Top and bottom faces: textures drawn by the 2D renderer's "real" look
 *   (solder mask, copper under it, exposed pads, silkscreen, holes).
 * - Parts: each footprint's own 3D models (D0379, amending D0066's "boxes"), read
 *   once per path through the cache the part view shares (models3d.ts), placed as
 *   KiCad 9.0.8 places them (core boardModelMatrix: bottom parts flipped). A part
 *   is a box sized from the courtyard / fab outline, `height` tall (1 mm when
 *   unknown), until its model arrives, and stays one when it has none or the file
 *   isn't on this computer. A whole-board STEP, when loaded, still wins.
 * - Picking by ray: a part (box or STEP part matched to it), else the board
 *   face hit, then the same pad hit test as 2D.
 * Markers and overlays are drawn on a 2D canvas over the WebGL one.
 */
import type { Board, Footprint, Model3d, Point, Side } from "@zhinu/board";
import { boardModelMatrix, type SessionClient } from "@zhinu/core";
import { useEffect, useImperativeHandle, useMemo, useRef, useState, type Ref } from "react";
import * as THREE from "three";
import { anchorPoint, useViewer, drawMarkers, drawPadRings, resolveHighlight, type BoardAnchor, type BoardPick, type OverlayView, type PointedAt } from "./api.ts";
import { frameBox, useBoardMarkers, type ViewHandle } from "./Board2D.tsx";
import { boardBounds, hitTest, type Hit } from "./geometry.ts";
import { boardObjects, createScene, disposeGroup, fitCamera, stepMeshes, type Scene3D, webglAvailable } from "./scene3d.ts";
import { chosenModels, loadModel, modelKey, type ModelsState } from "./models3d.ts";
import { matchStep, readStepOrMesh, stepParts, type StepMatch } from "./step.ts";

interface Props {
  board: Board;
  side: Side;
  highlight: string[];
  background: string;
  highlightColor: string;
  /** Show the STEP model instead of boxes when one is loaded. */
  useStep: boolean;
  onHover(hit: Hit | { net: string } | undefined): void;
  onPick(p: BoardPick | undefined): void;
  /** STEP read and matched (or failed). */
  onStep?(r: { match?: StepMatch; error?: string; loading?: boolean }): void;
  /** Reads the footprints' own 3D model files (D0379); without it every part is a box. */
  client?: SessionClient;
  /** How the parts' own models are coming along. */
  onModels?(s: ModelsState): void;
  ref?: Ref<ViewHandle>;
}

/** Without WebGL it says so: a scene that can't start would take the whole page with it. */
export function Board3D(p: Props) {
  const [gl] = useState(webglAvailable);
  return gl ? <Drawn {...p} /> : <div className="muted libview-empty" data-state="nogl">3D needs WebGL, which is off in this browser. The 2D view still works.</div>;
}

function Drawn({ board, side, highlight, background, highlightColor, useStep, onHover, onPick, onStep, client, onModels, ref }: Props) {
  const viewer = useViewer();
  const host = useRef<HTMLDivElement>(null);
  const glCanvas = useRef<HTMLCanvasElement>(null);
  const overlay = useRef<HTMLCanvasElement>(null);
  const { markers, overlays } = useBoardMarkers();
  const step = useStepState();
  const [stepMatch, setStepMatch] = useState<{ match: StepMatch; group: THREE.Group }>();
  const three = useRef<Scene3D | null>(null);
  // Mutable state the render loop reads (so it never needs to be rebuilt).
  const live = useRef({ side, highlight, markers, overlays, highlightColor, board, hover: undefined as Hit | { net: string } | undefined });
  live.current = { ...live.current, side, highlight, markers, overlays, highlightColor, board };

  // Renderer, camera, controls: once.
  useEffect(() => {
    const drawOverlay = () => {
      const el = overlay.current;
      if (!el) return;
      const dpr = window.devicePixelRatio || 1;
      const w = el.clientWidth, h = el.clientHeight;
      if (el.width !== Math.round(w * dpr) || el.height !== Math.round(h * dpr)) {
        el.width = Math.round(w * dpr);
        el.height = Math.round(h * dpr);
      }
      const ctx = el.getContext("2d")!;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      const L = live.current;
      const ov = overlayView(camera, L.board, L.side, w, h);
      const hl = resolveHighlight(L.board, L.highlight);
      drawPadRings(ctx, ov, [...hl.pads].map((p) => p.at), L.highlightColor);
      for (const draw of L.overlays) draw(ctx, ov);
      drawMarkers(ctx, ov, L.markers, L.board);
      el.dataset.camera = JSON.stringify({ x: camera.position.x, y: camera.position.y, z: camera.position.z, tx: t.controls.target.x, ty: t.controls.target.y, tz: t.controls.target.z, ux: camera.up.x, uy: camera.up.y, uz: camera.up.z });
    };
    const t = createScene(glCanvas.current!, drawOverlay);
    const { camera } = t;
    const ro = new ResizeObserver(() => t.resize(host.current!.clientWidth, host.current!.clientHeight));
    ro.observe(host.current!);
    three.current = t;
    // Another person's pointer moved (Q0584): only what is drawn over the 3D picture, not the picture.
    const unrepaint = viewer.registerRepaint(drawOverlay);
    const unproject = viewer.registerProjector({
      active: () => !!host.current?.isConnected && host.current.offsetParent !== null,
      screenOf: (a: BoardAnchor) => {
        const el = overlay.current!;
        const p = overlayView(camera, live.current.board, live.current.side, el.clientWidth, el.clientHeight).anchor(a);
        const r = el.getBoundingClientRect();
        return p ? { x: r.left + p.x, y: r.top + p.y } : undefined;
      },
    });
    return () => {
      unproject();
      unrepaint();
      viewer.emitPointer(undefined);
      ro.disconnect();
      t.dispose();
      three.current = null;
    };
  }, []);

  useEffect(() => {
    three.current?.renderer.setClearColor(background);
    three.current?.render();
  }, [background]);

  // Board objects: rebuilt when the board changes.
  const objects = useMemo(() => boardObjects(board), [board]);

  useEffect(() => {
    const t = three.current;
    if (!t) return;
    t.scene.add(objects.group);
    return () => {
      t.scene.remove(objects.group);
      disposeGroup(objects.group);
    };
  }, [objects]);

  // The model chosen for a part in the workspace's model records (D0425, D0431: a generated or maker's model), asked
  // once per board and again when the records change; undefined while asking.
  const [chosen, setChosen] = useState<Map<string, Model3d[]>>();
  useEffect(() => {
    if (!client) {
      setChosen(new Map());
      return;
    }
    let cancelled = false;
    const ask = () => void chosenModels(client, board.footprints).then((m) => !cancelled && setChosen(m));
    ask();
    // A part's own shape is in its library cell (Q0593): saved there, shown here.
    const offs = [client.on("models3d", ask), client.on("libraries", ask)];
    return () => {
      cancelled = true;
      offs.forEach((off) => off());
    };
  }, [board, client]);

  // Each footprint's own 3D models (D0379), or its chosen one: one read per path (shared cache), most used paths first,
  // instances share the geometry; a part's box hides once one of its models is in.
  const [partModels, setPartModels] = useState<{ group: THREE.Group; tick: number }>();
  useEffect(() => {
    if (!chosen) return;
    const modelsOf = (f: Footprint) => chosen.get(f.refdes) ?? f.models;
    const t = three.current;
    // Parts the view draws: not DNP, and with a model or a box (a flat test point has neither).
    const drawn = board.footprints.filter((f) => !f.dnp && (modelsOf(f).length || objects.parts.has(f.refdes)));
    const state: ModelsState = { parts: drawn.length, shown: 0, reading: 0, files: 0, noModel: [], drawn: 0, missing: [], readMs: 0 };
    const group = new THREE.Group();
    group.name = "part-models";
    const users = new Map<string, Footprint[]>();
    for (const f of drawn) {
      if (!modelsOf(f).length || !client) state.noModel.push(f.refdes);
      else for (const m of modelsOf(f)) users.set(modelKey(m.path, f.value), [...(users.get(modelKey(m.path, f.value)) ?? []), f]);
    }
    if (!client) state.noModel = drawn.map((f) => f.refdes);
    // Which of a part's paths are settled, and whether any of them showed.
    const pending = new Map<string, number>(), shown = new Set<string>();
    for (const f of drawn) if (client && modelsOf(f).length) pending.set(f.refdes, new Set(modelsOf(f).map((m) => m.path)).size);
    state.files = users.size;
    state.reading = users.size;
    let cancelled = false, tick = 0;
    const report = () => {
      const copy = { ...state, noModel: [...state.noModel], missing: [...state.missing] };
      if (host.current) host.current.dataset.models = JSON.stringify({ shown: copy.shown, parts: copy.parts, reading: copy.reading, files: copy.files, boxed: copy.noModel.length + copy.missing.length, readMs: Math.round(copy.readMs) });
      onModels?.(copy);
    };
    // For tests and the report: what each part is drawn as (its model's meshes and world bounds, or its box).
    if (host.current) (host.current as HTMLDivElement & { partsIn3d?: () => unknown }).partsIn3d = () => partsIn3d(objects.parts, group);
    if (t) t.scene.add(group);
    setPartModels({ group, tick });
    report();
    const settle = (f: Footprint) => {
      const left = (pending.get(f.refdes) ?? 1) - 1;
      pending.set(f.refdes, left);
      if (!left && !shown.has(f.refdes)) state.missing.push(f.refdes);
    };
    for (const [path, fps] of [...users].sort((a, b) => b[1].length - a[1].length)) {
      loadModel(client!, path).then(
        (r) => {
          if (cancelled) return;
          state.reading--;
          if ("missing" in r) {
            fps.forEach(settle);
          } else {
            state.readMs += r.ms;
            const template = stepMeshes(r.result);
            for (const f of fps) {
              for (const m of modelsOf(f).filter((x) => modelKey(x.path, f.value) === path)) {
                const inst = template.clone(true);
                inst.traverse((o) => {
                  if (!(o instanceof THREE.Mesh)) return;
                  o.material = Array.isArray(o.material) ? o.material.map((x) => x.clone()) : o.material.clone();
                  o.userData.refdes = f.refdes;
                });
                inst.userData.refdes = f.refdes;
                inst.matrixAutoUpdate = false;
                inst.matrix.fromArray(boardModelMatrix(f, board.thickness, { offset: m.offset, rotate: m.rotation, scale: m.scale }));
                group.add(inst);
              }
              if (!shown.has(f.refdes)) {
                shown.add(f.refdes);
                state.shown++;
                if (r.drawn) state.drawn++;
                const box = objects.parts.get(f.refdes);
                if (box) box.visible = false;
              }
              settle(f);
            }
            template.traverse((o) => o instanceof THREE.Mesh && (Array.isArray(o.material) ? o.material : [o.material]).forEach((x: THREE.Material) => x.dispose()));
          }
          setPartModels({ group, tick: ++tick });
          report();
          three.current?.render();
        },
        () => {
          if (cancelled) return;
          state.reading--;
          fps.forEach(settle);
          report();
        },
      );
    }
    return () => {
      cancelled = true;
      t?.scene.remove(group);
      disposeGroup(group);
      for (const box of objects.parts.values()) box.visible = true;
    };
  }, [objects, client, chosen]);

  // The STEP model, when one is loaded.
  useEffect(() => {
    if (!step) {
      setStepMatch(undefined);
      return;
    }
    let cancelled = false;
    onStep?.({ loading: true });
    readStepOrMesh(step.data)
      .then((r) => {
        if (cancelled) return;
        const match = matchStep(board, stepParts(r));
        const owner = new Map<number, string>();
        for (const p of match.parts) if (p.refdes) for (const i of p.meshes) owner.set(i, p.refdes);
        const group = stepMeshes(r, owner);
        group.position.set(match.offset.dx, -match.offset.dy, match.offset.dz);
        setStepMatch({ match, group });
        onStep?.({ match });
      })
      .catch((e: Error) => !cancelled && onStep?.({ error: e.message }));
    return () => {
      cancelled = true;
    };
  }, [step, board]);

  useEffect(() => {
    const t = three.current;
    if (!t || !stepMatch) return;
    t.scene.add(stepMatch.group);
    t.render();
    return () => {
      t.scene.remove(stepMatch.group);
      disposeGroup(stepMatch.group);
    };
  }, [stepMatch]);

  // STEP shown: the generated body and boxes step aside (the face textures stay: they carry the pads).
  const showingStep = useStep && !!stepMatch;
  useEffect(() => {
    objects.boxes.visible = !showingStep;
    if (partModels) partModels.group.visible = !showingStep;
    objects.body.visible = !showingStep || !stepMatch?.match.board;
    if (stepMatch) stepMatch.group.visible = showingStep;
    three.current?.render();
  }, [showingStep, objects, stepMatch, partModels]);

  // Highlighted parts glow.
  useEffect(() => {
    const hl = resolveHighlight(board, highlight);
    const lit = new Set([...hl.footprints].map((f) => f.refdes));
    const color = new THREE.Color(highlightColor);
    const tint = (m: THREE.Object3D) => {
      if (!(m instanceof THREE.Mesh) || !m.userData.refdes) return;
      for (const x of (Array.isArray(m.material) ? m.material : [m.material]) as THREE.MeshStandardMaterial[]) x.emissive.copy(lit.has(m.userData.refdes) ? color : new THREE.Color(0)).multiplyScalar(0.5);
    };
    objects.boxes.traverse(tint);
    partModels?.group.traverse(tint);
    stepMatch?.group.traverse(tint);
    three.current?.render();
  }, [highlight, board, objects, stepMatch, highlightColor, partModels]);

  // Camera: fit the board, from the side asked for.
  const fit = (box?: { min: Point; max: Point }) => {
    const t = three.current;
    if (t) fitCamera(t, box ?? boardBounds(board), side);
  };
  useImperativeHandle(ref, () => ({ fit: () => fit(), frame: (points: Point[], min?: number) => points.length && fit(frameBox(points, min)) }));
  // Fitted when the window first shows a board, when another board (other bounds) comes, and on the person's flip of
  // side; an edit of the same board (a part moved, a track routed, probes placed) leaves the camera as the person left
  // it (Q0044: nothing but the person moves the view).
  const fittedFor = useRef("");
  /** The person turned, panned or zoomed the 3D view: from then on only they (or Fit) move it, until another board. */
  const userMoved = useRef(false);
  useEffect(() => {
    const c = three.current?.controls as unknown as { addEventListener?(t: string, f: () => void): void; removeEventListener?(t: string, f: () => void): void } | undefined;
    const on = () => void (userMoved.current = true);
    c?.addEventListener?.("start", on);
    // fixABV: a left-drag turn is Zhinü's own free orbit (scene3d.ts, OrbitControls' rotate is off), which sends no
    // "start"; a turn alone left userMoved false and the next edit of the board refit the camera. A press or a wheel on
    // the canvas is the person's hand on the view.
    const el = glCanvas.current;
    el?.addEventListener("pointerdown", on);
    el?.addEventListener("wheel", on, { passive: true });
    return () => (c?.removeEventListener?.("start", on), el?.removeEventListener("pointerdown", on), el?.removeEventListener("wheel", on));
  }, [three.current]);
  useEffect(() => {
    const b = boardBounds(board);
    const key = `${side}|${[b.min.x, b.min.y, b.max.x, b.max.y].map((v) => v.toFixed(3)).join(",")}`;
    if (key !== fittedFor.current) (fittedFor.current = key), (userMoved.current = false);
    else if (userMoved.current) return;
    fit();
  }, [board, side]);
  // Redraw the overlay when markers, overlays or highlights change.
  useEffect(() => three.current?.render(), [markers, overlays, highlight, highlightColor]);

  /** What the ray under a screen point hits, and where (for the other people's screens, Q0584): beside the board, in its plane. */
  const lookAt = (clientX: number, clientY: number): { hit?: Hit | { net: string } | undefined; at?: PointedAt } => {
    const t = three.current;
    if (!t) return {};
    const r = glCanvas.current!.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, t.camera);
    const targets: THREE.Object3D[] = [...objects.faces];
    if (showingStep && stepMatch) targets.push(stepMatch.group);
    else {
      targets.push(objects.boxes);
      if (partModels) targets.push(partModels.group);
    }
    let at: PointedAt | undefined;
    for (const hit of ray.intersectObjects(targets, true)) {
      if (!hit.object.visible) continue;
      at ??= { x: hit.point.x, y: -hit.point.y, z: hit.point.z };
      const face = hit.object.userData.face as Side | undefined;
      if (face) {
        // Board face: the same hit test as the 2D view.
        const p = { x: hit.point.x, y: -hit.point.y };
        const h = hitTest(board, p, face, 0.2);
        if (h) return { hit: h, at };
        continue;
      }
      if (hit.object.userData.refdes) return { hit: { refdes: hit.object.userData.refdes as string }, at };
      // An unmatched STEP part: look through it to the board.
    }
    if (!at) {
      const z = (Math.sign(t.camera.position.z) || 1) * (board.thickness / 2), p = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), -z), new THREE.Vector3());
      if (p) at = { x: p.x, y: -p.y, z };
    }
    return at ? { at } : {};
  };

  const down = useRef<{ x: number; y: number } | undefined>(undefined);
  return (
    <div ref={host} className="board-3d" data-side={side} data-step={stepMatch ? `${stepMatch.match.matched.size}/${board.footprints.length}` : ""}>
      <canvas
        ref={glCanvas}
        className="board-canvas"
        // Never the browser's menu (batch 30 e1, D0499): OrbitControls cancels it only while it is on.
        onContextMenu={(e) => e.preventDefault()}
        onPointerDown={(e) => {
          down.current = { x: e.clientX, y: e.clientY };
          // A finger has no hover: where it is put down is where it points.
          if (e.pointerType === "touch" && e.isPrimary) viewer.emitPointer(lookAt(e.clientX, e.clientY).at);
        }}
        onPointerLeave={() => viewer.emitPointer(undefined)}
        onPointerMove={(e) => {
          if (e.buttons) return;
          const { hit: h, at } = lookAt(e.clientX, e.clientY);
          viewer.emitPointer(at);
          live.current.hover = h;
          onHover(h);
        }}
        onPointerUp={(e) => {
          const d = down.current;
          down.current = undefined;
          if (!d || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 4) return;
          const h = lookAt(e.clientX, e.clientY).hit;
          onPick(h && "refdes" in h ? h : undefined);
        }}
        onDoubleClick={() => fit()}
      />
      <canvas ref={overlay} className="board-overlay" aria-hidden />
    </div>
  );
}

/** Per part: drawn as its model (mesh count, world bounds in mm, y up) or as its box. */
function partsIn3d(boxes: Map<string, THREE.Mesh>, models: THREE.Group) {
  const out: Record<string, { as: "model" | "box" | "see-through box" | "none"; colours?: string[]; meshes: number; triangles: number; min: number[]; max: number[] }> = {};
  const round = (v: THREE.Vector3) => [v.x, v.y, v.z].map((n) => Math.round(n * 1000) / 1000);
  models.updateMatrixWorld(true);
  const byRef = new Map<string, THREE.Object3D[]>();
  for (const c of models.children) byRef.set(c.userData.refdes as string, [...(byRef.get(c.userData.refdes as string) ?? []), c]);
  for (const [ref, objs] of byRef) {
    const b = new THREE.Box3();
    let meshes = 0, triangles = 0;
    const colours = new Set<string>();
    for (const o of objs) {
      b.expandByObject(o);
      o.traverse((m) => {
        if (!(m instanceof THREE.Mesh)) return;
        for (const c of (m.userData.colours as (string | null)[] | undefined) ?? []) if (c) colours.add(c);
        meshes++;
        triangles += (m.geometry.index?.count ?? m.geometry.attributes.position!.count) / 3;
      });
    }
    out[ref] = { as: "model", meshes, triangles, min: round(b.min), max: round(b.max), colours: [...colours].sort() };
  }
  for (const [ref, box] of boxes) {
    if (out[ref]) continue;
    box.updateMatrixWorld(true);
    const b = new THREE.Box3().setFromObject(box);
    const look = box.userData.look as string | undefined;
    out[ref] = { as: look === "none" ? "none" : look === "see-through" ? "see-through box" : "box", meshes: look === "none" ? 0 : 1, triangles: look === "none" ? 0 : 12, min: round(b.min), max: round(b.max) };
  }
  return out;
}

/** Board mm → overlay px, through the 3D camera. */
function overlayView(camera: THREE.PerspectiveCamera, board: Board, side: Side, w: number, h: number): OverlayView {
  const project = (p: Point, s: Side = side, z = (s === "top" ? 1 : -1) * (board.thickness / 2 + 0.02)) => {
    const v = new THREE.Vector3(p.x, -p.y, z).project(camera);
    if (v.z > 1 || v.z < -1) return undefined;
    return { x: ((v.x + 1) / 2) * w, y: ((1 - v.y) / 2) * h };
  };
  const b = boardBounds(board);
  const c = { x: (b.min.x + b.max.x) / 2, y: (b.min.y + b.max.y) / 2 };
  const p0 = project(c), p1 = project({ x: c.x + 1, y: c.y });
  return {
    mode: "3d",
    side,
    project,
    anchor: (a) => {
      const r = anchorPoint(board, a);
      // Through-hole pads and points are drawn on the side the camera looks at.
      return r ? project(r.point, "pad" in a && r.side !== side ? side : r.side) : undefined;
    },
    scale: p0 && p1 ? Math.hypot(p1.x - p0.x, p1.y - p0.y) : 1,
  };
}

function useStepState() {
  const viewer = useViewer();
  const [s, setS] = useState(() => viewer.get().step);
  useEffect(() => viewer.subscribe(() => setS(viewer.get().step)), [viewer]);
  return s;
}
