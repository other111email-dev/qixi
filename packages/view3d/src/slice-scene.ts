/**
 * A slice on the printer (Qixi Q0094, Q0103): the plate with its grid, the space the printer prints in as a thin box, the
 * lines laid so far, and a see-through nozzle where the next bit goes. In the printer's own way up, whichever way the
 * part was drawn. Each stretch is a bar as wide and high as the slicer lays it; above LINES_FROM of them, plain lines.
 */
import type { Box3, SliceLayers, SlicerBed, Vec3 } from "@niulang/core";
import { SEGMENT, sliceSegments } from "@niulang/core";
import * as THREE from "three";

/** More stretches than this are drawn as lines, not bars: at 400 000 bars an Intel HD 520 takes 31 ms a frame (2026-12-26). */
export const LINES_FROM = 400_000;
/** Brighter than the colour itself, as the light leaves about that much of it, so the picture has the legend's colours; the layers under the one that is being laid less, so its own lines can be told from them. */
const NOW = 2.5, UNDER = 1.7;
const GRID = 25;

export interface SliceLook {
  /** In `SLICE_KINDS`' order. */
  kinds: THREE.Color[];
  plate: THREE.Color; grid: THREE.Color; space: THREE.Color; nozzle: THREE.Color;
}

/** The space of a printer, where the slice has it: its zero at `at`. */
export function spaceBox(bed: SlicerBed, at: Vec3): Box3 {
  const x = at[0] - (bed.middle ? bed.x / 2 : 0), y = at[1] - (bed.middle ? bed.y / 2 : 0);
  return { min: [x, y, at[2]], max: [x + bed.x, y + bed.y, at[2] + bed.z] };
}

/** Where the nozzle is at a point of a layer's time, and what is laid by then: whole stretches, and how far into the next. */
export interface Along { done: number; part: number; at: Vec3 }
/**
 * `layer` from 1, `f` from 0 to 1 of its time. Between two stretches the nozzle travels straight from the end of one to
 * the start of the other.
 */
export function along(s: ReturnType<typeof sliceSegments>, layer: number, f: number): Along {
  const { data, ends, times } = s, from = ends[layer - 2] ?? 0, to = ends[layer - 1] ?? 0;
  const point = (i: number, end: 0 | 2): Vec3 => { const o = i * SEGMENT; return [data[o + end]!, data[o + end + 1]!, data[o + 4]! + data[o + 5]! / 2]; };
  let lo = from, hi = to;
  while (lo < hi) { const m = (lo + hi) >> 1; if (times[2 * m + 1]! <= f) lo = m + 1; else hi = m; }
  if (lo >= to) return { done: to, part: 0, at: to > 0 ? point(to - 1, 2) : [0, 0, 0] };
  const t0 = times[2 * lo]!, t1 = times[2 * lo + 1]!, a = point(lo, 0), mix = (p: Vec3, q: Vec3, k: number) => p.map((v, i) => v + (q[i]! - v) * k) as Vec3;
  if (f >= t0) { const part = t1 > t0 ? (f - t0) / (t1 - t0) : 0; return { done: lo, part, at: mix(a, point(lo, 2), part) }; }
  const before = lo > 0 ? point(lo - 1, 2) : a, since = lo > from ? times[2 * lo - 1]! : 0;
  return { done: lo, part: 0, at: mix([before[0], before[1], a[2]], a, t0 > since ? (f - since) / (t0 - since) : 1) };
}

export class SliceScene {
  readonly group = new THREE.Group();
  /** The plate and the space over it. */
  readonly box: Box3;
  readonly layers: number;
  private s: ReturnType<typeof sliceSegments>;
  private look: SliceLook;
  private under = { value: 0 };
  private laid: THREE.InstancedMesh | THREE.LineSegments;
  private last: THREE.Mesh<THREE.BoxGeometry, THREE.MeshStandardMaterial>;
  private nozzle: THREE.Mesh;

  constructor(layers: SliceLayers, look: SliceLook) {
    this.s = sliceSegments(layers);
    this.look = look;
    this.layers = this.s.ends.length;
    this.box = spaceBox(layers.bed, layers.at);
    this.laid = this.s.data.length / SEGMENT <= LINES_FROM ? this.bars() : this.lines();
    this.laid.frustumCulled = false; // its box would be the whole slice's, worked out again for each layer shown
    this.last = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ roughness: 0.8, metalness: 0 }));
    this.last.matrixAutoUpdate = false;
    this.last.frustumCulled = false;
    this.nozzle = nozzle(look.nozzle);
    this.group.add(...printer(layers.bed, layers.at, look), this.laid, this.last, this.nozzle);
  }

  /** The lines up to a point of a layer's time (0 to 1), the nozzle there. */
  show(layer: number, f: number): void {
    const n = Math.max(1, Math.min(this.layers, layer)), a = along(this.s, n, f);
    this.under.value = this.s.ends[n - 2] ?? 0;
    if (this.laid instanceof THREE.InstancedMesh) this.laid.count = a.done;
    else this.laid.geometry.setDrawRange(0, 2 * a.done);
    this.last.visible = a.part > 0;
    if (this.last.visible) {
      this.bar(a.done, a.part, this.last.matrix.elements, 0);
      this.last.matrixWorldNeedsUpdate = true;
      this.last.material.color.copy(this.ink(a.done)).multiplyScalar(NOW);
    }
    this.nozzle.position.set(...a.at);
  }

  dispose(): void {
    this.group.traverse((o) => {
      if (o instanceof THREE.InstancedMesh) o.dispose();
      if (!(o instanceof THREE.Mesh || o instanceof THREE.LineSegments)) return;
      o.geometry.dispose();
      (o.material as THREE.Material).dispose();
    });
  }

  private ink(i: number): THREE.Color { return this.look.kinds[this.s.data[i * SEGMENT + 7]!] ?? this.look.kinds[0]!; }
  /** The matrix of stretch `i`, or of its first `k`: a unit box made as long, wide and high as it is. */
  private bar(i: number, k: number, m: { [n: number]: number }, at: number): void {
    const o = i * SEGMENT, d = this.s.data, x0 = d[o]!, y0 = d[o + 1]!, dx = (d[o + 2]! - x0) * k, dy = (d[o + 3]! - y0) * k, z = d[o + 4]!, h = d[o + 5]!, w = d[o + 6]!;
    const l = Math.hypot(dx, dy) || 1e-6, ux = dx / l, uy = dy / l, long = l + (d[o + 7]! < 2 ? w : 0); // walls meet at their corners
    [ux * long, uy * long, 0, 0, -uy * w, ux * w, 0, 0, 0, 0, h, 0, x0 + dx / 2, y0 + dy / 2, z, 1].forEach((v, j) => { m[at + j] = v; });
  }
  private bars(): THREE.InstancedMesh {
    const n = this.s.data.length / SEGMENT, mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ roughness: 0.8, metalness: 0 }), n), ink = new Float32Array(3 * n);
    for (let i = 0; i < n; i++) { this.bar(i, 1, mesh.instanceMatrix.array, 16 * i); this.ink(i).toArray(ink, 3 * i); }
    mesh.instanceColor = new THREE.InstancedBufferAttribute(ink, 3);
    this.darker(mesh.material as THREE.Material, "gl_InstanceID", NOW, UNDER);
    return mesh;
  }
  private lines(): THREE.LineSegments {
    const n = this.s.data.length / SEGMENT, d = this.s.data, at = new Float32Array(6 * n), ink = new Float32Array(6 * n);
    for (let i = 0; i < n; i++) {
      const o = i * SEGMENT, z = d[o + 4]!, c = this.ink(i);
      at.set([d[o]!, d[o + 1]!, z, d[o + 2]!, d[o + 3]!, z], 6 * i);
      c.toArray(ink, 6 * i); c.toArray(ink, 6 * i + 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(at, 3));
    g.setAttribute("color", new THREE.BufferAttribute(ink, 3));
    const lines = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ vertexColors: true }));
    this.darker(lines.material as THREE.Material, "gl_VertexID / 2", 1, UNDER / NOW);
    return lines;
  }
  /** Darkens the stretches before `under` on the graphics card: moving a slider writes one number, not a colour per line. */
  private darker(m: THREE.Material, nth: string, now: number, under: number): void {
    m.onBeforeCompile = (sh) => {
      sh.uniforms["under"] = this.under;
      sh.vertexShader = `uniform float under;\n${sh.vertexShader.replace("#include <color_vertex>", `#include <color_vertex>\n vColor.rgb *= float(${nth}) < under ? ${under.toFixed(3)} : ${now.toFixed(3)};`)}`;
    };
    m.customProgramCacheKey = () => `slice ${nth}`;
  }
}

/** The plate, its grid, and the space over it as thin dashed lines. */
function printer(bed: SlicerBed, at: Vec3, look: SliceLook): THREE.Object3D[] {
  const { min, max } = spaceBox(bed, at), cx = (min[0] + max[0]) / 2, cy = (min[1] + max[1]) / 2, a = bed.x / 2, b = bed.y / 2, z = min[2];
  const top = z - 0.05, thick = 2;
  // Behind what lies on it, though they nearly touch.
  const plate = new THREE.Mesh(bed.round ? new THREE.CylinderGeometry(1, 1, thick, 96).rotateX(Math.PI / 2).scale(a, b, 1) : new THREE.BoxGeometry(bed.x, bed.y, thick), new THREE.MeshStandardMaterial({ color: look.plate, roughness: 1, metalness: 0, polygonOffset: true, polygonOffsetFactor: 2, polygonOffsetUnits: 2 }));
  plate.position.set(cx, cy, top - thick / 2);
  const grid: number[] = [], space: number[] = [], ring = (r: number[], h: number) => { for (let i = 0; i < 96; i++) for (const k of [i, i + 1]) { const t = (k * Math.PI) / 48; r.push(cx + a * Math.cos(t), cy + b * Math.sin(t), h); } };
  const half = (d: number, r: number, other: number) => (bed.round ? other * Math.sqrt(Math.max(0, 1 - (d / r) ** 2)) : other);
  // From the printer's zero, so the lines are at whole steps of its own numbers.
  for (let x = Math.ceil((min[0] - at[0]) / GRID) * GRID + at[0]; x <= max[0] + 1e-6; x += GRID) { const h = half(x - cx, a, b); grid.push(x, cy - h, top, x, cy + h, top); }
  for (let y = Math.ceil((min[1] - at[1]) / GRID) * GRID + at[1]; y <= max[1] + 1e-6; y += GRID) { const h = half(y - cy, b, a); grid.push(cx - h, y, top, cx + h, y, top); }
  const corners: [number, number][] = bed.round ? [[max[0], cy], [cx, max[1]], [min[0], cy], [cx, min[1]]] : [[min[0], min[1]], [max[0], min[1]], [max[0], max[1]], [min[0], max[1]]];
  corners.forEach(([x, y], i) => {
    space.push(x, y, z, x, y, max[2]);
    const [p, q] = corners[(i + 1) % 4]!;
    if (!bed.round) { space.push(x, y, max[2], p, q, max[2]); grid.push(x, y, top, p, q, top); }
  });
  if (bed.round) { ring(space, max[2]); ring(grid, top); }
  const lines = (at3: number[], m: THREE.LineBasicMaterial) => { const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(at3, 3)); return new THREE.LineSegments(g, m); };
  const edges = lines(space, new THREE.LineDashedMaterial({ color: look.space, dashSize: 5, gapSize: 4 }));
  edges.computeLineDistances();
  return [plate, lines(grid, new THREE.LineBasicMaterial({ color: look.grid })), edges];
}

/** A nozzle of nobody's make: a cone on a round block, its tip at the origin. */
function nozzle(colour: THREE.Color): THREE.Mesh {
  const side = [[0.4, 0], [1.5, 0.2], [7, 9], [7, 17], [11, 17], [11, 40], [0, 40]].map(([r, z]) => new THREE.Vector2(r, z));
  const m = new THREE.Mesh(new THREE.LatheGeometry(side, 32).rotateX(Math.PI / 2), new THREE.MeshStandardMaterial({ color: colour, transparent: true, opacity: 0.42, depthWrite: false, roughness: 0.6, metalness: 0 }));
  m.renderOrder = 5;
  return m;
}
