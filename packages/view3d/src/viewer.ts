/**
 * The 3D view (Niulang D0015, D0016): bodies from their STEP files (read with @qixi/step) placed by their
 * instance transforms, z up, orbit/zoom; B-rep faces highlighted and picked by drawing their triangles again
 * on top; board holes as rings; markers for fit findings. Renders only when something changed (no animation
 * loop), so an idle view costs nothing.
 *
 * Imperative on purpose: React owns the panels and the state; this class owns the three.js scene and tells
 * React what's under the pointer.
 */
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { freeOrbit, levelUp } from "@qixi/workbench/orbit";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import { LineSegments2 } from "three/examples/jsm/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/examples/jsm/lines/LineSegmentsGeometry.js";
import { type BodyColours, type BodyMoves, type BodyView, type Box3, boxInView, fitDistance, unionBox, colourOfFace, type Corner, type InkBody, cornersOf, isCornerRef, compose, type FaceFit, fitFace, flatSize, followFaces, inverse, type MeasureTarget, type MeshEdge, meshEdges, type NamedRef, nearestSnap, placeTarget, type RouteSegment, type SliceLayers, type SnapPoint, snapPoints, type StrengthField, type Transform, type Vec3 } from "@niulang/core";
import { colourVertices } from "./colour-vertices.ts";
import { scaleColour } from "./strength-colours.ts";
import { colourRuns, decodeStepMesh, faceOfTriangle, materialOf, readStep, STEP_MESH_SUFFIX, stepFaces, type OcctMesh, type OcctResult, type StepFace } from "@qixi/step";
import { designedRange } from "./designed.ts";
import { facesInfo, refFaces, type FaceInfo } from "./faces.ts";
import { fetchKbFile } from "./kb-file.ts";
import { SliceScene } from "./slice-scene.ts";
import { knownMeshes } from "./meshes-known.ts";
import { type CubeTarget, ViewCube, viewDir } from "./view-cube.ts";

export interface BodySpec {
  /** Unique per instance and body: `${instance}/${body.id}`. */
  key: string;
  instance: string;
  transform: Transform;
  view: BodyView;
  kind: "board" | "mechanical";
}
export interface HoleSpec {
  key: string;
  ref: string;
  part?: string;
  /** Centre on the board's top face and the axis, in assembly coordinates. */
  at: Vec3;
  dir: Vec3;
  diameter: number;
}
/** A board with no STEP body (the ecc83 demo without kicad-cli): a plate from its outline, so arrows can land on it (Niulang D0041). */
export interface PlateSpec {
  key: string;
  instance: string;
  transform: Transform;
  /** Outline loops in board mm (KiCad, y down); drawn in the item frame (y flipped, underside at z = 0, D0012). */
  outline: [number, number][][];
  thickness: number;
}
/** Where a ray from the screen meets a part (for an arrow's ends). */
export interface PointHit {
  instance: string;
  at: Vec3;
}
export interface MarkerSpec {
  key: string;
  at: Vec3;
  level: "ok" | "warn" | "fail";
}
export type Hit =
  | { kind: "face"; body: string; face: number; info: FaceInfo; ref?: NamedRef }
  | { kind: "hole"; hole: HoleSpec }
  /** An edge near the pointer (edge picking on, Niulang D0103): between two faces of one body. */
  | { kind: "edge"; body: string; edge: MeshEdge; refs: [NamedRef | undefined, NamedRef | undefined] }
  /**
   * A snap point (Measure, D0101): a corner, an edge's middle or a hole's centre, in assembly mm. A corner is picked
   * outside Measure too (batch 18 item 5, Niulang D0137), with where it is on its body and the faces and edges there.
   */
  | { kind: "vertex"; body: string; at: Vec3; what: "corner" | "middle" | "centre"; corner?: Corner }
  /** A kept measurement's line (Measure, Niulang D0123): measured from like an edge. */
  | { kind: "dim"; id: string; from: Vec3; to: Vec3 };

/** What picking finds: faces and holes (the default), edges too (Fillet / Chamfer), edges and snap points (Measure). */
export type PickMode = "faces" | "edges" | "measure";

/** An edge to draw in a colour (hover, picked for a fillet). */
export interface EdgeMark { body: string; edge: number; tone: "hover" | "picked" }

/** A dimension on the view (D0101): a line from → to (a size: its box's three edges), the person's or an agent's. */
export interface DimSpec { id: string; from: Vec3; to: Vec3; box?: [Vec3, Vec3]; via?: Vec3; agent?: boolean; pending?: boolean; /** A kept one: its line can be picked to measure from (D0123). */ pickable?: boolean }

/** Faces to draw in a colour: hover, picked, the other side, findings. */
export interface Highlight {
  body: string;
  faces: number[];
  /** `review`: what an agent just did, in the agents' ink (the review lens, Niulang D0192). */
  tone: "hover" | "picked" | "other" | "fail" | "warn" | "review" | "clash";
}

/** A stroke the view draws in the model (Niulang D0220, 0222): see `setInk3d`. */
export interface Ink3dLine {
  mark?: string;
  stroke?: string;
  points: readonly (readonly number[])[];
  /** A hole mark's drawing again at the hole's other open end. */
  copies?: readonly (readonly (readonly number[])[])[];
  color: string;
  width: number;
  alpha: number;
  through?: boolean;
  lost?: boolean;
  hot?: boolean;
  selected?: boolean;
  /** A text or step number lying on its plane: the picture of it, where (top left, or centre), its plane and size in mm. */
  text?: { canvas: HTMLCanvasElement; at: readonly number[]; normal: readonly number[]; right: readonly number[]; wMm: number; hMm: number; centre: boolean };
}

/** A body shown in another shape than before: where its picked faces are now, or undefined when one isn't surely there (Qixi Q0105). */
export interface Reshaped { key: string; /** The new shape's name (its STEP's hash). */ shape?: string | undefined; follow(faces: readonly number[]): number[] | undefined }

interface LoadedBody {
  spec: BodySpec;
  group: THREE.Group;
  step: OcctResult;
  faces: StepFace[];
  info: FaceInfo[];
  /** ref id → face indices in this reading. */
  refFaces: Map<string, number[]>;
  meshes: THREE.Mesh[];
  /** Fitted faces and edges, made on first need (edge picking, measuring). */
  geo?: { fits: FaceFit[]; edges: MeshEdge[]; snaps: SnapPoint[]; corners: Corner[] };
}

/**
 * A STEP reading's meshes with each B-rep face's colour as Niulang resolves it (Niulang D0227, @niulang/core
 * `colourOfFace`): the refs on each face (`refFaces`) pick it, else the body's, part's, the face's own STEP colour, or
 * the material's. Faces with none keep what they had.
 */
export function paintFaces(step: OcctResult, faces: readonly StepFace[], refFaces: ReadonlyMap<string, readonly number[]>, c: BodyColours): OcctMesh[] {
  const on = new Map<number, string[]>();
  for (const [ref, idx] of refFaces) for (const f of idx) on.set(f, [...(on.get(f) ?? []), ref]);
  // A STEP's own colours come linear (OCCT's Quantity_Color, as occt-import-js gives them); a set colour is sRGB hex:
  // THREE.Color converts both ways, so a set colour and a STEP's look the same.
  const toHex = (rgb: readonly number[] | null | undefined) => (rgb ? `#${new THREE.Color(rgb[0]!, rgb[1]!, rgb[2]!).getHexString()}` : undefined);
  const linear = (hex: string): [number, number, number] => { const c = new THREE.Color(hex); return [c.r, c.g, c.b]; };
  return step.meshes.map((m, mi) => {
    const own = faces.filter((f) => f.mesh === mi);
    const list = m.brep_faces?.length ? m.brep_faces : [{ first: 0, last: m.index.array.length / 3 - 1 }];
    const brep_faces = list.map((bf, local) => {
      const f = own[local];
      const hex = colourOfFace(f ? on.get(f.index) ?? [] : [], c, toHex(bf.color ?? m.color));
      return { ...bf, color: hex ? linear(hex) : (bf.color ?? null) };
    });
    return { ...m, brep_faces };
  });
}

// Keyed by path and the body's STEP hash: a re-padded body (same path, new geometry, Niulang D0029) is read again.
const cache = new Map<string, Promise<OcctResult>>();

/** How each body came in, for tests and the report: from a mesh, or read from its STEP here (occt-import-js). */
export const loadCounts = { mesh: 0, step: 0 };

export const loadStep = (path: string, hash = "") => {
  const known = knownMeshes.get(path);
  // The hash the server named too (batch 41 rn): a STEP changed outside (its body record's hash unchanged) gets a new
  // mesh hash from the next open, and the shape kept here for the old one isn't shown again.
  const key = `${path}#${hash}#${typeof known === "string" ? known : ""}`;
  let p = cache.get(key);
  if (!p) {
    // The server's hash when it named one (open), else the body's: the mesh's address names it, so the browser may keep it.
    const v = typeof known === "string" ? known : hash;
    // A hash the server named is the STEP's as it is now (it made the mesh from the file); the body's own is checked only
    // when the server named none (a body record's hash a step behind would otherwise send the page back to the STEP).
    p = (known !== false && v ? loadMesh(path, v, typeof known === "string" ? "" : hash) : Promise.resolve(undefined)).then((m) => {
      if (m) {
        loadCounts.mesh++;
        return m;
      }
      // An STL, OBJ or 3MF (Niulang 0242) is read on the server only: occt-import-js reads none of them.
      if (/\.(stl|obj|3mf)$/i.test(path)) throw new Error(`${path.split("/").pop()} couldn't be shown: the server made no view of it.`);
      // The fallback (no mesh could be made on the server): occt-import-js, downloaded only now.
      loadCounts.step++;
      return fetchKbFile(path).then(readStep);
    });
    p.catch(() => cache.delete(key)); // a failed read is tried again next time
    cache.set(key, p);
  }
  return p;
};

/**
 * A STEP's mesh (`<step>.mesh`, Niulang D0113, 0238), as the STEP reading the rest of the view works on: the engine's
 * `NLMESH1` of a built body, or the server's `NLMESH2` (occt-import-js's whole reading: meshes, face ranges, colours).
 * Fetched by the STEP hash (`?v=`), which the server answers as cacheable for good when it is the mesh's; used only
 * when its hash is the body's (`want`; none: the one the server named).
 */
async function loadMesh(path: string, v: string, want: string): Promise<OcctResult | undefined> {
  try {
    const m = decodeStepMesh(await fetchKbFile(`${path}${STEP_MESH_SUFFIX}`, v));
    if (m.stepHash !== v || (want && m.stepHash !== want)) return undefined;
    return m.result;
  } catch {
    return undefined;
  }
}

/** A typed array as it is (no copy, Niulang D0113), anything else copied into one. */
const f32 = (a: ArrayLike<number>) => (a instanceof Float32Array ? a : Float32Array.from(a));

/** A theme variable, read in the view's own window (a pop-out follows the main window's theme, Niulang D0025). */
/** Empty a group, its shapes and materials freed. */
function dropGroup(g: THREE.Group) {
  g.traverse((c) => {
    if (!(c instanceof THREE.Mesh || c instanceof THREE.LineSegments || c instanceof THREE.Line)) return;
    (c.geometry as THREE.BufferGeometry).dispose();
    (c.material as THREE.Material).dispose();
  });
  g.clear();
}
/** A theme colour as the view's own element has it: the window it sits in may wear another palette than the page (`data-palette`, Qixi Q0086). */
const css = (el: Element, name: string) => (el.ownerDocument.defaultView ?? window).getComputedStyle(el).getPropertyValue(name).trim() || "#888";

/** One swing of a natural frequency's shape, there and back (a choice: slow enough to follow). */
const SWING_MS = 2400;

/** The camera as getCamera gives it (kept across a move to a pop-out). */
export type ViewerCamera = { position: readonly number[]; target: readonly number[]; up?: readonly number[]; fov?: number };

export class Viewer {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(40, 1, 0.1, 5000);
  private controls: OrbitControls;
  private unorbit: () => void;
  private root = new THREE.Group();
  private overlay = new THREE.Group();
  /** Drawn in the view by a layer of its own (the breadboard and its run, Niulang 0257): counted by Fit, never picked here. */
  readonly extra = new THREE.Group();
  private bodies = new Map<string, LoadedBody>();
  /** The bodies last shown, also while nothing is (the breadboard over them): what picked face numbers are of. */
  private lastShown = new Map<string, LoadedBody>();
  private holes = new Map<string, { spec: HoleSpec; mesh: THREE.Mesh }>();
  private markers = new THREE.Group();
  private plates = new Map<string, { spec: PlateSpec; mesh: THREE.Mesh }>();
  private ghost = new THREE.Group();
  /** Draw to model's reading (Niulang D0043): the sketch on the face and where the feature would end, as lines. */
  private drawGhost = new THREE.Group();
  /** Open sketches on their planes (Niulang D0055). */
  private sketchLines = new THREE.Group();
  /** Ink embedded in 3D (Niulang D0220): strokes of other cameras drawn in the model (on faces, symbols, hung notes). */
  private ink3d = new THREE.Group();
  private inkAccent: string | undefined;
  /** Bodies in the view's frame for the ink reader, per loaded body (a new show() makes new ones). */
  /** Keyed on the body and its pose: setPose (a joint driven, Play) moves bodies in place, so a moved body is read anew. */
  private inkBodyCache = new WeakMap<LoadedBody, { m: THREE.Matrix4; ib: InkBody }>();
  /** The section view (Niulang D0168): the cut plane, and per body the stencil passes and the cap. */
  private section?: { normal: Vec3; offset: number };
  private sectionParts = new THREE.Group();
  /** Where bodies overlap (the clash check, Niulang D0090): lit red, seen through the parts. */
  private clashes = new THREE.Group();
  /** Cable routes (Qixi Q0025): each branch a tube along its rounded centreline, a ball at each breakout. */
  private routes = new THREE.Group();
  /** The strength simulation's coloured surface and its load arrows (Niulang 0251). */
  private strength = new THREE.Group();
  private loadArrows = new THREE.Group();
  private strengthOf: string | undefined;
  /** A route's free waypoints as handles to drag (Qixi Q0025, batch 33 n2). */
  private routeHandles = new THREE.Group();
  private handleDrag: { route: string; point: string; plane: THREE.Plane; at: Vec3 } | undefined;
  private onHandleMove: ((route: string, point: string, at: Vec3, done: boolean) => void) | undefined;
  /** The next click picks a point for a route's end (batch 33 n2), instead of what a click does otherwise. */
  private pickNext: ((hit: PointHit | undefined) => void) | undefined;
  private raycaster = new THREE.Raycaster();
  private frame = 0;
  private seeThrough = true;
  private hidden = new Set<string>();
  private lastHighlights: Highlight[] = [];
  private lastHoleTones = new Map<string, Highlight["tone"]>();
  /** Edge marks and dimensions (Niulang D0101, D0103): drawn over the bodies. */
  private edgeLines = new THREE.Group();
  private dims = new THREE.Group();
  /** Measure's snap dots (batch 17 item 5). */
  private snapDots = new THREE.Group();
  private pickMode: PickMode = "faces";
  private cornersFirst = false;
  /** Corners picked outside Measure (batch 18 item 5); off while Fillet / Chamfer or a direct edit takes the clicks. */
  private cornerPick = true;
  private lastEdgeMarks: EdgeMark[] = [];
  private lastDims: DimSpec[] = [];
  private resize: ResizeObserver;
  /** It has had a size. */
  private sized = false;
  private generation = 0;
  private framed = false;
  onHover?: (hit: Hit | undefined, at: { x: number; y: number }) => void;
  onClick?: (hit: Hit | undefined, shift: boolean, at: { x: number; y: number }) => void;
  /** A click near ink on the view (Niulang 0222): true when the ink took it (it is selected, no face is). */
  onInkClick?: (at: { x: number; y: number }, shift: boolean) => boolean;
  /** A right-click near ink (Niulang 0222): true when the ink opened its menu. */
  onInkMenu?: (at: { x: number; y: number }, client: { x: number; y: number }) => boolean;
  /** Right-click on a face (Niulang D0227): its menu (Colour…); true when shown. `client`: page pixels (the menu is fixed). */
  onFaceMenu?: (hit: Extract<Hit, { kind: "face" }>, client: { x: number; y: number }) => boolean;
  /** Is there ink under this point (Niulang 0222): a right-click there is the ink's (its menu), not a face pick. */
  inkAt?: (at: { x: number; y: number }) => boolean;
  /** Parts were moved for show, or put back (`setPose`): for the ink on them. */
  onPose?: () => void;
  /** The camera moved (orbit, zoom, Fit view, a restored view): for the view's ink (Niulang D0019). */
  onCamera?: () => void;
  /** The view cube's target under the pointer (batch 18 item 12): for the view's foot ("Front · Right · Top corner"). */
  onCubeHover?: (t: CubeTarget | undefined) => void;
  private cube: ViewCube;
  private easing = 0;
  /** A drag of the view's own controls is under way (no hover picks during it, batch 41 r1). */
  private dragging = false;

  private el: HTMLElement;
  /** The window the view is in: the main one, or a pop-out (batch 11 item 8, Niulang D0025). Its frames, size
   * watch and theme are that window's; moving to another window builds a new Viewer there (ViewPanel). */
  private win: Window;

  constructor(el: HTMLElement, opts: { camera?: ViewerCamera } = {}) {
    this.el = el;
    this.win = el.ownerDocument.defaultView ?? window;
    // stencil: the section view's caps (Niulang D0168) count front and back faces behind the cut in the stencil buffer.
    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true, stencil: true });
    this.renderer.setPixelRatio(Math.min(this.win.devicePixelRatio, 2));
    this.renderer.domElement.className = "viewer";
    this.cube = new ViewCube(this.win, this.el);
    this.cube.shrinks = true;
    el.appendChild(this.renderer.domElement);
    this.camera.up.set(0, 0, 1);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.addEventListener("change", () => {
      this.camera.updateMatrixWorld(); // as in setCamera: the labels are placed now, the picture with the next frame
      this.render();
      this.onCamera?.();
    });
    // Free orbit (Q0002, Niulang 0224, batch 27 e2): a vertical drag keeps turning over the top and underneath, the
    // same piece as Zhinü's layout 3D; OrbitControls keeps zoom and pan. The view cube and the ink follow "change".
    this.controls.enableRotate = false;
    this.unorbit = freeOrbit({ camera: this.camera, target: this.controls.target, element: this.renderer.domElement, enabled: () => this.controls.enabled, speed: () => this.controls.rotateSpeed, changed: () => this.controls.dispatchEvent({ type: "change" }) });
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x8a7a66, 1.6));
    const sun = new THREE.DirectionalLight(0xffffff, 1.6);
    sun.position.set(80, -120, 200);
    this.scene.add(sun, this.root, this.extra, this.beforeLayer, this.sectionParts, this.overlay, this.markers, this.ghost, this.drawGhost, this.sketchLines, this.strength, this.loadArrows, this.clashes, this.routes, this.routeHandles, this.edgeLines, this.dims, this.snapDots, this.ink3d);
    this.resize = new (this.win as unknown as typeof globalThis).ResizeObserver(() => { this.fitSize(); this.hoverAgain(); });
    this.resize.observe(el);
    this.fitSize();
    const canvas = this.renderer.domElement;
    // Dragging a route's waypoint (batch 33 n2): in the capture phase, so a press on a handle never orbits or picks.
    canvas.addEventListener("pointerdown", (e) => this.handleDown(e), { capture: true });
    let down: { x: number; y: number } | undefined;
    canvas.addEventListener("pointerdown", (e) => (down = { x: e.clientX, y: e.clientY }));
    canvas.addEventListener("pointermove", (e) => {
      this.resting = undefined;
      const r = canvas.getBoundingClientRect();
      // The view cube (batch 18 item 12): hover lights its face, edge or corner; the model under it isn't picked.
      const px = { x: e.clientX - r.left, y: e.clientY - r.top };
      if (!down && this.cube.contains(px, this.el.clientHeight)) {
        const t = this.cube.pick(px, this.el.clientHeight, this.camera, this.controls.target);
        if (this.cube.setHot(t?.key)) this.render();
        canvas.style.cursor = t ? "pointer" : "";
        this.setSnapDot("hover", undefined);
        this.onHover?.(undefined, px);
        this.onCubeHover?.(t);
        return;
      }
      if (this.cube.setHot(undefined)) { this.render(); this.onCubeHover?.(undefined); canvas.style.cursor = ""; }
      // Orbiting or panning (a button held while the view's own controls are on; batch 41 r1, F22): no hover pick. A
      // pick raycasts every body and its edges, and the hover it sets re-rendered the whole page and repainted the
      // highlights on every pointer move of the drag, which cost more than drawing the frame. The hover clears once
      // when the drag starts and comes back on the next move after it. A tool that turns the controls off (drawing,
      // dragging a handle) still picks while a button is held.
      if (down && e.buttons !== 0 && this.controls.enabled) {
        if (!this.dragging) {
          this.dragging = true;
          this.setSnapDot("hover", undefined);
          this.onHover?.(undefined, px);
        }
        return;
      }
      this.dragging = false;
      this.resting = e;
      const hit = this.covered || this.sliced ? undefined : this.pick(e);
      this.setSnapDot("hover", hit?.kind === "vertex" ? hit.at : undefined);
      this.onHover?.(hit, { x: e.clientX - r.left, y: e.clientY - r.top });
    });
    canvas.addEventListener("pointerleave", () => { this.resting = undefined; this.setSnapDot("hover", undefined); this.onHover?.(undefined, { x: 0, y: 0 }); if (this.cube.setHot(undefined)) { this.render(); this.onCubeHover?.(undefined); } });
    canvas.addEventListener("pointerup", (e) => {
      // A click, not the end of an orbit.
      const r = canvas.getBoundingClientRect();
      const px = { x: e.clientX - r.left, y: e.clientY - r.top };
      const click = down && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 4;
      // A click on the cube looks from there (a drag on it is the view's own orbit, so both turn the same way).
      if (click && this.cube.contains(px, this.el.clientHeight)) {
        const t = this.cube.pick(px, this.el.clientHeight, this.camera, this.controls.target);
        if (t) this.lookFrom(t.dir);
      } else if (click && e.button === 0 && this.onInkClick?.(px, e.shiftKey)) {
        // the ink took it (Niulang 0222)
      } else if (click && e.button === 2 && this.inkAt?.(px)) {
        // a right-click on ink opens the ink's menu (contextmenu), not a face's card
      } else if (click && e.button === 2 && this.onFaceMenu && this.pick(e)?.kind === "face") {
        // a right-click on a face opens its menu (Colour…, Niulang D0227) at contextmenu, not its card
      } else if (click && !this.covered && !this.sliced) this.onClick?.(this.pick(e), e.shiftKey, px);
      down = undefined;
    });
    canvas.addEventListener("contextmenu", (e) => {
      const r = canvas.getBoundingClientRect();
      const at = { x: e.clientX - r.left, y: e.clientY - r.top };
      if (this.onInkMenu?.(at, { x: e.clientX, y: e.clientY })) { e.preventDefault(); return; }
      const hit = this.onFaceMenu ? this.pick(e as PointerEvent) : undefined;
      if (hit?.kind === "face" && this.onFaceMenu?.(hit, { x: e.clientX, y: e.clientY })) e.preventDefault();
      // Never the browser's menu over the 3D view (Zhinü batch 30 e1, D0499): OrbitControls cancels it only while it is
      // on, so with orbit off (an arrow being drawn) a right-press showed it.
      e.preventDefault();
    });
    this.applyTheme();
    if (opts.camera) {
      this.setCamera(opts.camera);
      this.framed = true;
    }
  }

  dispose() {
    if (this.frame) this.win.cancelAnimationFrame(this.frame);
    if (this.easing) this.win.cancelAnimationFrame(this.easing);
    this.cube.dispose();
    this.resize.disconnect();
    this.unorbit();
    this.controls.dispose();
    this.renderer.dispose();
    // The graphics memory goes now, not when the browser collects the canvas: a page keeps only some 16 contexts, and
    // Zhinü's windows open and close many times (Qixi Q0089).
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
  }

  /** Re-read the theme variables (after light/dark changes). */
  applyTheme() {
    this.scene.background = new THREE.Color(css(this.el, "--bg"));
    this.cube.applyTheme();
    this.paint(this.lastHighlights, this.lastHoleTones);
    this.paintEdges(this.lastEdgeMarks);
    this.setDimensions(this.lastDims);
    if (this.sliceOf) { const { s, colours, at } = this.sliceOf; this.setSlice(s, colours); this.setSliceAt(...at); }
  }

  /** Somebody can see it: not behind another tab of its window (Zhinü D0595), where its element has no size. What moves waits meanwhile. */
  get seen(): boolean { return this.el.clientWidth > 0 && this.el.clientHeight > 0; }

  private fitSize() {
    // Behind another tab: the camera and the picture's size stay as they are; it is drawn when it is back.
    if (!this.seen && this.sized) return;
    this.sized = this.seen;
    const w = this.el.clientWidth || 1, h = this.el.clientHeight || 1;
    this.el.dataset["cube"] = this.cube.side(h) === ViewCube.SIZE ? "" : "small"; // its arrows stand round it (niulang.css)
    this.renderer.setSize(w, h, false);
    for (const g of [this.edgeLines, this.dims, this.ink3d]) g.traverse((o) => { const m = (o as THREE.Mesh).material as LineMaterial | undefined; if (m && "resolution" in m) m.resolution.set(w, h); });
    const held = this.holdsAll();
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    if (!held) { /* the person went closer: theirs */ }
    else if (this.inSight && this.easing) this.aim(this.aimTo); // a walkthrough's (Niulang 0260): on its way still
    else if (this.inSight) this.aim(undefined, 0);
    this.onCamera?.(); // the labels and cards over the view sit where the picture is now (a tool's row opening makes it shorter)
    this.render();
  }

  render() {
    if (this.frame) return;
    this.frame = this.win.requestAnimationFrame(() => {
      this.frame = 0;
      if (this.sized && !this.seen) return; // fitSize draws it when it is back
      this.renderer.render(this.scene, this.camera);
      this.cube.draw(this.renderer, this.camera, this.controls.target, this.el.clientWidth || 1, this.el.clientHeight || 1);
    });
  }

  /** Load and show these bodies and holes; resolves when every STEP is read, with the bodies whose shape is another than the one shown before.
   * `unread`: told of each that can't be read, and the others are shown; without it one that can't be read shows nothing new. */
  async show(bodies: BodySpec[], holes: HoleSpec[], { keepCamera = false, plates = [] as PlateSpec[], unread }: { keepCamera?: boolean; plates?: PlateSpec[]; unread?: (spec: BodySpec, why: unknown) => void } = {}): Promise<Reshaped[]> {
    const gen = ++this.generation;
    const loaded = (await Promise.all(bodies.map(async (spec) => {
      try {
        return [{ spec, step: await loadStep(spec.view.step, spec.view.body.stepHash) }];
      } catch (e) {
        if (!unread) throw e;
        unread(spec, e);
        return [];
      }
    }))).flat();
    if (gen !== this.generation) return [];
    this.root.clear();
    this.overlay.clear();
    this.bodies.clear();
    this.moves = undefined;
    this.holes.clear();
    this.plates.clear();
    this.ghost.clear();
    this.beforeLayer.clear();
    this.beforeHidden.clear();
    if (this.beforePlaced) this.posed = undefined;
    this.beforePlaced = false;
    this.el.dataset["before"] = "";
    for (const p of plates) {
      const loop = p.outline[0];
      if (!loop || loop.length < 3) continue;
      const shape = new THREE.Shape(loop.map(([x, y]) => new THREE.Vector2(x, -y)));
      const mesh = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth: p.thickness, bevelEnabled: false }), new THREE.MeshStandardMaterial({ color: 0x2f6b45, roughness: 0.8, metalness: 0.05, side: THREE.DoubleSide }));
      mesh.position.set(...p.transform.translate);
      mesh.quaternion.set(...p.transform.rotate);
      mesh.userData = { plate: p.key };
      this.root.add(mesh);
      this.plates.set(p.key, { spec: p, mesh });
    }
    const colourCount: Record<string, number> = {};
    for (const { spec, step } of loaded) {
      const group = new THREE.Group();
      const t = spec.transform;
      group.position.set(...t.translate);
      group.quaternion.set(...t.rotate);
      const faces = stepFaces(step);
      const info = facesInfo(step, faces);
      const rf = refFaces(spec.view.refs.filter((r) => !isCornerRef(r)), info);
      // Colours set in Niulang (Niulang D0227): each face its own, its feature's, its body's or its part's, over the
      // STEP's own colour of that face; the material's usual colour only where the STEP has none.
      const painted = spec.view.colours ? paintFaces(step, faces, rf, spec.view.colours) : step.meshes;
      const meshes = painted.map((m, i) => {
        const g = new THREE.BufferGeometry();
        // The model's own colours, per B-rep face (Zhinü D0391, batch 19 item 7). One colour: one material of that
        // colour. Several: each vertex carries its face's colour and look, so the mesh is still one draw (batch 41 r1;
        // a run per material cost ~1,200 draw calls a frame on TPS-24-360W). The triangles keep their order (picks).
        const fallback = spec.kind === "board" ? (i === 0 ? 0x2f6b45 : 0x6d6a66) : 0xd8c39a;
        const runs = colourRuns(m);
        const lookOf = (r: (typeof runs)[number]) => ({ ...(r.color ? materialOf(r.color) : { roughness: 0.75, metalness: 0.05 }) });
        const index = m.index.array instanceof Uint32Array ? m.index.array : Uint32Array.from(m.index.array);
        let mat: THREE.MeshStandardMaterial;
        if (runs.length <= 1) {
          g.setAttribute("position", new THREE.BufferAttribute(f32(m.attributes.position.array), 3));
          if (m.attributes.normal) g.setAttribute("normal", new THREE.BufferAttribute(f32(m.attributes.normal.array), 3));
          g.setIndex(new THREE.BufferAttribute(index, 1));
          const r = runs[0];
          mat = new THREE.MeshStandardMaterial({ color: r?.color ? new THREE.Color(r.color[0], r.color[1], r.color[2]) : fallback, ...(r ? lookOf(r) : { roughness: 0.75, metalness: 0.05 }), side: THREE.DoubleSide });
        } else {
          const fb = new THREE.Color(fallback);
          const cv = colourVertices(f32(m.attributes.position.array), m.attributes.normal ? f32(m.attributes.normal.array) : undefined, index, runs, (r) => ({ color: r.color ? [r.color[0], r.color[1], r.color[2]] : [fb.r, fb.g, fb.b], ...lookOf(r) }));
          g.setAttribute("position", new THREE.BufferAttribute(cv.position, 3));
          if (cv.normal) g.setAttribute("normal", new THREE.BufferAttribute(cv.normal, 3));
          g.setIndex(new THREE.BufferAttribute(cv.index, 1));
          g.setAttribute("color", new THREE.BufferAttribute(cv.color, 3));
          mat = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, ...(cv.oneLook ?? { roughness: 0.75, metalness: 0.05 }), side: THREE.DoubleSide });
          if (!cv.oneLook) {
            g.setAttribute("look", new THREE.BufferAttribute(cv.look, 2));
            perVertexLook(mat);
          }
        }
        if (!m.attributes.normal) g.computeVertexNormals();
        const mesh = new THREE.Mesh(g, mat);
        mesh.userData = { body: spec.key, mesh: i };
        group.add(mesh);
        return mesh;
      });
      this.root.add(group);
      this.moves = undefined;
      this.bodies.set(spec.key, { spec, group, step, faces, info, refFaces: rf, meshes });
      // How many colours each body shows (its model's own, Zhinü D0391, and Niulang's, D0227), for tests and tools.
      const own = new Set(painted.flatMap((m) => colourRuns(m).flatMap((r) => (r.color ? [r.color.map((x) => x.toFixed(3)).join(",")] : []))));
      colourCount[spec.key] = own.size;
    }
    this.el.dataset["colours"] = JSON.stringify(colourCount);
    for (const h of holes) {
      const ring = new THREE.Mesh(new THREE.RingGeometry(h.diameter / 2, h.diameter / 2 + 0.9, 32), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4 }));
      ring.position.set(h.at[0], h.at[1], h.at[2] + 0.02);
      ring.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(...h.dir));
      ring.userData = { hole: h.key };
      this.overlay.add(ring);
      this.holes.set(h.key, { spec: h, mesh: ring });
    }
    this.applyLook();
    this.applySection();
    // Keep the camera only once it was framed: an earlier show() superseded before it framed (React's
    // effects run twice in development) would otherwise leave the camera where it started, inside the model.
    if (!keepCamera || !this.framed) this.frameAll();
    // Moved while the shapes were read (a joint driven): the new bodies go where the parts were put, not back.
    if (this.posed) this.walkPose(this.posed);
    this.paint(this.lastHighlights, this.lastHoleTones);
    this.paintEdges(this.lastEdgeMarks);
    this.hoverAgain();
    if (!this.bodies.size) return [];
    const before = this.lastShown;
    this.lastShown = new Map(this.bodies);
    return [...this.bodies].flatMap(([key, now]) => {
      const was = before.get(key);
      return was && was.spec.view.body.id === now.spec.view.body.id && was.step !== now.step ? [{ key, shape: now.spec.view.body.stepHash, follow: (faces: readonly number[]) => followFaces(this.geoOf(was).fits, this.geoOf(now).fits, faces) }] : [];
    });
  }

  /** Faces of a ref in this reading, per body key. */
  facesOfRef(refId: string): { body: string; faces: number[] }[] {
    const out: { body: string; faces: number[] }[] = [];
    for (const [key, b] of this.bodies) {
      const f = b.refFaces.get(refId);
      if (f?.length) out.push({ body: key, faces: f });
    }
    return out;
  }

  /** Every face of an instance's bodies (a clashing part lit whole, the review lens, Niulang D0193). */
  facesOfInstance(instance: string): { body: string; faces: number[] }[] {
    return [...this.bodies].filter(([, b]) => b.spec.instance === instance).map(([key, b]) => ({ body: key, faces: b.faces.map((_f, i) => i) }));
  }

  /** How many faces are lit in a tone now (for the browser tests). */
  litFaces(tone: Highlight["tone"]): number {
    let n = 0;
    for (const [, b] of this.bodies) for (const c of b.group.children) if (c.userData.highlight && c.userData.tone === tone) n += c.userData.faces as number;
    return n;
  }

  /**
   * The review lens's Before (Niulang D0192): these bodies drawn as they were before the agent's changes instead of
   * as they are (an OcctResult: that shape; null: the body is new, so hidden), and these instances where they were.
   * Nothing is reloaded; undefined: back to now.
   */
  /** A mesh of a shape with `tone` "warn" is drawn in the accent colour: what making exact didn't recognise (Niulang 0256). */
  setBefore(shapes: Map<string, OcctResult | null> | undefined, places?: Record<string, Transform>, hide: string[] = []) {
    this.beforeLayer.clear();
    this.beforeHidden.clear();
    for (const [key, b] of this.bodies) {
      const inst = b.spec.instance;
      const shape = shapes?.get(key);
      if (shapes && (shape !== undefined || hide.includes(inst))) this.beforeHidden.add(key);
      if (!shapes || !shape) continue;
      const g = new THREE.Group();
      g.userData = { kind: b.spec.kind };
      const t = places?.[inst] ?? b.spec.transform;
      g.position.set(...t.translate);
      g.quaternion.set(...t.rotate);
      for (const m of shape.meshes) {
        const geo = new THREE.BufferGeometry();
        geo.setAttribute("position", new THREE.BufferAttribute(f32(m.attributes.position.array), 3));
        if (m.attributes.normal) geo.setAttribute("normal", new THREE.BufferAttribute(f32(m.attributes.normal.array), 3));
        geo.setIndex(new THREE.BufferAttribute(m.index.array instanceof Uint32Array ? m.index.array : Uint32Array.from(m.index.array), 1));
        if (!m.attributes.normal) geo.computeVertexNormals();
        // Marked: the accent the kept triangles also light in once the body is made, and never see-through (a faint mark is no label).
        const marked = (m as { tone?: string }).tone === "warn";
        const o = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: marked ? css(this.el, "--accent") : b.spec.kind === "board" ? 0x2f6b45 : 0xd8c39a, roughness: 0.75, metalness: 0.05, side: THREE.DoubleSide }));
        o.userData = { marked };
        g.add(o);
      }
      this.beforeLayer.add(g);
    }
    const placed = !!(shapes && places);
    if (placed || this.beforePlaced) this.setPose(placed ? places : undefined);
    this.beforePlaced = placed;
    this.el.dataset["before"] = shapes ? String(this.beforeLayer.children.length) : "";
    this.applyLook();
  }
  private beforeLayer = new THREE.Group();
  private beforePlaced = false;
  /** Bodies hidden while Before shows (their old shape stands in, or they're new). */
  private beforeHidden = new Set<string>();

  bodyKeys() {
    return [...this.bodies.keys()];
  }

  setSeeThrough(on: boolean) {
    this.seeThrough = on;
    this.applyLook();
  }

  setHidden(keys: string[]) {
    this.hidden = new Set(keys);
    this.applyLook();
  }

  /** Bodies a layer draws instead, since it moves them (a servo's horn in a live run). */
  setDrawnElsewhere(keys: string[]) {
    this.elsewhere = new Set(keys);
    this.applyLook();
  }
  private elsewhere = new Set<string>();
  /** What `extra`'s owner drew is under the pointer, before any body: hover and clicks are its own. */
  covered = false;

  private applyLook() {
    for (const b of this.bodies.values()) {
      b.group.visible = (!!this.roles || !this.hidden.has(b.spec.key)) && !this.beforeHidden.has(b.spec.key) && !this.elsewhere.has(b.spec.key) && this.strengthOf !== b.spec.key && !this.sliced;
      for (const m of b.meshes) {
        const role = this.roles?.(b.spec.instance); // a walkthrough's step (Niulang 0260), instead of See through
        const clear = role ? role === "faint" : this.seeThrough && b.spec.kind === "mechanical";
        for (const mat of (Array.isArray(m.material) ? m.material : [m.material]) as THREE.MeshStandardMaterial[]) {
          mat.transparent = clear;
          mat.opacity = clear ? (role ? 0.13 : 0.32) : 1;
          mat.depthWrite = !clear;
          mat.emissive.set(role === "about" ? css(this.el, "--accent") : "#000");
          mat.emissiveIntensity = role === "about" ? 0.45 : 1;
        }
      }
    }
    for (const p of this.plates.values()) {
      const mat = p.mesh.material as THREE.MeshStandardMaterial, role = this.roles?.(p.spec.instance);
      mat.transparent = role === "faint";
      mat.opacity = role === "faint" ? 0.13 : 1;
      mat.emissive.set(role === "about" ? css(this.el, "--accent") : "#000");
    }
    // The review lens's Before shapes (D0192) see through like the bodies they stand for.
    for (const g of this.beforeLayer.children) {
      const clear = this.seeThrough && g.userData.kind === "mechanical";
      for (const m of g.children as THREE.Mesh[]) {
        const mat = m.material as THREE.MeshStandardMaterial, faint = clear && !m.userData.marked;
        mat.transparent = faint;
        mat.opacity = faint ? 0.32 : 1;
        mat.depthWrite = !faint;
      }
    }
    this.render();
  }

  /**
   * Cut the view with a plane (Niulang D0168): what lies on the normal's side of `offset` (n·p > offset, model mm) is
   * clipped away, and each body's cut is capped. The cap is the usual stencil way (three.js's clipping-stencil
   * example): each body's back faces add 1 and its front faces take 1 off in the stencil buffer where they are
   * behind the plane, so a pixel whose count isn't 0 sees into the solid through the cut, and the cap plane is drawn
   * only there (then sets it back to 0). Undefined: no cut.
   */
  setSection(s: { normal: Vec3; offset: number } | undefined) {
    this.section = s;
    this.applySection();
  }

  /** The current cut, for tests and the tool's row. */
  sectionOf(): { normal: Vec3; offset: number; caps: number } | undefined {
    return this.section ? { ...this.section, caps: this.sectionParts.children.filter((c) => c.userData.cap).length } : undefined;
  }

  /** The range of offsets along `normal` that cut what is shown (its bounding box's corners projected). */
  sectionRange(normal: Vec3): [number, number] | undefined {
    const box = new THREE.Box3();
    for (const b of this.bodies.values()) if (b.group.visible) box.expandByObject(b.group);
    if (box.isEmpty()) return undefined;
    const ds: number[] = [];
    for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) ds.push(x * normal[0] + y * normal[1] + z * normal[2]);
    return [Math.min(...ds), Math.max(...ds)];
  }

  /** The same of everything shown at its designed place: hidden, driven, exploded or in a run, it stays the same. */
  designedRange(normal: Vec3): [number, number] | undefined {
    return designedRange([...[...this.bodies.values()].map((b) => ({ object: b.group, own: b.spec.transform })), ...[...this.plates.values()].map((p) => ({ object: p.mesh, own: p.spec.transform }))], normal);
  }

  private applySection() {
    for (const c of this.sectionParts.children) if (c instanceof THREE.Mesh) (c.material as THREE.Material).dispose();
    this.sectionParts.clear();
    const sec = this.section;
    const n = sec ? new THREE.Vector3(...sec.normal).normalize() : undefined;
    // three keeps points where plane.normal·p + constant ≥ 0: keep n·p ≤ offset.
    const plane = sec && n ? new THREE.Plane(n.clone().negate(), sec.offset) : undefined;
    const planes = plane ? [plane] : [];
    this.renderer.localClippingEnabled = !!plane;
    for (const b of this.bodies.values()) {
      for (const m of b.meshes) for (const mat of (Array.isArray(m.material) ? m.material : [m.material]) as THREE.Material[]) { mat.clippingPlanes = planes; mat.needsUpdate = true; }
    }
    if (plane && n && sec) {
      const range = this.sectionRange(sec.normal);
      const size = range ? Math.max(10, (this.shown()?.size ?? 100) * 2) : 100;
      const capColor = new THREE.Color(css(this.el, "--accent"));
      let order = 1;
      for (const b of this.bodies.values()) {
        if (!b.group.visible) continue;
        const stencil = (side: THREE.Side, op: THREE.StencilOp) => new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, depthTest: false, side, clippingPlanes: planes, stencilWrite: true, stencilFunc: THREE.AlwaysStencilFunc, stencilFail: op, stencilZFail: op, stencilZPass: op });
        const back = stencil(THREE.BackSide, THREE.IncrementWrapStencilOp), front = stencil(THREE.FrontSide, THREE.DecrementWrapStencilOp);
        const g = new THREE.Group();
        g.position.copy(b.group.position);
        g.quaternion.copy(b.group.quaternion);
        for (const m of b.meshes) {
          const mb = new THREE.Mesh(m.geometry, back), mf = new THREE.Mesh(m.geometry, front);
          mb.renderOrder = mf.renderOrder = order;
          g.add(mb, mf);
        }
        this.sectionParts.add(g);
        // Each body's cap right after its own stencil passes, so bodies side by side each get theirs.
        const cap = new THREE.Mesh(new THREE.PlaneGeometry(size, size), new THREE.MeshStandardMaterial({ color: capColor, roughness: 0.9, metalness: 0, side: THREE.DoubleSide, stencilWrite: true, stencilRef: 0, stencilFunc: THREE.NotEqualStencilFunc, stencilFail: THREE.ReplaceStencilOp, stencilZFail: THREE.ReplaceStencilOp, stencilZPass: THREE.ReplaceStencilOp }));
        cap.renderOrder = order + 0.5;
        const c = this.shown()?.c ?? new THREE.Vector3();
        const along = c.dot(n);
        cap.position.copy(c.clone().add(n.clone().multiplyScalar(sec.offset - along)));
        cap.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), n);
        cap.userData = { cap: b.spec.key };
        cap.onAfterRender = (r) => r.clearStencil();
        this.sectionParts.add(cap);
        order += 1;
      }
    }
    this.el.dataset["section"] = sec ? JSON.stringify({ normal: sec.normal, offset: +sec.offset.toFixed(3) }) : "";
    this.render();
  }

  /** Show the view cube or not; without it a click in its corner is the model's. */
  showCube(on: boolean) {
    if (this.cube.shown === on) return;
    this.cube.shown = on;
    if (this.cube.setHot(undefined)) this.onCubeHover?.(undefined);
    this.render();
  }

  /** Is this point of the page on the view cube? */
  overCube(clientX: number, clientY: number): boolean {
    const r = this.renderer.domElement.getBoundingClientRect();
    return this.cube.contains({ x: clientX - r.left, y: clientY - r.top }, this.el.clientHeight);
  }

  /** The ray under a point of the page, for `extra`'s owner. */
  rayAt(clientX: number, clientY: number): THREE.Raycaster {
    const r = this.renderer.domElement.getBoundingClientRect();
    this.raycaster.setFromCamera(new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, 1 - ((clientY - r.top) / r.height) * 2), this.camera);
    return this.raycaster;
  }

  /**
   * What a pointer at a point of the page is on, for another person's view of the same cell (Qixi Q0584): in the own
   * coordinates of the body or board under it (`part`), else of what `extra`'s owner drew, else in the plane through the
   * middle of the view.
   */
  placeAt(clientX: number, clientY: number): { at: Vec3; part?: string } | undefined {
    if (this.overCube(clientX, clientY)) return undefined;
    const ray = this.rayAt(clientX, clientY), parts = new Map<THREE.Object3D, { key: string; frame: THREE.Object3D }>();
    if (!this.sliced) {
      for (const [key, b] of this.bodies) if (b.group.visible) for (const m of b.meshes) parts.set(m, { key, frame: b.group });
      for (const [key, p] of this.plates) parts.set(p.mesh, { key: `plate:${key}`, frame: p.mesh });
    }
    const cut = (h: THREE.Intersection) => [(h.object as THREE.Mesh).material].flat().some((m) => m?.clippingPlanes?.some((c) => c.distanceToPoint(h.point) < 0));
    const first = ray.intersectObjects([...parts.keys()], false).find((h) => !cut(h)), own = parts.size ? undefined : ray.intersectObjects(this.extra.children, true).find((h) => h.object.visible);
    if (first) {
      const p = parts.get(first.object)!;
      return { at: p.frame.worldToLocal(first.point.clone()).toArray() as Vec3, part: p.key };
    }
    const q = own?.point ?? ray.ray.intersectPlane(new THREE.Plane().setFromNormalAndCoplanarPoint(this.camera.getWorldDirection(new THREE.Vector3()), this.controls.target), new THREE.Vector3());
    return q ? { at: q.toArray() as Vec3 } : undefined;
  }
  /** Where such a place is on this screen, as this view has the part now; nothing when the part isn't shown here. */
  placeOn(p: { at: Vec3; part?: string | undefined }): { x: number; y: number } | undefined {
    if (p.part === undefined) return this.project(p.at);
    const body = this.bodies.get(p.part), frame = body ? (body.group.visible ? body.group : undefined) : p.part.startsWith("plate:") ? this.plates.get(p.part.slice(6))?.mesh : undefined;
    return frame && !this.sliced ? this.project(frame.localToWorld(new THREE.Vector3(...p.at)).toArray() as Vec3) : undefined;
  }

  /** How far the nearest body under a point of the page is (mm), for `extra`'s owner: what it drew behind that isn't what is pointed at. */
  depthAt(clientX: number, clientY: number): number {
    const p = this.pickPoint(clientX, clientY);
    return p ? this.camera.position.distanceTo(new THREE.Vector3(...p.at)) : Infinity;
  }

  /** What's shown: its box's centre and diagonal (visible bodies only, so hiding the base and fitting shows the lid). */
  private shownBox(): THREE.Box3 {
    if (this.sliced) return new THREE.Box3(new THREE.Vector3(...this.sliced.box.min), new THREE.Vector3(...this.sliced.box.max));
    const box = new THREE.Box3();
    for (const b of this.bodies.values()) if (b.group.visible) box.expandByObject(b.group);
    for (const p of this.plates.values()) box.expandByObject(p.mesh);
    for (const o of this.extra.children) if (!o.userData["endless"]) box.expandByObject(o);
    return box;
  }
  /** The middle of the parts as they are drawn now and how large they are together (mm), without what stands around them. */
  ofParts(): { middle: Vec3; size: number } | undefined {
    const box = new THREE.Box3();
    for (const b of this.bodies.values()) box.expandByObject(b.group);
    for (const p of this.plates.values()) box.expandByObject(p.mesh);
    return box.isEmpty() ? undefined : { middle: box.getCenter(new THREE.Vector3()).toArray() as Vec3, size: box.getSize(new THREE.Vector3()).length() };
  }
  private shown(): { c: THREE.Vector3; size: number; box: THREE.Box3 } | undefined {
    const box = this.shownBox();
    if (box.isEmpty()) return undefined;
    return { c: box.getCenter(new THREE.Vector3()), size: box.getSize(new THREE.Vector3()).length(), box };
  }
  /**
   * How far away Fit looks from. In a low view (ViewCube.LOW) no further than it takes to have the box's corners in
   * sight with a little room round them: the usual distance leaves the parts a third of the height, too small to aim at.
   * In a view that is taller than wide (a phone) no nearer than that: the usual distance cuts the sides off (Q0210). Low and taller than wide: what the corners need.
   */
  private fitDist(s: { c: THREE.Vector3; size: number; box: THREE.Box3 }, dir: THREE.Vector3): number {
    const usual = s.size * 1.25 * new THREE.Vector3(...Viewer.HOME).length();
    const low = this.el.clientHeight < ViewCube.LOW, tall = this.camera.aspect < 1;
    if (!low && !tall) return usual;
    const away = dir.clone().normalize(), right = new THREE.Vector3(0, 0, 1).cross(away).normalize(), up = away.clone().cross(right);
    const v = 0.85 * Math.tan((this.camera.fov * Math.PI) / 360), h = v * this.camera.aspect, at = new THREE.Vector3();
    let need = 0;
    for (const x of [s.box.min.x, s.box.max.x]) for (const y of [s.box.min.y, s.box.max.y]) for (const z of [s.box.min.z, s.box.max.z]) {
      at.set(x, y, z).sub(s.c);
      need = Math.max(need, at.dot(away) + Math.max(Math.abs(at.dot(up)) / v, Math.abs(at.dot(right)) / h));
    }
    return low && tall ? need : low ? Math.min(usual, need) : Math.max(usual, need);
  }

  /** Fit's direction (front-right-top, a little from the front): the home view. */
  static readonly HOME: Vec3 = [0.55, -0.9, 0.75];

  /**
   * Look from a direction and frame what's shown (the view cube's clicks, its arrows and ⌂, batch 18 item 12): the
   * camera eases there over `ms` (320, the mockup's), the same distance Fit takes.
   */
  lookFrom(dir: readonly number[], ms = 320, fit?: { c: THREE.Vector3; size: number; dist: number; /** From the eye to the nearest of it. */ close: number }) {
    const s = fit ?? this.shown();
    if (!fit) this.aimTo = undefined; // the person turned it: a walkthrough's angle is over
    const to = new THREE.Vector3(...viewDir(dir));
    const target = s?.c ?? this.controls.target.clone();
    const dist = fit ? fit.dist : s ? this.fitDist(s as Parameters<Viewer["fitDist"]>[0], to) : this.camera.position.distanceTo(this.controls.target);
    const from = this.camera.position.clone().sub(this.controls.target);
    const d0 = from.length(), f0 = from.normalize(), t0 = this.controls.target.clone();
    // After a free orbit the camera may be upside down (Q0002): it stands up again on the way, as the cube's views are.
    const u0 = this.camera.up.clone();
    if (s) { this.camera.near = Math.min(s.size / 200, fit ? Math.max(1e-3, fit.close / 2) : Infinity); this.camera.far = Math.max(s.size * 20, dist + s.size * 2); this.camera.updateProjectionMatrix(); }
    const start = this.win.performance.now();
    if (this.easing) this.win.cancelAnimationFrame(this.easing);
    // A frame's time can be from before `start` on a busy page: never backwards from where it stood.
    const step = (now: number) => {
      const k = ms <= 0 ? 1 : Math.max(0, Math.min(1, (now - start) / ms)), e = 1 - Math.pow(1 - k, 3);
      // Along the sphere (directions eased, then made unit), so a half turn doesn't pass through the target.
      const d = f0.clone().lerp(to, e);
      if (d.lengthSq() < 1e-6) d.copy(f0).applyAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI * e);
      d.normalize();
      this.controls.target.copy(t0.clone().lerp(target, e));
      this.camera.position.copy(this.controls.target).addScaledVector(d, d0 + (dist - d0) * e);
      this.camera.up.copy(u0);
      levelUp(this.camera, e);
      this.controls.update();
      this.camera.updateMatrixWorld(); // as in setCamera
      this.render();
      this.onCamera?.();
      this.easing = k < 1 ? this.win.requestAnimationFrame(step) : 0;
    };
    if (ms <= 0) step(start); else this.easing = this.win.requestAnimationFrame(step);
    this.framed = true;
  }

  /** The window it is drawn in: the page's, or a popped out one. */
  get window(): Window { return this.win; }

  /** What a walkthrough keeps in view (Niulang 0260), assembly mm. */
  private inSight: Box3 | undefined;
  private aimTo: Vec3 | undefined;
  private held = true;
  private planes: [number, number] | undefined;
  private roles: ((instance: string) => "about" | "placed" | "faint") | undefined;
  private onTaken: (() => void) | undefined;

  /**
   * A walkthrough's step (Niulang 0260): which parts it is about (lit), which are in place, the rest faint; the box that
   * stays in view. `onTaken`: something else moves the parts now (a driven joint, a motion, the exploded view), so the
   * walkthrough ends. Undefined: over; the parts go back unless something else has them.
   */
  setWalk(w: { roles: (instance: string) => "about" | "placed" | "faint"; box?: Box3 | undefined; onTaken(): void } | undefined) {
    if (w && !this.roles) this.planes = [this.camera.near, this.camera.far];
    this.held = this.holdsAll();
    this.roles = w?.roles;
    this.inSight = w?.box;
    this.onTaken = w?.onTaken;
    if (!w && this.easing) { this.win.cancelAnimationFrame(this.easing); this.easing = 0; }
    if (!w && this.planes) { [this.camera.near, this.camera.far] = this.planes; this.planes = undefined; this.camera.updateProjectionMatrix(); }
    this.applyLook();
  }
  /** Is what it keeps in view all in view (or on its way there)? False: the person went closer, and it stays so until the next step. */
  private holdsAll(): boolean {
    return !this.inSight || (!!this.easing && !!this.aimTo) || boxInView(this.inSight, this.getCamera(), this.camera.fov, this.camera.aspect);
  }
  /** The same step shown again (a change saved): follow it only when all of it was in view. */
  aimAgain(ms = 320) {
    if (this.held) this.aim(undefined, ms);
  }

  /** A walkthrough's own move of the parts (setPose, without ending it). */
  walkPose(transforms: Record<string, Transform> | undefined) {
    const f = this.onTaken;
    this.onTaken = undefined;
    this.setPose(transforms);
    this.onTaken = f;
  }

  /**
   * Turn to `dir` (undefined: the angle it has) and stand where the whole of what `setWalk` keeps in view is in it, in a
   * narrow or low window too. Already in view and no angle asked for: the camera stays where the person put it.
   */
  aim(dir: Vec3 | undefined, ms = 320) {
    const box = this.inSight;
    if (!box) return;
    if (!dir && boxInView(box, this.getCamera(), this.camera.fov, this.camera.aspect)) return;
    const at = this.camera.position.clone().sub(this.controls.target).normalize();
    const to = viewDir(dir ?? (at.toArray() as Vec3)) as Vec3;
    const c = new THREE.Vector3((box.min[0] + box.max[0]) / 2, (box.min[1] + box.max[1]) / 2, (box.min[2] + box.max[2]) / 2);
    this.aimTo = to;
    const size = Math.max(1e-3, Math.hypot(box.max[0] - box.min[0], box.max[1] - box.min[1], box.max[2] - box.min[2]));
    const dist = fitDistance(box, to, [0, 0, 1], this.camera.fov, this.camera.aspect);
    this.lookFrom(to, ms, { c, size, dist, close: dist - to.reduce((s, x, k) => s + (Math.abs(x) * (box.max[k]! - box.min[k]!)) / 2, 0) });
  }

  /** The direction it is looked at from now, for a step's angle. */
  lookNow(): Vec3 {
    return this.camera.position.clone().sub(this.controls.target).normalize().toArray().map((x) => Number(x.toFixed(4))) as Vec3;
  }

  /** Each part's box where the assembly has it, whatever moves it now; a sub-assembly's holds its parts'. */
  partBoxes(instances: readonly { id: string; in?: string }[]): Record<string, Box3> {
    const out: Record<string, Box3> = {};
    const put = (inst: string, o: THREE.Mesh, t: Transform) => {
      if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
      const b = o.geometry.boundingBox!.clone().applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(...t.translate), new THREE.Quaternion(...t.rotate), new THREE.Vector3(1, 1, 1)));
      if (b.isEmpty()) return;
      for (let id: string | undefined = inst; id; id = instances.find((i) => i.id === id)?.in) out[id] = unionBox(out[id], { min: b.min.toArray() as Vec3, max: b.max.toArray() as Vec3 });
    };
    for (const b of this.bodies.values()) for (const m of b.meshes) put(b.spec.instance, m, b.spec.transform);
    for (const p of this.plates.values()) put(p.spec.instance, p.mesh, p.spec.transform);
    return out;
  }

  /** The cube's arrows: turn the view 90° left / right about z, tilt it 45° up / down (snapped to the 90° / 45° steps). */
  turn(how: "left" | "right" | "up" | "down") {
    const d = this.camera.position.clone().sub(this.controls.target).normalize();
    let yaw = Math.atan2(d.y, d.x), pitch = Math.asin(Math.max(-1, Math.min(1, d.z)));
    const q = Math.PI / 2, e = Math.PI / 4;
    // Turn right: the model turns right, so the camera goes round the other way (as a drag to the right, OrbitControls).
    if (how === "left" || how === "right") yaw = (Math.round(yaw / q) + (how === "left" ? 1 : -1)) * q;
    else pitch = Math.max(-q, Math.min(q, (Math.round(pitch / e) + (how === "up" ? 1 : -1)) * e));
    this.lookFrom([Math.cos(pitch) * Math.cos(yaw), Math.cos(pitch) * Math.sin(yaw), Math.sin(pitch)]);
  }

  /** The cube's ⌂: back to Fit's view, eased. */
  home() {
    this.lookFrom(Viewer.HOME);
  }

  /** The cube for the browser tests: where a target is drawn, an axis tip, what's lit. */
  cubeInfo(key?: string): { at?: { x: number; y: number }; hot?: string; rect: { x: number; y: number; size: number }; axes: Record<"X" | "Y" | "Z", { x: number; y: number }> } {
    const h = this.el.clientHeight;
    const at = key ? this.cube.screenOf(key, h, this.camera, this.controls.target) : undefined;
    const hot = this.cube.hotKey();
    return { ...(at ? { at } : {}), ...(hot ? { hot } : {}), rect: this.cube.rect(h), axes: { X: this.cube.axisTip("X", h, this.camera, this.controls.target), Y: this.cube.axisTip("Y", h, this.camera, this.controls.target), Z: this.cube.axisTip("Z", h, this.camera, this.controls.target) } };
  }

  frameAll() {
    const s = this.shown();
    if (!s) return;
    this.framed = true;
    const { c, size } = s;
    this.controls.target.copy(c);
    const dir = new THREE.Vector3(...Viewer.HOME);
    this.camera.position.copy(c).addScaledVector(dir.clone().normalize(), this.fitDist(s, dir));
    levelUp(this.camera);
    this.camera.near = size / 200;
    this.camera.far = size * 20;
    this.camera.updateProjectionMatrix();
    this.controls.update();
    this.camera.updateMatrixWorld(); // as in setCamera
    this.render();
    this.onCamera?.();
  }

  /** Moves the camera back, from where it looks now, until everything stays in sight in all these places (a motion's, Niulang 0258). */
  keepInSight(places: Record<string, Transform>[]) {
    const box = new THREE.Box3(), at = new THREE.Vector3();
    for (const p of places) {
      this.setPose(p);
      const now = this.shownBox();
      box.union(now);
    }
    this.setPose(undefined);
    if (box.isEmpty()) return;
    this.camera.updateMatrixWorld();
    const seen = [box.min.x, box.max.x].every((x) => [box.min.y, box.max.y].every((y) => [box.min.z, box.max.z].every((z) => { at.set(x, y, z).project(this.camera); return Math.abs(at.x) < 1 && Math.abs(at.y) < 1; })));
    if (seen) return;
    const ball = box.getBoundingSphere(new THREE.Sphere()), dir = this.camera.position.clone().sub(this.controls.target).normalize();
    const half = (this.camera.fov * Math.PI) / 360, narrow = Math.min(half, Math.atan(Math.tan(half) * this.camera.aspect));
    this.controls.target.copy(ball.center);
    this.camera.position.copy(ball.center).addScaledVector(dir, ball.radius / Math.sin(narrow));
    this.camera.near = ball.radius / 100;
    this.camera.far = ball.radius * 40;
    this.camera.updateProjectionMatrix();
    this.controls.update();
    this.camera.updateMatrixWorld(); // as in setCamera
    this.render();
    this.onCamera?.();
  }

  /** Draw highlights (faces) and hole colours; markers for findings. */
  paint(highlights: Highlight[], holeTones: Map<string, Highlight["tone"]>, markers: MarkerSpec[] = this.lastMarkers) {
    this.lastHighlights = highlights;
    this.lastHoleTones = holeTones;
    this.lastMarkers = markers;
    // The old highlights' geometry and material go with them (batch 41 r1: every hover made new ones and kept the old
    // ones' GPU buffers until the page closed).
    for (const [, b] of this.bodies) for (const c of [...b.group.children]) if (c.userData.highlight) { b.group.remove(c); disposeMesh(c); }
    const tone: Record<Highlight["tone"], string> = { hover: css(this.el, "--accent-blue"), picked: css(this.el, "--accent"), other: css(this.el, "--accent-pink"), fail: css(this.el, "--bad"), warn: css(this.el, "--warn"), review: css(this.el, "--agent-ink"), clash: css(this.el, "--bad") };
    for (const h of highlights) {
      const b = this.bodies.get(h.body);
      if (!b || !h.faces.length) continue;
      const pos: number[] = [];
      for (const fi of h.faces) {
        const f = b.faces[fi];
        if (!f) continue;
        const m = b.step.meshes[f.mesh]!, p = m.attributes.position.array, idx = m.index.array;
        for (let t = f.first; t <= f.last; t++) for (let k = 0; k < 3; k++) { const i = idx[t * 3 + k]! * 3; pos.push(p[i]!, p[i + 1]!, p[i + 2]!); }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      const mat = new THREE.MeshBasicMaterial({ color: tone[h.tone], transparent: true, opacity: h.tone === "hover" ? 0.55 : h.tone === "picked" || h.tone === "review" ? 0.8 : h.tone === "clash" ? 0.35 : 0.5, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, depthTest: h.tone === "hover" || h.tone === "picked" || h.tone === "review" || h.tone === "clash" });
      const mesh = new THREE.Mesh(g, mat);
      mesh.userData = { highlight: true, tone: h.tone, faces: h.faces.length };
      mesh.renderOrder = 2;
      b.group.add(mesh);
    }
    for (const [key, { mesh }] of this.holes) {
      const t = holeTones.get(key);
      (mesh.material as THREE.MeshBasicMaterial).color.set(t ? tone[t] : css(this.el, "--accent-blue"));
      mesh.scale.setScalar(t ? 1.25 : 1);
    }
    for (const c of this.markers.children) disposeMesh(c);
    this.markers.clear();
    for (const m of markers) {
      const s = new THREE.Mesh(new THREE.SphereGeometry(1.6, 20, 12), new THREE.MeshBasicMaterial({ color: m.level === "fail" ? tone.fail : m.level === "warn" ? tone.warn : css(this.el, "--good"), depthTest: false, transparent: true, opacity: 0.9 }));
      s.renderOrder = 3;
      s.position.set(...m.at);
      this.markers.add(s);
    }
    this.render();
  }
  private lastMarkers: MarkerSpec[] = [];

  /** The pointer's last move over the view, while it is there. */
  private resting?: PointerEvent;
  /** What a pointer resting in the view is over, once the model has been read: before, it said nothing until moved again (batch 46 item 1). */
  private hoverAgain() {
    const e = this.resting;
    if (!e || this.dragging) return;
    // Nothing has been drawn since the model came: where everything is now is worked out by a frame, or here.
    this.scene.updateMatrixWorld();
    this.camera.updateMatrixWorld();
    const r = this.renderer.domElement.getBoundingClientRect(), hit = this.pick(e);
    this.setSnapDot("hover", hit?.kind === "vertex" ? hit.at : undefined);
    this.onHover?.(hit, { x: e.clientX - r.left, y: e.clientY - r.top });
  }

  /** What is at a screen point, without anything being picked by it (what one points at while talking, Q0530). */
  hitAt(clientX: number, clientY: number): Hit | undefined {
    const was = this.lastFacePoint;
    const hit = this.pick({ clientX, clientY, shiftKey: false });
    this.lastFacePoint = was;
    return hit;
  }

  private pick(e: Pick<PointerEvent, "clientX" | "clientY" | "shiftKey">): Hit | undefined {
    const r = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    const holes = [...this.holes.values()].map((h) => h.mesh);
    const hh = this.raycaster.intersectObjects(holes, false)[0];
    const targets = [...this.bodies.values()].filter((b) => b.group.visible).flatMap((b) => b.meshes);
    const hit = this.raycaster.intersectObjects(targets, false)[0];
    // Measure snaps first, from every visible body's points (not just the face under the pointer), batch 17 item 5.
    const px = { x: e.clientX - r.left, y: e.clientY - r.top };
    if (this.pickMode === "measure") {
      const snap = this.snapAt(px, targets, this.cornersFirst && !e.shiftKey);
      if (snap) return snap;
      const dim = this.dimAt(px);
      if (dim) return dim;
    } else {
      // Outside Measure (batch 18 item 5, Niulang D0137; Ben, 2026-11-28: "ok i can do it in measure, couldn't do it
      // outside measure"): a corner within the snap radius is the corner; a kept measurement's line is picked too.
      const corner = this.cornerPick ? this.snapAt(px, targets, true) : undefined;
      if (corner) return corner;
      const dim = this.dimAt(px);
      if (dim) return dim;
    }
    // Measure asks the part itself, not a mark on it.
    if (this.pickMode !== "measure" && hh && (!hit || hh.distance <= hit.distance + 0.5)) return { kind: "hole", hole: this.holes.get(hh.object.userData.hole as string)!.spec };
    if (!hit || hit.faceIndex == null) return undefined;
    const b = this.bodies.get(hit.object.userData.body as string)!;
    const f = faceOfTriangle(b.faces, hit.object.userData.mesh as number, hit.faceIndex);
    if (!f) return undefined;
    const ref = b.spec.view.refs.find((x) => b.refFaces.get(x.id)?.includes(f.index));
    const face: Hit = { kind: "face", body: b.spec.key, face: f.index, info: b.info[f.index]!, ...(ref ? { ref } : {}) };
    // Where on the face (the body's own mm): a trim keeps the piece clicked (batch 21 item F, Niulang D0182).
    const local = b.group.worldToLocal(hit.point.clone());
    this.lastFacePoint = [local.x, local.y, local.z];
    if (this.pickMode === "faces") return face;
    return this.nearEdge(b, f.index, { x: e.clientX - r.left, y: e.clientY - r.top }) ?? face;
  }

  /** Edge picking on (Fillet, Chamfer) or Measure's snapping (corners, middles, hole centres) as well. */
  setPickMode(m: PickMode) {
    this.pickMode = m;
    if (m !== "measure") { this.setSnapDot("hover", undefined); this.setSnapDot("picked", undefined); }
  }

  /** Measure with nothing picked yet: corners only, so that a tap on an edge or a rim is the edge, also at its middle. With Shift (a distance from the last thing) everything snaps. */
  setCornersFirst(on: boolean) {
    this.cornersFirst = on;
  }

  /** Corners picked outside Measure on or off (off while a tool that wants faces or edges is on). */
  setCornerPick(on: boolean) {
    this.cornerPick = on;
  }

  /** A body's fitted faces and edges (made once, on first need). */
  private geoOf(b: LoadedBody) {
    if (!b.geo) {
      const edges = meshEdges(b.step.meshes as never, b.faces);
      b.geo = { fits: b.faces.map((f) => fitFace(b.step.meshes as never, f)), edges, snaps: snapPoints(edges), corners: cornersOf(edges) };
    }
    return b.geo;
  }

  /**
   * Measure's snap point near the pointer (corners, edge middles, hole centres), searched over every visible body
   * (niulang-core `nearestSnap`, SNAP_RADIUS_PX) and only where nothing hides it: a ray from the camera to the point
   * meets no part before it.
   */
  private snapAt(px: { x: number; y: number }, targets: THREE.Object3D[], cornersOnly = false): Hit | undefined {
    const w = this.el.clientWidth, h = this.el.clientHeight;
    const cam = this.camera.position;
    let best: { d: number; hit: Hit } | undefined;
    for (const b of this.bodies.values()) {
      if (!b.group.visible) continue;
      b.group.updateMatrixWorld();
      const toWorld = (p: Vec3) => new THREE.Vector3(...p).applyMatrix4(b.group.matrixWorld);
      const project = (p: Vec3) => {
        const v = toWorld(p).project(this.camera);
        return v.z > 1 || v.z < -1 ? undefined : { x: ((v.x + 1) / 2) * w, y: ((1 - v.y) / 2) * h };
      };
      const seen = (p: SnapPoint) => {
        const at = toWorld(p.at);
        const dir = at.clone().sub(cam);
        const far = dir.length();
        this.raycaster.set(cam, dir.normalize());
        const first = this.raycaster.intersectObjects(targets, false)[0];
        return !first || first.distance >= far - Math.max(1e-3, far * 1e-3);
      };
      const geo = this.geoOf(b);
      const s = nearestSnap(cornersOnly ? geo.snaps.filter((p) => p.what === "corner") : geo.snaps, px, project, seen);
      if (s && (!best || s.d < best.d)) {
        const v = toWorld(s.at);
        // Its corner (faces, edges) only outside Measure: Measure takes a point and stays as it was.
        const corner = cornersOnly && this.pickMode !== "measure" && s.what === "corner" ? geo.corners.find((c) => c.at === s.at || c.at.every((x, i) => Math.abs(x - s.at[i]!) < 1e-6)) : undefined;
        best = { d: s.d, hit: { kind: "vertex", body: b.spec.key, at: [v.x, v.y, v.z], what: s.what, ...(corner ? { corner } : {}) } };
      }
    }
    return best?.hit;
  }

  /** A kept measurement's line near the pointer (within 7 px on screen): drawn over the part, so found before faces. */
  private dimAt(px: { x: number; y: number }): Hit | undefined {
    let best: { d: number; spec: DimSpec } | undefined;
    for (const spec of this.lastDims) {
      if (!spec.pickable || spec.box || spec.via) continue;
      const a = this.project(spec.from), b = this.project(spec.to);
      if (!a || !b) continue;
      const d = segDist(px, a, b);
      if (d <= 7 && (!best || d < best.d)) best = { d, spec };
    }
    return best ? { kind: "dim", id: best.spec.id, from: best.spec.from, to: best.spec.to } : undefined;
  }

  /** Measure's dot on a snap point (hover: the one under the pointer; picked: the first click's), none when undefined. */
  setSnapDot(tone: "hover" | "picked", at: Vec3 | undefined) {
    for (const c of [...this.snapDots.children]) if (c.userData.tone === tone) this.snapDots.remove(c);
    if (at) {
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(at, 3));
      const dot = new THREE.Points(g, new THREE.PointsMaterial({ color: css(this.el, tone === "hover" ? "--accent-blue" : "--accent"), size: tone === "hover" ? 11 : 9, sizeAttenuation: false, depthTest: false, transparent: true }));
      dot.renderOrder = 5;
      dot.userData = { tone };
      this.snapDots.add(dot);
    }
    this.render();
  }
  /** The selected corners' dots (batch 18 item 5): every corner in the selection, in --accent. */
  setCornerDots(points: Vec3[]) {
    for (const c of [...this.snapDots.children]) if (c.userData.tone === "selected") this.snapDots.remove(c);
    if (points.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(points.flat(), 3));
      const dots = new THREE.Points(g, new THREE.PointsMaterial({ color: css(this.el, "--accent"), size: 10, sizeAttenuation: false, depthTest: false, transparent: true }));
      dots.renderOrder = 5;
      dots.userData = { tone: "selected", count: points.length };
      this.snapDots.add(dots);
    }
    this.render();
  }

  /** The corner ref at a corner of a body (its point within 1 µm… 0.01 mm), if it has been named. */
  cornerRefAt(key: string, local: Vec3): NamedRef | undefined {
    const b = this.bodies.get(key);
    return b?.spec.view.refs.find((r) => !r.lost && isCornerRef(r) && r.geometry.type === "point" && r.geometry.at.every((x, i) => Math.abs(x - local[i]!) < 0.01));
  }

  /** A body's corners (body mm) with the faces meeting there, for a corner's card and its name (batch 18 item 5). */
  cornersOf(key: string): Corner[] {
    const b = this.bodies.get(key);
    return b ? this.geoOf(b).corners : [];
  }

  /** Where the hover dot is (the e2e tests read it). */
  snapDotAt(tone: "hover" | "picked" | "selected" = "hover"): Vec3 | undefined {
    const d = this.snapDots.children.find((c) => c.userData.tone === tone) as THREE.Points | undefined;
    const a = d?.geometry.getAttribute("position");
    return a ? [a.getX(0), a.getY(0), a.getZ(0)] : undefined;
  }

  /** The edge of the face under the pointer nearest to it on screen, if close (edge picking, Measure's edges). */
  private nearEdge(b: LoadedBody, face: number, px: { x: number; y: number }): Hit | undefined {
    const { edges } = this.geoOf(b);
    const toScreen = (p: Vec3) => {
      const v = new THREE.Vector3(...p).applyMatrix4(b.group.matrixWorld);
      const world: Vec3 = [v.x, v.y, v.z];
      v.project(this.camera);
      return { x: ((v.x + 1) / 2) * this.el.clientWidth, y: ((1 - v.y) / 2) * this.el.clientHeight, world };
    };
    const own = edges.filter((e) => e.faces.includes(face));
    let near: { d: number; e: MeshEdge } | undefined;
    for (const e of own) for (const c of e.chains) {
      for (let i = 1; i < c.length; i++) {
        const a = toScreen(c[i - 1]!), q = toScreen(c[i]!);
        const d = segDist(px, a, q);
        if (d <= 7 && (!near || d < near.d)) near = { d, e };
      }
    }
    if (!near) return undefined;
    const refOf = (fi: number) => b.spec.view.refs.find((x) => !x.lost && b.refFaces.get(x.id)?.includes(fi));
    return { kind: "edge", body: b.spec.key, edge: near.e, refs: [refOf(near.e.faces[0]), refOf(near.e.faces[1])] };
  }

  /** A hit as something to measure, in assembly mm (the same code the server measures with). */
  targetOf(hit: Hit): MeasureTarget | undefined {
    if (hit.kind === "vertex") return { kind: "point", at: hit.at };
    if (hit.kind === "dim") return { kind: "line", from: hit.from, to: hit.to };
    if (hit.kind === "hole") return undefined;
    const b = this.bodies.get(hit.body);
    if (!b) return undefined;
    const t = b.spec.transform;
    if (hit.kind === "edge") return placeTarget({ kind: "edge", edge: hit.edge, ...(hit.refs[0] && hit.refs[1] ? { label: `the edge between ${hit.refs[0].name} and ${hit.refs[1].name}` } : {}) }, t);
    const f = this.geoOf(b).fits[hit.face]!, size = f.surface === "plane" ? flatSize(hit.face, f.normal, this.geoOf(b).edges) : undefined;
    return placeTarget({ kind: "face", face: f, ...(size ? { size } : {}), ...(hit.ref ? { label: hit.ref.name } : {}) }, t);
  }

  /** A body's overall box in assembly mm (its vertices where it is). */
  bodyBox(key: string): [Vec3, Vec3] | undefined {
    const b = this.bodies.get(key);
    if (!b) return undefined;
    b.group.updateMatrixWorld();
    const box = new THREE.Box3();
    for (const m of b.meshes) box.expandByObject(m, true);
    if (box.isEmpty()) return undefined;
    return [[box.min.x, box.min.y, box.min.z], [box.max.x, box.max.y, box.max.z]];
  }

  /** What a body is in the item (the BodySpec), for words and commands. */
  bodySpec(key: string): BodySpec | undefined {
    return this.bodies.get(key)?.spec;
  }

  /** The refs on a face of a body (for a fillet's edges by ref, D0032). */
  refOfFace(key: string, face: number): NamedRef | undefined {
    const b = this.bodies.get(key);
    return b?.spec.view.refs.find((x) => !x.lost && b.refFaces.get(x.id)?.includes(face));
  }

  /** A face's fit (plane / cylinder, normal, radius, box, area) for its card (Niulang D0109). */
  faceFit(key: string, face: number): FaceFit | undefined {
    const b = this.bodies.get(key);
    return b ? this.geoOf(b).fits[face] : undefined;
  }

  /** An edge by its number (an edge card, Niulang D0109). */
  edgeOf(key: string, index: number): MeshEdge | undefined {
    const b = this.bodies.get(key);
    return b ? this.geoOf(b).edges.find((e) => e.index === index) : undefined;
  }

  /** The faces a ref covers on one body (a split ref's pieces). */
  facesOfRefOn(key: string, refId: string): number[] {
    return this.bodies.get(key)?.refFaces.get(refId) ?? [];
  }

  /** The edges of a face (a face picked with the fillet tool: every edge around it). */
  edgesOfFace(key: string, face: number): MeshEdge[] {
    const b = this.bodies.get(key);
    return b ? this.geoOf(b).edges.filter((e) => e.faces.includes(face)) : [];
  }

  /** Draw edges lit: hovered, picked for a fillet or chamfer. */
  paintEdges(marks: EdgeMark[]) {
    this.lastEdgeMarks = marks;
    this.edgeLines.clear();
    const w = this.el.clientWidth || 1, h = this.el.clientHeight || 1;
    for (const m of marks) {
      const b = this.bodies.get(m.body);
      const e = b && this.geoOf(b).edges[m.edge];
      if (!b || !e) continue;
      const pos: number[] = [];
      for (const c of e.chains) for (let i = 1; i < c.length; i++) pos.push(...c[i - 1]!, ...c[i]!);
      const g = new LineSegmentsGeometry().setPositions(pos);
      const mat = new LineMaterial({ color: new THREE.Color(css(this.el, m.tone === "hover" ? "--accent-blue" : "--accent")).getHex(), linewidth: m.tone === "hover" ? 4 : 5, depthTest: false, transparent: true });
      mat.resolution.set(w, h);
      const line = new LineSegments2(g, mat);
      line.position.copy(b.group.position);
      line.quaternion.copy(b.group.quaternion);
      line.renderOrder = 12;
      this.edgeLines.add(line);
    }
    this.edgeLines.userData.count = marks.length;
    this.render();
  }

  /** Dimensions on the view (D0101): a line with end ticks; a size, its box's three edges from the low corner. */
  setDimensions(list: DimSpec[]) {
    this.lastDims = list;
    this.dims.clear();
    const w = this.el.clientWidth || 1, h = this.el.clientHeight || 1;
    for (const d of list) {
      const pos: number[] = [];
      const seg = (a: Vec3, b: Vec3) => pos.push(...a, ...b);
      if (d.box) {
        const [lo, hi] = d.box;
        seg(lo, [hi[0], lo[1], lo[2]]);
        seg(lo, [lo[0], hi[1], lo[2]]);
        seg(lo, [lo[0], lo[1], hi[2]]);
      } else if (d.via) { seg(d.from, d.via); seg(d.via, d.to); } else seg(d.from, d.to);
      const g = new LineSegmentsGeometry().setPositions(pos);
      const mat = new LineMaterial({ color: new THREE.Color(css(this.el, d.agent ? "--agent-ink" : "--accent")).getHex(), linewidth: 2, dashed: !!d.pending, dashSize: 1.5, gapSize: 1, depthTest: false, transparent: true });
      mat.resolution.set(w, h);
      const line = new LineSegments2(g, mat);
      if (d.pending) line.computeLineDistances();
      line.renderOrder = 13;
      this.dims.add(line);
      // End dots.
      for (const p of d.box ? [] : [d.from, d.to]) {
        const s = new THREE.Mesh(new THREE.SphereGeometry(0.5, 10, 8), new THREE.MeshBasicMaterial({ color: mat.color, depthTest: false, transparent: true }));
        s.position.set(...p);
        s.renderOrder = 13;
        const size = this.camera.position.distanceTo(s.position) / 160;
        s.scale.setScalar(Math.max(size, 0.05));
        this.dims.add(s);
      }
    }
    this.dims.userData.count = list.length;
    this.render();
  }

  /** For the browser tests: how many dimensions and lit edges are drawn. */
  counts(): { dims: number; edges: number } {
    return { dims: (this.dims.userData.count as number | undefined) ?? 0, edges: (this.edgeLines.userData.count as number | undefined) ?? 0 };
  }

  /** The point of the last face clicked, in its body's mm (a trim's piece to keep, a fill's loop: Niulang D0182). */
  lastFacePoint: Vec3 | undefined;

  /** Where the ray through a screen point (client px) meets a part first: its instance and the point in assembly mm. */
  pickPoint(clientX: number, clientY: number, opts: { skip?: string; preferSolid?: boolean } = {}): PointHit | undefined {
    const r = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    const meshes = [...[...this.bodies.values()].filter((b) => b.group.visible).flatMap((b) => b.meshes), ...[...this.plates.values()].map((p) => p.mesh)];
    const inst = (o: THREE.Object3D) => (o.userData.plate ? this.plates.get(o.userData.plate as string)?.spec.instance : this.bodies.get(o.userData.body as string)?.spec.instance);
    // The first part along the ray, past the one to skip (an arrow's tip goes onto another part: through the board to the standoff under it).
    const hits = this.raycaster.intersectObjects(meshes, false).filter((h) => inst(h.object) && inst(h.object) !== opts.skip);
    // See through on: the enclosure is drawn faint and the board shows through it, so an arrow's tail starts on
    // what looks solid (a board) when the ray meets one behind a see-through part.
    const solid = (o: THREE.Object3D) => !!o.userData.plate || this.bodies.get(o.userData.body as string)?.spec.kind === "board";
    const hit = (opts.preferSolid && this.seeThrough ? hits.find((h) => solid(h.object)) : undefined) ?? hits[0];
    // A board hole is empty in a board's STEP body (kicad-cli's, in its layout's derived/): a ray through it meets no
    // mesh, yet an arrow from a hole is how a board is mated (Niulang D0041). Its disc on the board's top counts as the
    // board, nearer than a mesh behind it (and, see through, before a faint part in front of it); the server reads a point inside the circle as that hole (mates.ts `hitTest`).
    const ray = this.raycaster.ray;
    let disc: { t: number; instance: string; p: THREE.Vector3 } | undefined;
    for (const { spec } of this.holes.values()) {
      const instance = spec.key.slice(0, spec.key.lastIndexOf("/"));
      if (!instance || instance === opts.skip) continue;
      const n = new THREE.Vector3(...spec.dir).normalize(), c = new THREE.Vector3(...spec.at);
      const denom = n.dot(ray.direction);
      if (Math.abs(denom) < 1e-9) continue;
      const t = c.clone().sub(ray.origin).dot(n) / denom;
      if (t <= 0) continue;
      const p = ray.origin.clone().addScaledVector(ray.direction, t);
      if (p.distanceTo(c) > spec.diameter / 2) continue;
      if (!disc || t < disc.t) disc = { t, instance, p };
    }
    // Nearer than the mesh hit, or (see through, as above) a board's hole behind a faint part it isn't solid.
    if (disc && (!hit || disc.t < hit.distance || (opts.preferSolid && this.seeThrough && !solid(hit.object)))) return { instance: disc.instance, at: [disc.p.x, disc.p.y, disc.p.z] };
    if (!hit) return undefined;
    return { instance: inst(hit.object)!, at: [hit.point.x, hit.point.y, hit.point.z] };
  }

  /** Orbit on or off (off while an arrow is drawn). */
  setOrbit(on: boolean) {
    this.controls.enabled = on;
  }

  /** The parts of these instances drawn again where a proposal would put them (dashed look: see-through, agent ink); none: no ghost. */
  setGhost(transforms: Record<string, Transform> | undefined) {
    this.ghost.clear();
    if (transforms) {
      const color = css(this.el, "--agent-ink");
      const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.38, depthWrite: false, side: THREE.DoubleSide });
      const edge = new THREE.LineBasicMaterial({ color });
      const place = (o: THREE.Object3D, t: Transform) => { o.position.set(...t.translate); o.quaternion.set(...t.rotate); };
      for (const b of this.bodies.values()) {
        const t = transforms[b.spec.instance];
        if (!t) continue;
        const g = new THREE.Group();
        for (const m of b.meshes) g.add(new THREE.Mesh(m.geometry, mat));
        place(g, t);
        this.ghost.add(g);
      }
      for (const p of this.plates.values()) {
        const t = transforms[p.spec.instance];
        if (!t) continue;
        const g = new THREE.Group();
        g.add(new THREE.Mesh(p.mesh.geometry, mat), new THREE.LineSegments(new THREE.EdgesGeometry(p.mesh.geometry), edge));
        place(g, t);
        this.ghost.add(g);
      }
    }
    this.render();
  }

  /**
   * Put instances somewhere else for now (a driven joint's frame, Niulang D0088): their bodies, plates and hole
   * rings move; none (or an instance left out): back where the assembly has them. Nothing is reloaded, so a
   * slider or Play can call this every frame; the cost is one render.
   */
  setPose(transforms: Record<string, Transform> | undefined) {
    // Something else has nothing to show (the mates were read again): the walkthrough keeps the parts where its step has them.
    if (!transforms && this.onTaken) return;
    // Something else moves the parts: the walkthrough that had them ends (Niulang 0260).
    if (transforms && this.onTaken) { const f = this.onTaken; this.onTaken = undefined; f(); }
    this.posed = transforms;
    const at = (inst: string, own: Transform) => transforms?.[inst] ?? own;
    const place = (o: THREE.Object3D, t: Transform) => { o.position.set(...t.translate); o.quaternion.set(...t.rotate); };
    for (const b of this.bodies.values()) place(b.group, at(b.spec.instance, b.spec.transform));
    for (const p of this.plates.values()) place(p.mesh, at(p.spec.instance, p.spec.transform));
    for (const [key, h] of this.holes) {
      const inst = key.slice(0, key.lastIndexOf("/"));
      const own = this.instanceTransform(inst);
      const t = own && transforms?.[inst];
      // A ring is drawn in assembly mm: move it by how far its instance moved (new × own⁻¹).
      const ring = new THREE.Object3D();
      ring.position.set(h.spec.at[0], h.spec.at[1], h.spec.at[2] + 0.02);
      ring.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(...h.spec.dir));
      ring.updateMatrix();
      if (t && own) {
        const m = (x: Transform) => new THREE.Matrix4().compose(new THREE.Vector3(...x.translate), new THREE.Quaternion(...x.rotate), new THREE.Vector3(1, 1, 1));
        ring.matrix.premultiply(m(t).multiply(m(own).invert()));
      }
      ring.matrix.decompose(h.mesh.position, h.mesh.quaternion, new THREE.Vector3());
    }
    this.moves = undefined;
    this.render();
    this.onPose?.();
  }

  /**
   * The bodies drawn somewhere else than the assembly has them, by ink body id: from there to where they are drawn. The
   * same map until something moves. A body at the assembly's own numbers hasn't moved, however those are rounded.
   */
  inkMoves(): BodyMoves {
    if (this.moves) return this.moves;
    const out = new Map<string, Transform>();
    for (const [key, b] of this.bodies) {
      const own = b.spec.transform, now: Transform = { translate: b.group.position.toArray() as Vec3, rotate: b.group.quaternion.toArray() as Transform["rotate"] };
      // To 1e-5 mm and 1e-6 of the rotation (FITTED: what a mate's solution at rest differs by).
      if (now.translate.every((v, i) => Math.abs(v - own.translate[i]!) < 1e-5) && now.rotate.every((v, i) => Math.abs(v - own.rotate[i]!) < 1e-6)) continue;
      out.set(key, compose(now, inverse(own)));
    }
    return (this.moves = out);
  }
  private moves: BodyMoves | undefined;

  /** What `setPose` was last given, for bodies that come after it. */
  private posed: Record<string, Transform> | undefined;
  /** Are the parts where this `setPose` put them, with nothing after it? */
  isPosed(transforms: Record<string, Transform>): boolean {
    return this.posed === transforms;
  }

  /** An instance's transform as shown (from its first body or plate). */
  private instanceTransform(inst: string): Transform | undefined {
    for (const b of this.bodies.values()) if (b.spec.instance === inst) return b.spec.transform;
    for (const p of this.plates.values()) if (p.spec.instance === inst) return p.spec.transform;
    return undefined;
  }

  /** Where an instance is drawn now (after setPose), for the browser tests. */
  poseOf(inst: string): Transform | undefined {
    for (const b of this.bodies.values()) if (b.spec.instance === inst) return { translate: b.group.position.toArray() as Vec3, rotate: b.group.quaternion.toArray() as Transform["rotate"] };
    for (const p of this.plates.values()) if (p.spec.instance === inst) return { translate: p.mesh.position.toArray() as Vec3, rotate: p.mesh.quaternion.toArray() as Transform["rotate"] };
    return undefined;
  }

  /**
   * The clash check's overlaps (Niulang D0090): each common solid as triangles in assembly mm, lit in --bad with
   * its edges, drawn over the parts so an overlap inside them still shows. None: cleared.
   */
  setClashes(meshes: { position: number[]; index: number[] }[] | undefined) {
    for (const c of this.clashes.children) {
      if (c instanceof THREE.Mesh || c instanceof THREE.LineSegments) c.geometry.dispose();
    }
    this.clashes.clear();
    if (meshes?.length) {
      const bad = css(this.el, "--bad");
      const fill = new THREE.MeshStandardMaterial({ color: bad, emissive: bad, emissiveIntensity: 0.55, transparent: true, opacity: 0.8, depthTest: false, side: THREE.DoubleSide });
      const edge = new THREE.LineBasicMaterial({ color: bad, depthTest: false });
      for (const m of meshes) {
        const g = new THREE.BufferGeometry();
        g.setAttribute("position", new THREE.Float32BufferAttribute(m.position, 3));
        g.setIndex(m.index);
        g.computeVertexNormals();
        const mesh = new THREE.Mesh(g, fill);
        mesh.renderOrder = 12;
        const lines = new THREE.LineSegments(new THREE.EdgesGeometry(g, 30), edge);
        lines.renderOrder = 13;
        this.clashes.add(mesh, lines);
      }
    }
    this.clashes.userData.count = meshes?.length ?? 0;
    this.render();
  }

  /**
   * A strength simulation's answer in colour (Niulang 0251), in the body's place: each point by its stress or its
   * movement as a share of `top`, moved `larger` times its movement (0: where it was), with a ball at the largest and
   * the part's own edges where they were. None: the body again.
   */
  setStrength(x: { body: string; field: StrengthField; by: "stress" | "move" | "heat"; top: number; larger: number; mark: Vec3 } | undefined) {
    if (!x && !this.strengthOf) return;
    this.win.cancelAnimationFrame(this.swinging);
    this.swing = undefined;
    this.el.dataset["swing"] = "";
    dropGroup(this.strength);
    const b = x && this.bodies.get(x.body);
    this.strengthOf = b ? x.body : undefined;
    if (x && b) {
      const { position, move, stress, index } = x.field, n = stress.length;
      const at = new Float32Array(3 * n), colour = new Float32Array(3 * n), c = new THREE.Color();
      let near = 0, best = Infinity;
      for (let i = 0; i < n; i++) {
        for (let k = 0; k < 3; k++) at[3 * i + k] = position[3 * i + k]! + x.larger * move[3 * i + k]!;
        const value = x.by !== "move" ? stress[i]! : Math.hypot(move[3 * i]!, move[3 * i + 1]!, move[3 * i + 2]!);
        c.setRGB(...scaleColour(x.top > 0 ? value / x.top : 0), THREE.SRGBColorSpace).toArray(colour, 3 * i);
        const d = Math.hypot(position[3 * i]! - x.mark[0], position[3 * i + 1]! - x.mark[1], position[3 * i + 2]! - x.mark[2]);
        if (d < best) { best = d; near = i; }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.BufferAttribute(at, 3));
      g.setAttribute("color", new THREE.BufferAttribute(colour, 3));
      g.setIndex(index);
      // Unlit, so a colour on the part is the colour on the scale; the part's own edges give it its shape.
      this.strength.add(new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 })));
      for (const m of b.meshes) this.strength.add(new THREE.LineSegments(new THREE.EdgesGeometry(m.geometry, 30), new THREE.LineBasicMaterial({ color: css(this.el, "--muted") })));
      g.computeBoundingSphere();
      const ball = new THREE.Mesh(new THREE.SphereGeometry(g.boundingSphere!.radius * 0.018, 16, 12), new THREE.MeshBasicMaterial({ color: css(this.el, "--bad"), depthTest: false }));
      ball.position.fromArray(at, 3 * near);
      ball.renderOrder = 14;
      this.strength.add(ball);
      this.strength.position.copy(b.group.position);
      this.strength.quaternion.copy(b.group.quaternion);
      this.swing = { g, ball, near, position, move, larger: x.larger };
    }
    this.el.dataset["strength"] = b ? x!.by : "";
    this.applyLook();
  }
  private swing: { g: THREE.BufferGeometry; ball: THREE.Mesh; near: number; position: number[]; move: number[]; larger: number } | undefined;
  private swinging = 0;
  /**
   * The movement `setStrength` drew, swinging there and back slowly, as a part does at a natural frequency (Niulang 0261);
   * `false`: held still at its furthest. One swing takes SWING_MS, whatever the frequency: the rows say so.
   */
  swingStrength(on: boolean) {
    this.win.cancelAnimationFrame(this.swinging);
    const w = this.swing;
    this.el.dataset["swing"] = w && on ? "1" : "";
    if (!w) return;
    const at = w.g.getAttribute("position") as THREE.BufferAttribute, to = at.array as Float32Array;
    const draw = (share: number) => {
      const f = share * w.larger;
      for (let i = 0; i < to.length; i++) to[i] = w.position[i]! + f * w.move[i]!;
      at.needsUpdate = true;
      w.ball.position.fromArray(to, 3 * w.near);
      this.render();
    };
    if (!on) return draw(1);
    const t0 = this.win.performance.now();
    const tick = (t: number) => {
      if (this.seen) draw(Math.sin((2 * Math.PI * (t - t0)) / SWING_MS));
      this.swinging = this.win.requestAnimationFrame(tick);
    };
    this.swinging = this.win.requestAnimationFrame(tick);
  }

  /**
   * A slice on the printer (Qixi Q0094, Q0103; slice-scene.ts) instead of the part: `colours` are its kinds' theme
   * variables, in `SLICE_KINDS`' order. The camera takes in the whole printer the first time, and goes back to where it
   * was with none.
   */
  setSlice(s: SliceLayers | undefined, colours: readonly string[] = []) {
    if (!s && !this.sliced) return;
    if (this.sliced) { this.scene.remove(this.sliced.group); this.sliced.dispose(); }
    const first = !this.sliced;
    this.sliceOf = s && { s, colours, at: this.sliceOf?.at ?? [Infinity, 1] };
    this.sliced = undefined;
    if (s) {
      const c = (v: string) => new THREE.Color(css(this.el, v));
      this.sliced = new SliceScene(s, { kinds: colours.map(c), plate: c("--bg").lerp(c("--border"), 0.45), grid: c("--border").lerp(c("--muted"), 0.5), space: c("--accent"), nozzle: c("--muted") });
      this.scene.add(this.sliced.group);
      if (first) { this.beforeSlice = { at: this.getCamera(), planes: [this.camera.near, this.camera.far] }; this.inSight = this.sliced.box; this.aim(Viewer.HOME, 0); }
    } else {
      this.inSight = undefined; this.aimTo = undefined;
      if (this.easing) { this.win.cancelAnimationFrame(this.easing); this.easing = 0; }
      const was = this.beforeSlice;
      this.beforeSlice = undefined;
      if (was) { [this.camera.near, this.camera.far] = was.planes; this.camera.updateProjectionMatrix(); this.setCamera(was.at); }
    }
    this.el.dataset["slice"] = this.sliced ? String(this.sliced.layers) : "";
    this.dims.visible = this.edgeLines.visible = this.overlay.visible = this.ink3d.visible = !this.sliced;
    this.applyLook();
    this.render();
  }
  /** Shows the slice up to a point (0 to 1) of its `layer`'s time, a raft's layers counted, with the nozzle there. */
  setSliceAt(layer: number, f = 1) {
    if (!this.sliced || !this.sliceOf) return;
    this.sliceOf.at = [layer, f];
    this.sliced.show(layer, f);
    this.el.dataset["sliceTop"] = String(layer);
    this.render();
  }
  private sliced: SliceScene | undefined;
  /** What `sliced` was made of, for another theme's colours. */
  private sliceOf: { s: SliceLayers; colours: readonly string[]; at: [layer: number, f: number] } | undefined;
  private beforeSlice: { at: ViewerCamera; planes: [number, number] } | undefined;

  /** Arrows ending at loaded faces, the way each load pushes (Niulang 0251), in the accent colour. */
  setLoadArrows(arrows: { at: Vec3; dir: Vec3 }[]) {
    if (!arrows.length && !this.loadArrows.children.length) return;
    dropGroup(this.loadArrows);
    const size = (this.shown()?.size ?? 50) * 0.16;
    for (const a of arrows) {
      const d = new THREE.Vector3(...a.dir).normalize();
      this.loadArrows.add(new THREE.ArrowHelper(d, new THREE.Vector3(...a.at).addScaledVector(d, -size), size, css(this.el, "--accent"), size * 0.3, size * 0.16));
    }
    this.el.dataset["loadArrows"] = String(arrows.length);
    this.render();
  }

  /**
   * The assembly's cable routes (Qixi Q0025, batch 33 n1): each branch a tube of its bundle's diameter along the
   * centreline route.ts made (lines, and round corners sampled every 10°), a ball at each breakout, in the theme's
   * muted colour (a wire colour, as Zhinü draws cables). The engine's swept solid is the same shape (route.get
   * `sweep`); drawing it here from the centreline needs no engine. None: cleared.
   */
  setRoutes(routes: { id: string; branches: { segments: RouteSegment[]; diameter: number }[]; joints: { at: Vec3; diameter: number }[] }[] | undefined) {
    for (const c of this.routes.children) if (c instanceof THREE.Mesh) c.geometry.dispose();
    this.routes.clear();
    let tubes = 0;
    if (routes?.length) {
      const mat = new THREE.MeshStandardMaterial({ color: css(this.el, "--muted"), roughness: 0.6, metalness: 0.05 });
      const v = (p: Vec3) => new THREE.Vector3(p[0], p[1], p[2]);
      for (const r of routes) {
        for (const b of r.branches) {
          if (!b.segments.length || !(b.diameter > 0)) continue;
          const path = new THREE.CurvePath<THREE.Vector3>();
          for (const g of b.segments) {
            if (g.kind === "line") {
              path.add(new THREE.LineCurve3(v(g.from), v(g.to)));
              continue;
            }
            // An arc by its centre: from `from`, turning towards `mid`, through `angle`.
            const c = v(g.center), u = v(g.from).sub(c), m = v(g.mid).sub(c);
            const n = new THREE.Vector3().crossVectors(u, m).normalize();
            const w = new THREE.Vector3().crossVectors(n, u);
            const steps = Math.max(2, Math.ceil(g.angle / (Math.PI / 18)));
            let prev = v(g.from);
            for (let k = 1; k <= steps; k++) {
              const t = (g.angle * k) / steps;
              const p = k === steps ? v(g.to) : c.clone().add(u.clone().multiplyScalar(Math.cos(t))).add(w.clone().multiplyScalar(Math.sin(t)));
              path.add(new THREE.LineCurve3(prev, p));
              prev = p;
            }
          }
          const segs = Math.min(2000, Math.max(8, path.curves.length * 2));
          const mesh = new THREE.Mesh(new THREE.TubeGeometry(path as unknown as THREE.Curve<THREE.Vector3>, segs, b.diameter / 2, 16, false), mat);
          mesh.userData = { route: r.id };
          this.routes.add(mesh);
          tubes++;
        }
        for (const j of r.joints) {
          const ball = new THREE.Mesh(new THREE.SphereGeometry(j.diameter / 2, 16, 12), mat);
          ball.position.copy(v(j.at));
          this.routes.add(ball);
        }
      }
    }
    this.routes.userData.count = tubes;
    this.render();
  }

  /**
   * Waypoints to drag (Qixi Q0025, batch 33 n2): a small ball at each, in the accent colour. A press on one starts a
   * drag in the plane through it facing the camera; `onMove` hears every move (`done` false: to redraw the route
   * there) and the release (`done` true: to store it). None: no handles.
   */
  setRouteHandles(handles: { route: string; point: string; at: Vec3; size: number }[] | undefined, onMove?: (route: string, point: string, at: Vec3, done: boolean) => void) {
    for (const c of this.routeHandles.children) if (c instanceof THREE.Mesh) c.geometry.dispose();
    this.routeHandles.clear();
    this.onHandleMove = onMove;
    if (handles?.length) {
      const mat = new THREE.MeshBasicMaterial({ color: css(this.el, "--accent"), depthTest: false, transparent: true, opacity: 0.9 });
      for (const h of handles) {
        const ball = new THREE.Mesh(new THREE.SphereGeometry(Math.max(1, h.size), 16, 12), mat);
        ball.position.set(h.at[0], h.at[1], h.at[2]);
        ball.renderOrder = 10;
        ball.userData = { route: h.route, point: h.point };
        this.routeHandles.add(ball);
      }
    }
    this.routeHandles.userData.count = handles?.length ?? 0;
    this.render();
  }

  /** How many waypoint handles are shown (for tests), and where one is on screen (client px). */
  routeHandleCount(): number {
    return (this.routeHandles.userData.count as number | undefined) ?? 0;
  }

  /** The next click on the model, as pickPoint answers it (undefined: off the model); Escape-free: call again with undefined to cancel. */
  pickOnce(cb: ((hit: PointHit | undefined) => void) | undefined) {
    this.pickNext = cb;
    this.renderer.domElement.style.cursor = cb ? "crosshair" : "";
  }

  private handleDown(e: PointerEvent) {
    if (e.button === 0 && this.pickNext) {
      const cb = this.pickNext;
      e.stopImmediatePropagation();
      e.preventDefault();
      const up = (ev: PointerEvent) => {
        this.win.removeEventListener("pointerup", up);
        if (Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) > 4) return; // a drag: still waiting
        this.pickOnce(undefined);
        cb(this.pickPoint(ev.clientX, ev.clientY));
      };
      this.win.addEventListener("pointerup", up);
      return;
    }
    if (e.button !== 0 || !this.routeHandles.children.length || !this.onHandleMove) return;
    const canvas = this.renderer.domElement;
    const r = canvas.getBoundingClientRect();
    const ray = (ev: PointerEvent) => {
      this.raycaster.setFromCamera(new THREE.Vector2(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1), this.camera);
      return this.raycaster;
    };
    const hit = ray(e).intersectObjects(this.routeHandles.children, false)[0];
    if (!hit) return;
    e.stopImmediatePropagation();
    e.preventDefault();
    const ball = hit.object as THREE.Mesh;
    const normal = this.camera.getWorldDirection(new THREE.Vector3());
    this.handleDrag = { route: ball.userData.route as string, point: ball.userData.point as string, plane: new THREE.Plane().setFromNormalAndCoplanarPoint(normal, ball.position.clone()), at: [ball.position.x, ball.position.y, ball.position.z] };
    const wasOrbit = this.controls.enabled;
    this.controls.enabled = false;
    const move = (ev: PointerEvent) => {
      const d = this.handleDrag;
      if (!d) return;
      const p = ray(ev).ray.intersectPlane(d.plane, new THREE.Vector3());
      if (!p) return;
      d.at = [+p.x.toFixed(3), +p.y.toFixed(3), +p.z.toFixed(3)];
      ball.position.copy(p);
      this.render();
      this.onHandleMove?.(d.route, d.point, d.at, false);
    };
    const up = () => {
      this.win.removeEventListener("pointermove", move);
      this.win.removeEventListener("pointerup", up);
      this.controls.enabled = wasOrbit;
      const d = this.handleDrag;
      this.handleDrag = undefined;
      if (d) this.onHandleMove?.(d.route, d.point, d.at, true);
    };
    this.win.addEventListener("pointermove", move);
    this.win.addEventListener("pointerup", up);
  }

  /** How many route branches are drawn (for tests). */
  routeCount(): number {
    return (this.routes.userData.count as number | undefined) ?? 0;
  }

  /** How many overlaps are drawn (for tests). */
  clashCount(): number {
    return (this.clashes.userData.count as number | undefined) ?? 0;
  }

  /** Draw to model's reading as lines in the agent-ink colour (dashed look: a proposal, not yet a feature); none: cleared. */
  setDrawGhost(lines: Vec3[][] | undefined) {
    this.drawGhost.clear();
    if (lines?.length) {
      const mat = new THREE.LineDashedMaterial({ color: css(this.el, "--agent-ink"), dashSize: 1.5, gapSize: 1, depthTest: false, transparent: true });
      for (const l of lines) {
        const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(l.map((p) => new THREE.Vector3(...p))), mat);
        line.computeLineDistances();
        line.renderOrder = 10;
        this.drawGhost.add(line);
      }
    }
    this.drawGhost.userData.lines = lines?.length ?? 0;
    this.render();
  }

  /**
   * An open sketch drawn on its plane (Niulang D0055): FreeCAD shows a sketch in the 3D view while it is
   * edited. Free elements in the plain text colour, fixed ones in --good (as the sketcher). Drawn over the
   * bodies (no depth test) so a sketch on a face shows. Undefined: that sketch's lines go.
   */
  setSketchLines(id: string, lines: { points: Vec3[]; freedom: "full" | "fixed" | "free" | "external" | "missing"; id?: string }[] | undefined) {
    this.sketchLines.getObjectByName(id)?.removeFromParent();
    if (lines?.length) {
      const g = new THREE.Group();
      g.name = id;
      const good = css(this.el, "--good"), fg = css(this.el, "--fg");
      // External geometry (Niulang D0125): long dashes in --accent-pink as the sketcher draws it (FreeCAD draws it
      // purple), --bad when its source is gone. Dash length in mm, so it reads the same at any zoom on a part.
      const ext = new Set<string>();
      for (const l of lines) {
        const external = l.freedom === "external" || l.freedom === "missing";
        const color = l.freedom === "free" ? fg : l.freedom === "external" ? css(this.el, "--accent-pink") : l.freedom === "missing" ? css(this.el, "--bad") : good;
        const mat = external
          ? new THREE.LineDashedMaterial({ color, dashSize: 1.6, gapSize: 0.8, depthTest: false, transparent: true })
          : new THREE.LineBasicMaterial({ color, depthTest: false, transparent: true });
        const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(l.points.map((p) => new THREE.Vector3(...p))), mat);
        if (external) { line.computeLineDistances(); ext.add(l.id ?? ""); line.userData.external = l.id; }
        line.renderOrder = 11;
        g.add(line);
      }
      g.userData.lines = lines.length - [...lines].filter((l) => l.freedom === "external" || l.freedom === "missing").length;
      g.userData.external = ext.size;
      this.sketchLines.add(g);
    }
    this.render();
  }

  /** How many lines an open sketch shows in 3D (for the browser tests): its own elements. */
  sketchLineCount(id: string): number {
    return (this.sketchLines.getObjectByName(id)?.userData.lines as number | undefined) ?? 0;
  }

  /** How many external elements an open sketch draws in 3D (Niulang D0125, for the browser tests). */
  sketchExternalCount(id: string): number {
    return (this.sketchLines.getObjectByName(id)?.userData.external as number | undefined) ?? 0;
  }

  /** How many ghost lines a reading shows (for the browser tests). */
  drawGhostLines(): number {
    return (this.drawGhost.userData.lines as number | undefined) ?? 0;
  }

  /**
   * The bodies shown, as the ink reader takes them (Niulang D0220): meshes in the view's frame (an instance's
   * transform applied), so a stroke read with the camera of `getCamera()` lands where it was drawn. `designed`: where the
   * assembly has them, whatever moves them for show now (a driven joint, a walkthrough, a run).
   */
  inkBodies(opts: { hidden?: boolean; designed?: boolean } = {}): InkBody[] {
    const out: InkBody[] = [];
    for (const [key, b] of this.bodies) {
      if (!opts.hidden && (!b.group.visible || this.hidden.has(key))) continue;
      b.group.updateMatrix();
      const own = b.spec.transform;
      const m = opts.designed ? new THREE.Matrix4().compose(new THREE.Vector3(...own.translate), new THREE.Quaternion(...own.rotate), new THREE.Vector3(1, 1, 1)) : b.group.matrix;
      const hit = this.inkBodyCache.get(b);
      let ib = hit && hit.m.equals(m) ? hit.ib : undefined;
      if (!ib) {
        const identity = m.equals(new THREE.Matrix4());
        const v = new THREE.Vector3();
        const meshes = identity ? b.step.meshes : b.step.meshes.map((mesh) => {
          const src = mesh.attributes.position.array, pos = new Float32Array(src.length);
          for (let i = 0; i < src.length; i += 3) {
            v.set(src[i]!, src[i + 1]!, src[i + 2]!).applyMatrix4(m);
            pos[i] = v.x; pos[i + 1] = v.y; pos[i + 2] = v.z;
          }
          return { ...mesh, attributes: { ...mesh.attributes, position: { array: pos } } };
        });
        // Each face's named ref (Niulang 0222): ink keeps it, and finds its face by it after a recompute.
        const refOfFace = new Map<number, { id: string; name: string }>();
        for (const r of b.spec.view.refs) {
          if (r.lost || isCornerRef(r)) continue;
          for (const f of b.refFaces.get(r.id) ?? []) if (!refOfFace.has(f)) refOfFace.set(f, { id: r.id, name: r.name });
        }
        const title = b.spec.view.body.title;
        ib = { id: key, name: b.spec.instance === "self" ? title : `${title} (${b.spec.instance})`, meshes: meshes as InkBody["meshes"], refOfFace };
        this.inkBodyCache.set(b, { m: m.clone(), ib });
      }
      out.push(ib);
    }
    return out;
  }

  /**
   * Ink embedded in 3D (Niulang D0220): strokes in model mm, as wide as drawn (px), in their ink colour. Hidden
   * by the faces in front of them (so a stroke on a face shows only while that face is seen), pulled a little
   * towards the camera so it isn't lost in the face it lies on. Ghosts (alpha < 1) are drawn through the part.
   */
  setInk3d(lines: Ink3dLine[]) {
    const w = this.el.clientWidth || 1, h = this.el.clientHeight || 1;
    const accent = css(this.el, "--accent");
    // A line given again (the same object) stays as it is: only what moved is made anew (a slider with much ink about).
    const stay = new Set(this.inkAccent === accent ? lines : []);
    this.inkAccent = accent;
    for (const c of [...this.ink3d.children]) {
      if (stay.has(c.userData.line as Ink3dLine)) continue;
      const o = c as THREE.Mesh;
      o.geometry.dispose();
      const m = o.material as THREE.Material & { map?: THREE.Texture | null };
      m.map?.dispose();
      m.dispose();
      this.ink3d.remove(c);
    }
    const there = new Set(this.ink3d.children.map((c) => c.userData.line as Ink3dLine));
    // Show through (Niulang 0222): a see-through copy at the hung notes' strength, so it reads as behind the part.
    const THROUGH_ALPHA = 0.35;
    const addLine = (pts0: readonly (readonly number[])[], color: string, width: number, alpha: number, seeThrough: boolean, tag: Record<string, unknown>) => {
      const pts = pts0.length === 1 ? [pts0[0]!, pts0[0]!] : pts0;
      const pos: number[] = [];
      for (let i = 1; i < pts.length; i++) pos.push(...pts[i - 1]!, ...pts[i]!);
      const mat = new LineMaterial({ color: new THREE.Color(color).getHex(), linewidth: Math.max(2, width), transparent: true, opacity: alpha, depthTest: !seeThrough, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8 });
      mat.resolution.set(w, h);
      const line = new LineSegments2(new LineSegmentsGeometry().setPositions(pos), mat);
      line.renderOrder = seeThrough ? 13 : 9;
      Object.assign(line.userData, tag, { ghost: seeThrough });
      this.ink3d.add(line);
    };
    const addText = (l: Ink3dLine, t: NonNullable<Ink3dLine["text"]>, alpha: number, seeThrough: boolean, tag: Record<string, unknown>) => {
      const tex = new THREE.CanvasTexture(t.canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: alpha, depthTest: !seeThrough, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8 });
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(t.wMm, t.hMm), mat);
      const n = new THREE.Vector3(...t.normal).normalize(), r = new THREE.Vector3(...t.right).normalize();
      const up = new THREE.Vector3().crossVectors(n, r).normalize();
      // Its middle: a text is kept by its top left, a step number by its centre.
      const c = new THREE.Vector3(...t.at);
      if (!t.centre) c.addScaledVector(r, t.wMm / 2).addScaledVector(up, -t.hMm / 2);
      mesh.position.copy(c);
      mesh.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(r, up, n));
      // Readable from behind too: seen from the back of its plane it is mirrored back (it lies on the plane, never turns to the camera).
      mesh.onBeforeRender = (_r, _s, cam) => {
        const back = cam.position.clone().sub(c).dot(n) < 0;
        if ((mesh.scale.x < 0) !== back) { mesh.scale.x = back ? -1 : 1; mesh.updateMatrixWorld(true); }
      };
      mesh.renderOrder = seeThrough ? 14 : 10;
      Object.assign(mesh.userData, tag, { ghost: seeThrough, text: true });
      this.ink3d.add(mesh);
      if (l.selected) {
        const hw = t.wMm / 2 + 0.5, hh = t.hMm / 2 + 0.5;
        const corner = (sx: number, sy: number) => c.clone().addScaledVector(r, sx * hw).addScaledVector(up, sy * hh).toArray();
        addLine([corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1), corner(-1, -1)], accent, 2, 0.9, true, { ...tag, halo: true });
      }
    };
    for (const l of lines) {
      if (there.has(l) || (l.points.length < 1 && !l.text)) continue;
      const tag = { mark: l.mark, stroke: l.stroke, line: l };
      const ghost = l.alpha < 1 && !l.lost && !l.hot;
      if (l.text) {
        addText(l, l.text, l.alpha, ghost, tag);
        if (l.through && !ghost) addText({ ...l, selected: false }, l.text, THROUGH_ALPHA, true, { ...tag, through: true });
        continue;
      }
      const width = l.hot ? 1.8 * Math.max(2, l.width) : l.width;
      for (const pts of [l.points, ...(l.copies ?? [])]) {
        if (l.selected) addLine(pts, accent, width + 6, 0.5, true, { ...tag, halo: true });
        addLine(pts, l.color, width, l.alpha, ghost, tag);
        if (l.through && !ghost) addLine(pts, l.color, width, THROUGH_ALPHA, true, { ...tag, through: true });
      }
    }
    this.ink3d.userData.count = lines.length;
    this.render();
  }

  /** How many strokes the view draws in the model, and how many of them as ghosts (for the browser tests). */
  ink3dCount(): { lines: number; ghosts: number; texts: number; through: number; halos: number } {
    const all = this.ink3d.children.filter((c) => !c.userData.halo);
    return { lines: all.filter((c) => !c.userData.through).length, ghosts: all.filter((c) => c.userData.ghost && !c.userData.through).length, texts: all.filter((c) => c.userData.text && !c.userData.through).length, through: all.filter((c) => c.userData.through).length, halos: this.ink3d.children.length - all.length };
  }

  /** The camera as ink on this view keeps it (Zhinü's `CameraView`, D0224 §5). */
  getCamera(): { position: Vec3; target: Vec3; up: Vec3; fov: number } {
    const c = this.camera, t = this.controls.target;
    return { position: [c.position.x, c.position.y, c.position.z], target: [t.x, t.y, t.z], up: [c.up.x, c.up.y, c.up.z], fov: c.fov };
  }

  /** Back to a kept camera ("Back to this view"). */
  setCamera(v: ViewerCamera) {
    this.camera.position.set(v.position[0]!, v.position[1]!, v.position[2]!);
    this.controls.target.set(v.target[0]!, v.target[1]!, v.target[2]!);
    if (v.up) this.camera.up.set(v.up[0]!, v.up[1]!, v.up[2]!);
    else levelUp(this.camera);
    if (v.fov) this.camera.fov = v.fov;
    this.camera.updateProjectionMatrix();
    this.controls.update();
    // Now, not with the next frame: until then `project` and picks would still go by where the camera was (batch 47).
    this.camera.updateMatrixWorld();
    this.render();
    this.onCamera?.();
  }

  /**
   * Look from somewhere for now, along with a part that moves (Niulang 0270); nothing: back to where the person looked from.
   * `near`, `far`: what is seen, mm from the eye.
   */
  lookAlong(v?: ViewerCamera & { near: number; far: number }) {
    if (v) this.before ??= { at: this.getCamera(), planes: [this.camera.near, this.camera.far] };
    const back = this.before;
    if (!back) return;
    if (!v) this.before = undefined;
    else if (this.easing) { this.win.cancelAnimationFrame(this.easing); this.easing = 0; }
    [this.camera.near, this.camera.far] = v ? [v.near, v.far] : back.planes;
    this.setCamera(v ? { fov: back.at.fov, ...v } : back.at);
  }
  private before: { at: ViewerCamera; planes: [number, number] } | undefined;

  /** The canvas (for the picture "Show the chat" takes of the view's ink). */
  get canvas(): HTMLCanvasElement {
    return this.renderer.domElement;
  }

  /** The slicer's layers are shown in place of the parts and what is drawn on them. */
  get layers(): boolean {
    return !!this.sliced;
  }
  /** Is there something in front of this point that hides it: a part or a board, not one that is clear, nor what a section cut away? The slicer's layers take the place of it all. */
  isHidden(p: Vec3): boolean {
    if (this.sliced) return true;
    const cam = this.camera.position, dir = new THREE.Vector3(...p).sub(cam), far = dir.length();
    this.raycaster.set(cam, dir.normalize());
    const solid = [...[...this.bodies.values()].filter((b) => b.group.visible).flatMap((b) => b.meshes), ...[...this.plates.values()].map((x) => x.mesh)];
    const mat = (o: THREE.Object3D) => { const m = (o as THREE.Mesh).material; return (Array.isArray(m) ? m[0] : m) as THREE.Material | undefined; };
    const first = this.raycaster.intersectObjects(solid.filter((o) => mat(o)?.depthWrite !== false), false)
      .find((h) => !mat(h.object)?.clippingPlanes?.some((c) => c.distanceToPoint(h.point) < 0));
    return !!first && first.distance < far - Math.max(0.02, far * 1e-3);
  }

  /** Where a point in assembly coordinates is on screen (for labels), or undefined behind the camera. */
  project(p: Vec3): { x: number; y: number } | undefined {
    const v = new THREE.Vector3(...p).project(this.camera);
    if (v.z > 1) return undefined;
    return { x: ((v.x + 1) / 2) * this.el.clientWidth, y: ((1 - v.y) / 2) * this.el.clientHeight };
  }
}

/** Distance from a point to a segment, on screen (px). */
/**
 * Metalness and roughness from each vertex's `look` attribute (metal pins beside a matte body in one draw, batch 41
 * r1). The standard material's own chunks set `metalnessFactor` / `roughnessFactor` from its uniforms; here from the
 * vertex. One program for every such material (the cache key).
 */
function perVertexLook(mat: THREE.MeshStandardMaterial) {
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace("#include <color_pars_vertex>", "#include <color_pars_vertex>\nattribute vec2 look;\nvarying vec2 vLook;")
      .replace("#include <color_vertex>", "#include <color_vertex>\nvLook = look;");
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <color_pars_fragment>", "#include <color_pars_fragment>\nvarying vec2 vLook;")
      .replace("#include <roughnessmap_fragment>", "float roughnessFactor = vLook.y;")
      .replace("#include <metalnessmap_fragment>", "float metalnessFactor = vLook.x;");
  };
  mat.customProgramCacheKey = () => "niulang-vertex-look";
  mat.userData.vertexLook = true;
}

/** Free a mesh's own geometry and material(s) (one made for it alone: highlights, markers). */
function disposeMesh(o: THREE.Object3D) {
  const m = o as THREE.Mesh;
  m.geometry?.dispose();
  for (const x of Array.isArray(m.material) ? m.material : m.material ? [m.material] : []) x.dispose();
}

function segDist(p: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }): number {
  const dx = b.x - a.x, dy = b.y - a.y;
  const l = dx * dx + dy * dy;
  const t = l ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l)) : 0;
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}
