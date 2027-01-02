/**
 * The 3D board scene's parts, shared by the board's 3D view (Board3D.tsx, D0066) and a library
 * footprint's 3D view (Footprint3D.tsx, D0305), so both have the same renderer, lights, camera
 * controls, board body, face textures, part boxes and STEP meshes. World axes: x = board x,
 * y = -board y (board files are y-down), z up; the board's top face at z = +thickness/2.
 */
import type { Board, Point, Side } from "@zhinu/board";
import { colourRuns, materialOf, type OcctResult } from "@qixi/step";
import { freeOrbit, levelUp } from "@qixi/workbench/orbit";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { drawBoard, REAL } from "./draw2d.ts";
import { boardBounds, footprintBody, outlineLoops } from "./geometry.ts";

export const BOX_COLOR = 0x2b2b2e, TP_COLOR = 0xd0d0d0;
/** A part with no 3D model but a known height: a see-through box in this tone (D0392). */
export const BOX_COLOR_SEE = 0x5b8fd9;

export interface Scene3D {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  /** Draw on the next frame (coalesced). */
  render(): void;
  /** The canvas's host changed size. */
  resize(w: number, h: number): void;
  dispose(): void;
}

/** Can this browser draw WebGL at all? (The in-app browser may have it off.) */
export function webglAvailable(): boolean {
  try {
    const c = document.createElement("canvas");
    return !!(c.getContext("webgl2") ?? c.getContext("webgl"));
  } catch {
    return false;
  }
}

/** Renderer, camera, lights and orbit controls on a canvas; `after` runs after each frame (overlays). */
export function createScene(canvas: HTMLCanvasElement, after?: () => void): Scene3D {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(window.devicePixelRatio || 1);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 10000);
  camera.up.set(0, 0, 1);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x444455, 1.6));
  const sun = new THREE.DirectionalLight(0xffffff, 1.6);
  sun.position.set(0.4, -0.6, 1);
  camera.add(sun);
  scene.add(camera);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = false;
  controls.screenSpacePanning = true;
  // Free orbit (Q0002, batch 27 e2): a vertical drag keeps turning over the top and under the board; OrbitControls
  // keeps zoom and pan.
  controls.enableRotate = false;
  let frame = 0, away = false;
  const render = () => {
    if (frame || away) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      renderer.render(scene, camera);
      after?.();
    });
  };
  controls.addEventListener("change", render);
  const unorbit = freeOrbit({ camera, target: controls.target, element: renderer.domElement, enabled: () => controls.enabled, speed: () => controls.rotateSpeed, changed: () => controls.dispatchEvent({ type: "change" }) });
  return {
    renderer, scene, camera, controls, render,
    resize(w, h) {
      // Behind another tab of its window (D0595): it stays as it is, and is drawn when it is back.
      if (!w || !h) return void (away = true);
      away = false;
      renderer.setSize(w, h, false);
      camera.aspect = w / Math.max(1, h);
      camera.updateProjectionMatrix();
      render();
    },
    dispose() {
      cancelAnimationFrame(frame);
      unorbit();
      controls.dispose();
      renderer.dispose();
    },
  };
}

/** A face texture of the board (one side), from the 2D renderer. */
function faceTexture(board: Board, side: Side) {
  const b = boardBounds(board);
  const w = b.max.x - b.min.x, h = b.max.y - b.min.y;
  const ppm = Math.max(4, Math.min(24, 4096 / Math.max(w, h)));
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(w * ppm);
  canvas.height = Math.ceil(h * ppm);
  const ctx = canvas.getContext("2d")!;
  drawBoard(ctx, board, { scale: ppm, ox: -b.min.x * ppm, oy: -b.min.y * ppm, flip: false }, { look: "real", side, visible: () => true });
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return { tex, w, h, cx: (b.min.x + b.max.x) / 2, cy: (b.min.y + b.max.y) / 2 };
}

function boardBody(board: Board): THREE.Mesh {
  const loops = outlineLoops(board.outline);
  const toShapePts = (pts: Point[]) => pts.map((p) => new THREE.Vector2(p.x, -p.y));
  const outer = loops[0] ?? (() => {
    const b = boardBounds(board);
    return [b.min, { x: b.max.x, y: b.min.y }, b.max, { x: b.min.x, y: b.max.y }];
  })();
  const shape = new THREE.Shape(toShapePts(outer));
  for (const hole of loops.slice(1)) shape.holes.push(new THREE.Path(toShapePts(hole)));
  // Drills, unless there are too many to triangulate quickly (the textures still show them).
  const drills = [...board.footprints.flatMap((f) => f.pads.filter((p) => p.drill).map((p) => ({ at: p.at, r: Math.min(p.drill!.w, p.drill!.h) / 2 }))), ...board.vias.map((v) => ({ at: v.at, r: v.drill / 2 }))];
  if (drills.length <= 1500) {
    for (const d of drills) {
      const path = new THREE.Path();
      path.absarc(d.at.x, -d.at.y, d.r, 0, Math.PI * 2, true);
      shape.holes.push(path);
    }
  }
  const geom = new THREE.ExtrudeGeometry(shape, { depth: board.thickness, bevelEnabled: false, curveSegments: 16 });
  geom.translate(0, 0, -board.thickness / 2);
  return new THREE.Mesh(geom, new THREE.MeshStandardMaterial({ color: REAL.substrate, roughness: 0.8 }));
}

export interface BoardObjects {
  group: THREE.Group;
  body: THREE.Mesh;
  faces: THREE.Mesh[];
  boxes: THREE.Group;
  parts: Map<string, THREE.Mesh>;
}

/** The board body, its two face textures, and a box per part (courtyard / fab outline, `height` tall, 1 mm when unknown). */
export function boardObjects(board: Board): BoardObjects {
  const group = new THREE.Group();
  const body = boardBody(board);
  group.add(body);
  const faces: THREE.Mesh[] = [];
  for (const s of ["top", "bottom"] as const) {
    const f = faceTexture(board, s);
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(f.w, f.h),
      new THREE.MeshStandardMaterial({ map: f.tex, transparent: true, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.55, metalness: 0.1 }),
    );
    mesh.position.set(f.cx, -f.cy, (s === "top" ? 1 : -1) * (board.thickness / 2 + 0.01));
    mesh.userData.face = s;
    faces.push(mesh);
    group.add(mesh);
  }
  const boxes = new THREE.Group();
  const parts = new Map<string, THREE.Mesh>();
  for (const f of board.footprints) {
    if (f.dnp) continue;
    // No 3D model (batch 19 item 4, D0392): height unknown → no box to see (the pads, silkscreen and fab drawing stay
    // visible), only a thin, unseen one so the part can still be picked; height known → a see-through box with its
    // edges, so the pads show through and the mechanical side gets the size. Test points keep their solid stand-in.
    const known = f.height !== undefined && f.height > 0;
    if (f.height !== undefined && f.height <= 0) continue;
    const h = known ? f.height! : 0.2;
    const { box } = footprintBody(f, board);
    const w = box.max.x - box.min.x, d = box.max.y - box.min.y;
    const solid = f.testPoint;
    const mat = new THREE.MeshStandardMaterial({ color: f.testPoint ? TP_COLOR : BOX_COLOR_SEE, roughness: 0.6, emissive: 0x000000, ...(solid ? {} : { transparent: true, opacity: 0.18, depthWrite: false }) });
    if (!known && !solid) mat.visible = false;
    const geom = new THREE.BoxGeometry(w, d, h);
    const mesh = new THREE.Mesh(geom, mat);
    if (known && !solid) mesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(geom), new THREE.LineBasicMaterial({ color: BOX_COLOR_SEE, transparent: true, opacity: 0.7 })));
    mesh.userData.look = solid ? "solid" : known ? "see-through" : "none";
    // Footprint frame (y-down) → world (y-up): centre (u, v) = (cx, -cy), turned by +rotation about z.
    const a = (f.rotation * Math.PI) / 180;
    const u = (box.min.x + box.max.x) / 2, v = -(box.min.y + box.max.y) / 2;
    mesh.position.set(f.at.x + u * Math.cos(a) - v * Math.sin(a), -f.at.y + u * Math.sin(a) + v * Math.cos(a), (f.side === "top" ? 1 : -1) * (board.thickness / 2 + h / 2 + (known ? 0 : 0.01)));
    mesh.rotation.z = a;
    mesh.userData.refdes = f.refdes;
    mesh.userData.estimated = f.height === undefined;
    parts.set(f.refdes, mesh);
    boxes.add(mesh);
  }
  group.add(boxes);
  return { group, body, faces, boxes, parts };
}

/** occt-import-js meshes as three.js meshes (STEP colours, grey when it has none); `owner` tags meshes with a refdes for picking. */
export function stepMeshes(r: OcctResult, owner?: Map<number, string>): THREE.Group {
  const group = new THREE.Group();
  r.meshes.forEach((m, i) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(Array.from(m.attributes.position.array), 3));
    if (m.attributes.normal) g.setAttribute("normal", new THREE.Float32BufferAttribute(Array.from(m.attributes.normal.array), 3));
    g.setIndex(Array.from(m.index.array));
    if (!m.attributes.normal) g.computeVertexNormals();
    // Per-face colours (batch 19 item 7, D0391): one material per colour run, metal-ish for pin tones.
    const runs = colourRuns(m);
    const mats = runs.map((r, k) => {
      g.addGroup(r.start, r.count, k);
      return new THREE.MeshStandardMaterial({ color: r.color ? new THREE.Color(r.color[0], r.color[1], r.color[2]) : new THREE.Color(0x888888), ...materialOf(r.color), emissive: 0x000000, side: THREE.DoubleSide });
    });
    const mesh = new THREE.Mesh(g, mats.length === 1 ? mats[0]! : mats);
    mesh.userData.colours = runs.map((r) => (r.color ? new THREE.Color(r.color[0], r.color[1], r.color[2]).getHexString() : null));
    const refdes = owner?.get(i);
    if (refdes) mesh.userData.refdes = refdes;
    group.add(mesh);
  });
  return group;
}

/** Free a group's geometry, materials and textures. */
export function disposeGroup(group: THREE.Object3D): void {
  group.traverse((o) => {
    if (o instanceof THREE.Mesh) {
      o.geometry.dispose();
      for (const m of (Array.isArray(o.material) ? o.material : [o.material]) as THREE.MeshStandardMaterial[]) {
        m.map?.dispose();
        m.dispose();
      }
    }
  });
}

/**
 * Look at a box (board mm) straight down its normal from the side asked for, fitted (batch 14 item 23, D0337), as
 * KiCad 9.0.8's 3D viewer "View Top" / "View Bottom" do: common/gal/3d/camera.cpp CAMERA::ViewCommand_T1 resets the
 * camera onto the board normal for VIEW3D_TOP and, for VIEW3D_BOTTOM, adds RotateY_T1(179.999°), a turn about the
 * screen's vertical axis, so from below the board reads mirrored left-right with its top edge still up
 * (3d-viewer/3d_canvas/eda_3d_canvas.cpp EDA_3D_CANVAS::SetView3D calls it). It used to be tilted by 20°.
 *
 * The camera's up is the board normal (+Z, the orbit axis), so a camera exactly on the axis has no screen-up;
 * it sits a hair (1e-4 of the distance) towards the board's bottom edge, which fixes screen-up to the board's
 * top edge without a visible tilt, and orbiting starts from there. The distance fits the box's width and height
 * in the window (perspective, like KiCad's default).
 */
export function fitCamera(t: Pick<Scene3D, "camera" | "controls" | "render">, b: { min: Point; max: Point }, side: Side, margin = 1.15, extra = 2, /** Lean towards the bottom edge (sin of the angle): a footprint's 3D view keeps its old 20° (0.35). */ tilt = 0): void {
  const cx = (b.min.x + b.max.x) / 2, cy = -(b.min.y + b.max.y) / 2;
  const w = Math.max(1, b.max.x - b.min.x), h = Math.max(1, b.max.y - b.min.y);
  const tan = Math.tan((t.camera.fov * Math.PI) / 360);
  const aspect = t.camera.aspect > 0 ? t.camera.aspect : 1;
  const dist = Math.max(h / (2 * tan), w / (2 * tan * aspect)) * margin + extra;
  const s = side === "top" ? 1 : -1;
  t.controls.target.set(cx, cy, 0);
  // Stood up again after a free orbit (Q0002): the board normal is up, as the comment above says.
  levelUp(t.camera);
  const lean = Math.max(1e-4, Math.min(0.9, tilt));
  t.camera.position.set(cx, cy - s * dist * lean, s * dist * Math.sqrt(1 - lean * lean));
  t.camera.updateProjectionMatrix();
  t.controls.update();
  t.render();
}
