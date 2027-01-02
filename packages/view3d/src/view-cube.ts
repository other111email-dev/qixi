/**
 * The view cube (batch 18 item 12, Niulang D0140). Ben, 2026-11-28: "can you add orientation cube axis thing", then on
 * the mockup (docs/mockups/view-cube.html): "go with the toy block (and get rid of the chinese characters …)", "i
 * also like how you gve front, right, back some rgb color tint! / maybe back can be tinted a bit more blue …", "also
 * important is i want the edges and corners clickable too", "can you also just chamfer edges and corners so more
 * clear they are clickable?".
 *
 * Its own small three.js scene, drawn by the 3D view's renderer into a square in the view's bottom-left corner after
 * the model (one WebGL context; the cards are top-right and the problem line top-left, so nothing covers it). Its
 * camera looks from where the main camera looks, so the cube turns with the view; dragging on it is the view's own
 * orbit (the same OrbitControls), so the cube and the model always turn the same way and follow the hand.
 *
 * The block: each face inset by 0.3 of the half-edge (the mockup's chamfer), 6 faces, 12 bevelled edge strips and 8
 * corner triangles, each its own target with its own hover colour; faces tinted like the axes (Front warm
 * red-orange, Right green, Back blue, Top wheat, Left / Bottom light wood) from the palette's `--block-*` /
 * `--hot-*`; X / Y / Z (red / green / blue, z up as Niulang's frame) from the block's front-left-bottom corner. Axes
 * and labels never catch the pointer. Our own drawing: no assets or look taken from any one tool.
 */
import { t } from "@zhinu/core/words";
import * as THREE from "three";
import type { Vec3 } from "@niulang/core";

/** Something on the cube to click: a face, an edge or a corner, and the direction the camera then looks from. */
export interface CubeTarget { key: string; kind: "face" | "edge" | "corner"; dir: Vec3; name: string }

/** The face labels, through one table so a later translation covers them (Ben: "we can make versions of qixi suite in different languages later"). */
export const CUBE_WORDS = { Top: t("Top"), Bottom: t("Bottom"), Front: t("Front"), Back: t("Back"), Right: t("Right"), Left: t("Left"), face: t("face"), edge: t("edge"), corner: t("corner") } as const;

/** Inset of each face (the chamfer), as the mockup: 0.3 of the half-edge. */
const C = 0.3;
const K = 1 - C;

/** The six faces: outward normal, the label's right (u) and up (v) on it, and its tint. */
const FACES: { n: Vec3; u: Vec3; v: Vec3; label: keyof typeof CUBE_WORDS; tint: "top" | "front" | "right" | "back" | "other" }[] = [
  { n: [0, 0, 1], u: [1, 0, 0], v: [0, 1, 0], label: "Top", tint: "top" },
  { n: [0, 0, -1], u: [1, 0, 0], v: [0, -1, 0], label: "Bottom", tint: "other" },
  { n: [0, -1, 0], u: [1, 0, 0], v: [0, 0, 1], label: "Front", tint: "front" },
  { n: [0, 1, 0], u: [-1, 0, 0], v: [0, 0, 1], label: "Back", tint: "back" },
  { n: [1, 0, 0], u: [0, 1, 0], v: [0, 0, 1], label: "Right", tint: "right" },
  { n: [-1, 0, 0], u: [0, -1, 0], v: [0, 0, 1], label: "Left", tint: "other" },
];

/** A direction's words: "Top face", "Front · Top edge", "Front · Right · Top corner" (the view's foot names it). */
export function cubeName(d: readonly number[]): string {
  const parts = [d[1]! < 0 ? CUBE_WORDS.Front : d[1]! > 0 ? CUBE_WORDS.Back : "", d[0]! > 0 ? CUBE_WORDS.Right : d[0]! < 0 ? CUBE_WORDS.Left : "", d[2]! > 0 ? CUBE_WORDS.Top : d[2]! < 0 ? CUBE_WORDS.Bottom : ""].filter(Boolean);
  return `${parts.join(" · ")} ${parts.length === 3 ? CUBE_WORDS.corner : parts.length === 2 ? CUBE_WORDS.edge : CUBE_WORDS.face}`;
}

/** Every target on the cube: 6 faces, 12 edges, 8 corners, with their corner points (in cube units, half-edge 1). */
export function cubeTargets(): (CubeTarget & { pts: Vec3[] })[] {
  const out: (CubeTarget & { pts: Vec3[] })[] = [];
  const t = (kind: CubeTarget["kind"], n: Vec3, pts: Vec3[]) => out.push({ key: n.join(","), kind, dir: n, name: cubeName(n), pts });
  for (const f of FACES) {
    const at = (s: number, r: number): Vec3 => [0, 1, 2].map((i) => f.n[i]! + f.u[i]! * s * K + f.v[i]! * r * K) as unknown as Vec3;
    t("face", f.n, [at(-1, -1), at(1, -1), at(1, 1), at(-1, 1)]);
  }
  for (let i = 0; i < 3; i++) for (let j = i + 1; j < 3; j++) for (const si of [1, -1]) for (const sj of [1, -1]) {
    const k = 3 - i - j;
    const pt = (along: number, onI: boolean): Vec3 => { const p: number[] = [0, 0, 0]; p[i] = si * (onI ? 1 : K); p[j] = sj * (onI ? K : 1); p[k] = along * K; return p as unknown as Vec3; };
    const n: number[] = [0, 0, 0]; n[i] = si; n[j] = sj;
    t("edge", n as unknown as Vec3, [pt(-1, true), pt(1, true), pt(1, false), pt(-1, false)]);
  }
  for (const sx of [1, -1]) for (const sy of [1, -1]) for (const sz of [1, -1]) t("corner", [sx, sy, sz], [[sx, sy * K, sz * K], [sx * K, sy, sz * K], [sx * K, sy * K, sz]]);
  return out;
}

/** Where the camera looks from for a target: its direction; straight up or down nudged toward the front, so the view's z-up orbit keeps Front at the bottom. */
export function viewDir(d: readonly number[]): Vec3 {
  const v = new THREE.Vector3(d[0], d[1], d[2]).normalize();
  if (Math.abs(v.z) > 0.9999) v.set(0, -1e-3, Math.sign(v.z)).normalize();
  return [v.x, v.y, v.z];
}

const css = (win: Window, el: Element, name: string, fallback: string) => win.getComputedStyle(el).getPropertyValue(name).trim() || fallback;

export class ViewCube {
  /** The square's side and its distance from the view's left and bottom edges (css px). */
  static readonly SIZE = 104;
  static readonly MARGIN = 26;
  /** In a view lower than this the cube is the small one, so it is whole and leaves the model its room (Qixi Q0099). */
  static readonly LOW = 340;
  static readonly SMALL = 64;
  /** Whether it may be the small one: in the 3D window; the Library's preview keeps the cube it has. */
  shrinks = false;
  side(h: number): number { return this.shrinks && h < ViewCube.LOW ? ViewCube.SMALL : ViewCube.SIZE; }
  /** Off (a phone's default, batch 50 item 16): nothing is drawn, and its corner is the model's. */
  shown = true;
  private scene = new THREE.Scene();
  private camera = new THREE.OrthographicCamera(-2.05, 2.05, 2.05, -2.05, 0.1, 20);
  private pieces: THREE.Mesh[] = [];
  private raycaster = new THREE.Raycaster();
  private hot: string | undefined;
  private win: Window;

  private el: Element;

  /** `el`: the view the cube is drawn in; its colours are those of the window around it (`data-palette`, Qixi Q0086). */
  constructor(win: Window, el: Element = win.document.documentElement) {
    this.win = win;
    this.el = el;
    this.build();
  }

  private build() {
    // Built again on a theme change: the old pieces' buffers and materials go (batch 41 r1).
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose();
      for (const x of Array.isArray(m.material) ? m.material : m.material ? [m.material] : []) { (x as THREE.MeshBasicMaterial).map?.dispose(); x.dispose(); }
    });
    this.scene.clear();
    this.pieces = [];
    const win = this.win;
    const font = win.getComputedStyle(win.document.body).fontFamily || "sans-serif";
    const ink = css(win, this.el, "--fg", "#2a2420");
    const outline: number[] = [];
    for (const t of cubeTargets()) {
      const g = new THREE.BufferGeometry();
      const p = t.pts;
      const tri = p.length === 4 ? [p[0]!, p[1]!, p[2]!, p[0]!, p[2]!, p[3]!] : p;
      g.setAttribute("position", new THREE.Float32BufferAttribute(tri.flat(), 3));
      if (p.length === 4) g.setAttribute("uv", new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1], 2));
      const mat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
      const mesh = new THREE.Mesh(g, mat);
      mesh.userData = { target: t };
      if (t.kind === "face") mesh.userData.label = CUBE_WORDS[FACES.find((x) => x.n.join(",") === t.key)!.label];
      this.pieces.push(mesh);
      this.scene.add(mesh);
      // A thin outline round each piece, so the chamfer reads as separate targets (all 26 in one line object below).
      p.forEach((q, i) => outline.push(...q.map((x) => x * 1.001), ...p[(i + 1) % p.length]!.map((x) => x * 1.001)));
    }
    // One draw for every piece's outline (batch 41 r1: 26 loops were 26 draw calls a frame).
    const lines = new THREE.LineSegments(new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute(outline, 3)), new THREE.LineBasicMaterial({ color: css(win, this.el, "--border", "#ead8b6") }));
    lines.raycast = () => undefined;
    this.scene.add(lines);
    // X / Y / Z from the block's front-left-bottom corner (red / green / blue), z up as Niulang's frame.
    const o = new THREE.Vector3(-1.08, -1.08, -1.08);
    const axes: [string, Vec3, string, string][] = [["X", [1, 0, 0], "--axis-x", "#c8402f"], ["Y", [0, 1, 0], "--axis-y", "#5f8f35"], ["Z", [0, 0, 1], "--axis-z", "#3d6fb5"]];
    for (const [name, d, v, fb] of axes) {
      const color = css(win, this.el, v, fb);
      const dir = new THREE.Vector3(...d);
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 2.9, 8), new THREE.MeshBasicMaterial({ color }));
      shaft.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
      shaft.position.copy(o.clone().addScaledVector(dir, 1.45));
      const tip = new THREE.Sprite(new THREE.SpriteMaterial({ map: labelTexture(win.document, name, font, "#fff", color, true), depthTest: false }));
      tip.position.copy(o.clone().addScaledVector(dir, 3.05));
      tip.scale.setScalar(0.55);
      tip.renderOrder = 3;
      for (const x of [shaft, tip]) { x.raycast = () => undefined; x.userData = { axis: name }; this.scene.add(x); }
    }
    this.font = font;
    this.ink = ink;
    this.paint();
  }
  private font = "sans-serif";
  private ink = "#2a2420";

  /** The block's colours from the palette (light / dark), hovered target deeper. */
  private paint() {
    const win = this.win;
    const col = (name: string, fb: string) => new THREE.Color(css(win, this.el, name, fb));
    for (const m of this.pieces) {
      const t = m.userData.target as CubeTarget;
      const hot = this.hot === t.key;
      let c: THREE.Color;
      if (t.kind === "face") {
        // The tint drawn into the label's texture (so the label's ink stays the theme's text colour, light or dark).
        const tint = FACES.find((x) => x.n.join(",") === t.key)!.tint;
        const mat = m.material as THREE.MeshBasicMaterial;
        mat.map?.dispose();
        mat.map = labelTexture(win.document, m.userData.label as string, this.font, this.ink, css(win, this.el, `--${hot ? "hot" : "block"}-${tint}`, "#efe3c8"));
        mat.color.set(0xffffff);
        mat.needsUpdate = true;
        continue;
      } else c = hot ? col("--hot-bevel", "#f0b46a") : col(t.kind === "edge" ? "--bevel" : "--bevel-corner", t.kind === "edge" ? "#e6cf9c" : "#d9b878");
      (m.material as THREE.MeshBasicMaterial).color.copy(c);
    }
  }

  /** The theme changed: colours and label ink again. */
  applyTheme() {
    for (const m of this.pieces) (m.material as THREE.MeshBasicMaterial).map?.dispose();
    this.build();
  }

  /** The cube's square in the view (css px from the view's top-left). */
  rect(h: number): { x: number; y: number; size: number } {
    const size = this.side(h);
    return { x: ViewCube.MARGIN, y: h - ViewCube.MARGIN - size, size };
  }

  /** Turn the cube's camera like the main one (looking at the cube from where the main camera is, the same up). */
  private follow(main: THREE.Camera, target: THREE.Vector3) {
    const d = main.position.clone().sub(target).normalize();
    this.camera.position.copy(d.multiplyScalar(8));
    this.camera.up.copy(main.up);
    this.camera.lookAt(0, 0, 0);
    this.camera.updateMatrixWorld();
  }

  /** Draw the cube in its corner, after the model (keeps the depth of nothing else). */
  draw(r: THREE.WebGLRenderer, main: THREE.Camera, target: THREE.Vector3, w: number, h: number) {
    if (!this.shown) return;
    this.follow(main, target);
    const { x, size } = this.rect(h);
    const auto = r.autoClear;
    r.autoClear = false;
    r.setScissorTest(true);
    r.setViewport(x, ViewCube.MARGIN, size, size);
    r.setScissor(x, ViewCube.MARGIN, size, size);
    r.clearDepth();
    r.render(this.scene, this.camera);
    r.setScissorTest(false);
    r.setViewport(0, 0, w, h);
    r.autoClear = auto;
  }

  /** The target under a point (css px in the view), if the point is on the cube's square. */
  pick(px: { x: number; y: number }, h: number, main: THREE.Camera, target: THREE.Vector3): CubeTarget | undefined {
    const { x, y, size } = this.rect(h);
    if (px.x < x || px.x > x + size || px.y < y || px.y > y + size) return undefined;
    this.follow(main, target);
    this.raycaster.setFromCamera(new THREE.Vector2(((px.x - x) / size) * 2 - 1, -((px.y - y) / size) * 2 + 1), this.camera);
    return this.raycaster.intersectObjects(this.pieces, false)[0]?.object.userData.target as CubeTarget | undefined;
  }

  /** Is this point (css px in the view) on the cube's square? */
  contains(px: { x: number; y: number }, h: number): boolean {
    if (!this.shown) return false;
    const { x, y, size } = this.rect(h);
    return px.x >= x && px.x <= x + size && px.y >= y && px.y <= y + size;
  }

  /** Where a target's middle is drawn now (css px in the view), for the browser tests; undefined when it faces away. */
  screenOf(key: string, h: number, main: THREE.Camera, target: THREE.Vector3): { x: number; y: number } | undefined {
    const m = this.pieces.find((p) => (p.userData.target as CubeTarget).key === key);
    if (!m) return undefined;
    this.follow(main, target);
    const t = m.userData.target as CubeTarget & { pts: Vec3[] };
    const c = new THREE.Vector3();
    for (const p of t.pts) c.add(new THREE.Vector3(...p));
    c.divideScalar(t.pts.length);
    const toCam = this.camera.position.clone().normalize();
    if (new THREE.Vector3(...t.dir).normalize().dot(toCam) <= 0.05) return undefined;
    const v = c.project(this.camera);
    const { x, y, size } = this.rect(h);
    return { x: x + ((v.x + 1) / 2) * size, y: y + ((1 - v.y) / 2) * size };
  }

  /** Where an axis tip is drawn now (css px), for the browser tests: the axes turn with the view. */
  axisTip(name: "X" | "Y" | "Z", h: number, main: THREE.Camera, target: THREE.Vector3): { x: number; y: number } {
    this.follow(main, target);
    const tip = this.scene.children.find((c) => c.userData.axis === name && c instanceof THREE.Sprite)!;
    const v = tip.position.clone().project(this.camera);
    const { x, y, size } = this.rect(h);
    return { x: x + ((v.x + 1) / 2) * size, y: y + ((1 - v.y) / 2) * size };
  }

  /** Light the target under the pointer (none: undefined). True when it changed. */
  setHot(key: string | undefined): boolean {
    if (key === this.hot) return false;
    this.hot = key;
    this.paint();
    return true;
  }

  hotKey(): string | undefined {
    return this.hot;
  }

  dispose() {
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose();
      const mat = m.material as THREE.MeshBasicMaterial | undefined;
      mat?.map?.dispose();
      mat?.dispose();
    });
  }
}

/** A face's label (the theme's ink on the face's tint) or an axis pill. */
function labelTexture(doc: Document, text: string, font: string, ink: string, bg: string, round = false): THREE.CanvasTexture {
  const c = doc.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d")!;
  g.fillStyle = bg;
  if (round) {
    g.beginPath();
    g.arc(64, 64, 60, 0, Math.PI * 2);
    g.fill();
  } else g.fillRect(0, 0, 128, 128);
  g.fillStyle = ink;
  g.font = `600 ${round ? 72 : text.length > 5 ? 28 : 32}px ${font}`;
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText(text, 64, 66);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
