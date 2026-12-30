/**
 * Free orbit for the 3D views of both apps (Q0002; batch 27 e2): Zhinü's layout 3D (and its footprint / cell model
 * views, all from `apps/zhinu/web/src/board/scene3d.ts`) and Niulang's 3D window (`packages/view3d/src/viewer.ts`).
 *
 * Ben, 2026-12-05: "on layout 3d view, can you make it so i can infinitely rotate when drag mouse up/down? just like how
 * able to already when dragging left/right"; "yes: niulang 3d view as well keep turning on vertical drag".
 *
 * three.js `OrbitControls` keeps the camera's up fixed (+Z, the board normal / Niulang's z) and clamps the polar angle,
 * so a vertical drag stops looking straight down or up. Here OrbitControls keeps zoom and pan (and its feel for the
 * horizontal turn: about the world's up, the same speed, drag right turns the model right); its own rotate is turned
 * off and this turns the camera instead:
 *   - horizontal: about the world's up axis (a turntable), its sign following whether the camera is upside down, so a
 *     drag to the right always moves the model under the cursor to the right;
 *   - vertical: about the screen's horizontal axis, turning the camera's up with it, so it goes over the top, under the
 *     board and round again without a flip or a jump.
 * OrbitControls' `update()` (zoom, pan, fits) keeps the up vector it finds on the camera, so the two work together.
 *
 * No three.js import: the math is on plain {x, y, z}, so this module needs no new dependency and is unit tested in
 * Node. Views that put the camera somewhere on purpose (fit, view cube, Top / Bottom) call `levelUp` to stand it up.
 */

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}
/** The bits of a three.js `Vector3` used here. */
export interface SettableVec3 extends Vec3 {
  set(x: number, y: number, z: number): unknown;
}
/** The bits of a three.js camera used here. */
export interface OrbitCamera {
  position: SettableVec3;
  up: SettableVec3;
  lookAt(x: number, y: number, z: number): void;
}

const Z: Vec3 = { x: 0, y: 0, z: 1 };
/** |up·worldUp| under this counts as at a pole: the horizontal turn's sign stays what it was (hysteresis). */
const POLE_BAND = 0.05;
/** The last horizontal sign used per camera (+1 upright, -1 upside down). */
const lastSide = new WeakMap<object, number>();
const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;
const cross = (a: Vec3, b: Vec3): Vec3 => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });
const scale = (a: Vec3, k: number): Vec3 => ({ x: a.x * k, y: a.y * k, z: a.z * k });
const add = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
const sub = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const len = (a: Vec3) => Math.hypot(a.x, a.y, a.z);
const unit = (a: Vec3): Vec3 => {
  const l = len(a);
  return l > 1e-12 ? scale(a, 1 / l) : { ...a };
};

/** `v` turned by `angle` (radians, right hand) about the unit axis `k` (Rodrigues). */
export function rotateAbout(v: Vec3, k: Vec3, angle: number): Vec3 {
  const c = Math.cos(angle), s = Math.sin(angle);
  return add(add(scale(v, c), scale(cross(k, v), s)), scale(k, dot(k, v) * (1 - c)));
}

/** The camera's up made square to its view (and unit), or, if it lies along the view, the nearest sensible one. */
function squareUp(up: Vec3, back: Vec3, worldUp: Vec3): Vec3 {
  let u = sub(up, scale(back, dot(up, back)));
  if (len(u) < 1e-9) u = sub(worldUp, scale(back, dot(worldUp, back)));
  if (len(u) < 1e-9) u = cross(back, { x: 1, y: 0, z: 0 });
  return unit(u);
}

/**
 * Turn the camera round `target` by a drag's angles (radians): `h` for a drag to the right, `v` for a drag down (as
 * OrbitControls: down brings the camera up over the model). Changes the camera's position and up, and points it at
 * the target. Pure apart from the camera; no clamp anywhere.
 */
export function orbitBy(camera: OrbitCamera, target: Vec3, h: number, v: number, worldUp: Vec3 = Z): void {
  let offset = sub(camera.position, target);
  const r = len(offset);
  if (r < 1e-12) return;
  let back = scale(offset, 1 / r);
  let up = squareUp(camera.up, back, worldUp);
  if (h) {
    // Upside down (past a pole), the screen's left and right swap, so the turn does too. Right at a pole up is square
    // to the world's up and the sign would flip from move to move: there the camera keeps the side it had.
    const d = dot(up, worldUp);
    const s = Math.abs(d) < POLE_BAND ? (lastSide.get(camera) ?? 1) : d < 0 ? -1 : 1;
    offset = rotateAbout(offset, worldUp, -h * s);
    up = rotateAbout(up, worldUp, -h * s);
  }
  if (v) {
    back = unit(offset);
    const right = unit(cross(up, back));
    // A turn of -v about the screen's right takes the camera towards its own up.
    offset = rotateAbout(offset, right, -v);
    up = rotateAbout(up, right, -v);
  }
  back = unit(offset);
  up = squareUp(up, back, worldUp);
  // Remember which side up the camera was, away from the poles, for the next horizontal move.
  const side = dot(up, worldUp);
  if (Math.abs(side) >= POLE_BAND) lastSide.set(camera, side < 0 ? -1 : 1);
  camera.position.set(target.x + offset.x, target.y + offset.y, target.z + offset.z);
  camera.up.set(up.x, up.y, up.z);
  camera.lookAt(target.x, target.y, target.z);
}

/**
 * Stand the camera up again (its up back to the world's), for views that place the camera on purpose: fit, the view
 * cube, Top / Bottom. `t` (0…1) eases from the current up, for a view moving there over a few frames.
 */
export function levelUp(camera: OrbitCamera, t = 1, worldUp: Vec3 = Z): void {
  const u = camera.up;
  if (t >= 1) return void u.set(worldUp.x, worldUp.y, worldUp.z);
  let m = add(scale(u, 1 - t), scale(worldUp, t));
  // Exactly upside down: ease through a side, not through nothing.
  if (len(m) < 1e-6) m = add(m, scale(cross(worldUp, { x: 1, y: 0, z: 0 }), 1e-3));
  m = unit(m);
  u.set(m.x, m.y, m.z);
}

/** The camera's polar angle from the world's up (0 looking down from above, π from below), for tests and readouts. */
export function polarAngle(camera: { position: Vec3 }, target: Vec3, worldUp: Vec3 = Z): number {
  const b = unit(sub(camera.position, target));
  return Math.acos(Math.max(-1, Math.min(1, dot(b, worldUp))));
}

export interface FreeOrbitOptions {
  camera: OrbitCamera;
  /** The orbit centre (OrbitControls' `target`, read on every move so pans and fits are followed). */
  target: Vec3;
  /** Where drags are read (the renderer's canvas). */
  element: HTMLElement;
  /** Orbit on now? (OrbitControls' `enabled`: Niulang turns it off while an arrow or ink is drawn.) */
  enabled(): boolean;
  /** OrbitControls' `rotateSpeed` (default 1). */
  speed?: () => number;
  /** After each turn (OrbitControls' "change": redraw, the view cube, ink following the camera). */
  changed(): void;
  worldUp?: Vec3;
}

/**
 * Turn the camera on a left-button drag (or a one-finger touch) on `element`, the OrbitControls way but without a
 * stop. The caller turns OrbitControls' own rotate off (`controls.enableRotate = false`); its Shift / Ctrl + drag pan,
 * right-drag pan, middle-drag and wheel zoom and two-finger touch stay as they were. Returns a function that detaches.
 */
export function freeOrbit(o: FreeOrbitOptions): () => void {
  const el = o.element;
  const pointers = new Set<number>();
  let last: { id: number; x: number; y: number } | undefined;
  const down = (e: PointerEvent) => {
    pointers.add(e.pointerId);
    // Only a plain left drag, or a single finger; a second finger hands over to OrbitControls' pinch / pan.
    if (pointers.size > 1) return void (last = undefined);
    if (!o.enabled()) return;
    if (e.pointerType === "mouse" && (e.button !== 0 || e.shiftKey || e.ctrlKey || e.metaKey)) return;
    last = { id: e.pointerId, x: e.clientX, y: e.clientY };
    try {
      el.setPointerCapture(e.pointerId);
    } catch {
      // a synthetic pointer (tests) can't be captured; moves over the element still arrive
    }
  };
  const move = (e: PointerEvent) => {
    if (!last || e.pointerId !== last.id) return;
    if (!o.enabled()) return void (last = undefined);
    const dx = e.clientX - last.x, dy = e.clientY - last.y;
    last = { id: e.pointerId, x: e.clientX, y: e.clientY };
    if (!dx && !dy) return;
    // OrbitControls' rates: a drag across the view's height is a full turn (times rotateSpeed).
    const k = (2 * Math.PI * (o.speed?.() ?? 1)) / Math.max(1, el.clientHeight);
    orbitBy(o.camera, o.target, dx * k, dy * k, o.worldUp);
    o.changed();
  };
  const up = (e: PointerEvent) => {
    pointers.delete(e.pointerId);
    if (last?.id === e.pointerId) last = undefined;
  };
  el.addEventListener("pointerdown", down);
  el.addEventListener("pointermove", move);
  el.addEventListener("pointerup", up);
  el.addEventListener("pointercancel", up);
  return () => {
    el.removeEventListener("pointerdown", down);
    el.removeEventListener("pointermove", move);
    el.removeEventListener("pointerup", up);
    el.removeEventListener("pointercancel", up);
  };
}
