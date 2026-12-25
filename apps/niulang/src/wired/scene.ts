/**
 * The breadboard's 3D half (batch 45 N, Niulang 0257): the parts and wires of a `WiringView` in Niulang's own viewer, and what a
 * live run moves in them: a knob, a button's cap, an LED's light. No React here: the run comes 20 times a second.
 * It draws a frame only when something changed, as the viewer does.
 */
import * as THREE from "three";
import type { Connect, LiveInput, LivePart, WiringPart, WiringView } from "@zhinu/core";
import type { Viewer } from "../viewer.ts";
import { railsOf } from "./rails.ts";
import { labelSprite, standIn, standInMoves } from "./shapes.ts";

export type WiredHit = { kind: "part"; ref: string; input?: "turn" | "slide" } | { kind: "wire"; index: number };
type Mover = { def: NonNullable<Connect["moving"]>[number]; pivot: THREE.Object3D };

interface Placed { part: WiringPart; group: THREE.Group; movers: Mover[]; lens?: { body: THREE.Object3D; mats: THREE.MeshStandardMaterial[]; halo: THREE.Sprite; lamp?: THREE.PointLight; colour: THREE.Color }; now: number; want: number; /** A servo's arm (deg), as drawn. */ angle?: number }

/** How long a glow takes to follow (ms): one of the run's 20 steps a second. */
const FOLLOW_MS = 50;
/** A direction to look from: degrees to the right of straight in front, degrees up from the table. */
const from = (round: number, up: number) => { const a = (round * Math.PI) / 180, e = (up * Math.PI) / 180; return new THREE.Vector3(Math.sin(a) * Math.cos(e), -Math.cos(a) * Math.cos(e), Math.sin(e)); };
const START_ROUND = 7, START_UP = 43;
const START = from(START_ROUND, START_UP);

export class WiredScene {
  private parts = new Map<string, Placed>();
  private wires: { mesh: THREE.Mesh; net: string; mat: THREE.MeshStandardMaterial }[] = [];
  private view: WiringView | undefined;
  private frame = 0;
  private last = 0;
  private marked: THREE.MeshStandardMaterial[] = [];
  private viewer: Viewer;
  private root = new THREE.Group();
  /** Each wire's way, for what it hides. */
  private lines: THREE.Vector3[][] = [];
  private fitted: readonly number[] | undefined;
  /** What each rail in use carries, written at its end. */
  private labels: { text: string; sprite: THREE.Sprite }[] = [];

  constructor(viewer: Viewer) {
    this.viewer = viewer;
    viewer.extra.add(this.root);
  }

  /** `shapes`: a part's library shape, already read; others get a stand-in. */
  show(view: WiringView, shapes: ReadonlyMap<string, THREE.Group> = new Map()) {
    // Drawn again with other shapes: a lit LED stays lit.
    const lit = new Map([...this.parts].map(([r, p]) => [r, p.want])), angles = new Map([...this.parts].flatMap(([r, p]) => (p.angle === undefined ? [] : [[r, p.angle] as const])));
    this.clear();
    this.view = view;
    const lamps = view.parts.filter((p) => p.connect.light).length;
    for (const w of view.wiring.parts) {
      const part = view.parts.find((p) => p.ref === w.ref);
      if (!part) continue;
      const real = shapes.get(w.ref), group = real ?? standIn(part), does = real ? part.connect : standInMoves(part);
      group.position.set(...w.at);
      group.rotation.z = (w.turn * Math.PI) / 180;
      group.traverse((o) => (o.userData["wired"] = { kind: "part", ref: w.ref }));
      this.root.add(group);
      const placed: Placed = { part, group, movers: [], now: 0, want: 0 };
      for (const def of does.moving ?? []) {
        const body = group.getObjectByName(def.body);
        if (!body) continue;
        // Turned about its own axis: a pivot at the origin, the body inside it.
        const pivot = new THREE.Group();
        pivot.position.set(...def.origin);
        body.parent!.add(pivot);
        body.position.sub(pivot.position);
        pivot.add(body);
        body.traverse((o) => (o.userData["wired"] = { kind: "part", ref: w.ref, ...(part.kind === "servo" ? {} : { input: def.kind }) }));
        placed.movers.push({ def, pivot });
      }
      const light = does.light, lens = light && group.getObjectByName(light.body);
      if (light && lens) {
        const mats: THREE.MeshStandardMaterial[] = [], colour = new THREE.Color(part.colour ?? light.colour);
        lens.traverse((o) => { const m = (o as THREE.Mesh).material; if (m instanceof THREE.MeshStandardMaterial) { if (part.colour) m.color.copy(colour); m.emissive = colour.clone(); m.emissiveIntensity = 0; mats.push(m); } });
        group.updateMatrixWorld(true);
        const at = new THREE.Box3().setFromObject(lens).getCenter(new THREE.Vector3());
        const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: haloTexture(), color: colour, transparent: true, opacity: 0, depthWrite: false }));
        halo.position.copy(at);
        halo.raycast = () => undefined;
        this.root.add(halo);
        placed.lens = { body: lens, mats, halo, colour };
        // Light on what stands round it; each lamp costs every material, so only for a few.
        if (lamps <= 4) {
          const lamp = new THREE.PointLight(colour, 0, 60, 1.6);
          lamp.position.copy(at).add(new THREE.Vector3(0, 0, 4));
          this.root.add(lamp);
          placed.lens.lamp = lamp;
        }
      }
      this.parts.set(w.ref, placed);
    }
    for (const [ref, p] of this.parts) if (p.movers.length) p.part.kind === "servo" ? this.setAngle(ref, angles.get(ref) ?? p.part.start ?? 0) : this.setInput(ref, p.part.start ?? 0);
    this.root.updateMatrixWorld(true);
    this.drawWires(view);
    for (const l of railsOf(view)) {
      const at = this.pointOf(l.at);
      if (!at) continue;
      const sprite = labelSprite(l.text, l.colour);
      // Beyond the end of the board, the two rails of a pair a little apart.
      sprite.position.copy(at).add(new THREE.Vector3(10 + (l.at.point.includes("+") ? 0 : 1), l.at.point.includes("+") ? 1.6 : -1.6, 1));
      sprite.raycast = () => undefined;
      this.root.add(sprite);
      this.labels.push({ text: l.text, sprite });
    }
    this.setLights(Object.fromEntries([...lit].map(([r, light]) => [r, { light }])));
    this.viewer.render();
  }

  private pointOf(e: { ref: string; point: string }): THREE.Vector3 | undefined {
    const p = this.parts.get(e.ref), at = p?.part.connect.points[e.point]?.at;
    return at && p.group.localToWorld(new THREE.Vector3(...at));
  }

  /** Points on what a person looks at or works: an LED's lens, a knob, a button's cap. */
  private targets(): { ref: string; at: THREE.Vector3 }[] {
    return [...this.parts].flatMap(([ref, p]) => {
      const bodies = [...(p.movers.length ? p.movers.map((m) => m.pivot) : p.part.kind === "pot" || p.part.kind === "button" ? [p.group] : []), ...(p.lens ? [p.lens.body] : [])];
      return bodies.flatMap((o) => {
        const b = new THREE.Box3().setFromObject(o), at = (k: number, l: number, a: number) => a + (l - a) * k;
        return [0.2, 0.5, 0.8].flatMap((x) => [0.2, 0.5, 0.85].map((z) => ({ ref, at: new THREE.Vector3(at(x, b.max.x, b.min.x), (b.min.y + b.max.y) / 2, at(z, b.max.z, b.min.z)) })));
      });
    });
  }

  /** The parts that stand on the breadboard, as boxes. */
  private boxes(): { ref: string; box: THREE.Box3 }[] {
    return [...this.parts].filter(([, p]) => p.part.kind !== "breadboard" && p.part.kind !== "board").map(([ref, p]) => ({ ref, box: new THREE.Box3().setFromObject(p.group) }));
  }

  private drawWires(view: WiringView) {
    this.lines = [];
    // What a wire goes over: each part's box, a little larger, a board on pins too; what lies under everything isn't in the way.
    const raw = [...this.boxes().map((b) => b.box), ...[...this.parts.values()].filter((p) => p.part.board && p.part.board !== "uno").map((p) => new THREE.Box3().setFromObject(p.group))], round = raw.map((b) => b.clone().expandByScalar(1.2));
    // Of several arcs, the one that covers least of the LEDs and knobs from where the view starts, then the shortest.
    const eye = this.cameraFor(START)?.position ?? new THREE.Vector3(0, -200, 200);
    const sights = this.targets().map((t) => new THREE.Line3(t.at, eye)), near = new THREE.Vector3();
    view.wiring.wires.forEach((w, i) => {
      const a = this.pointOf(w.from), b = this.pointOf(w.to);
      if (!a || !b) return;
      // A jumper from the board has plugs; a short one on the breadboard is a bare wire pushed in.
      const plug = this.parts.get(w.from.ref)?.part.kind === "breadboard" && this.parts.get(w.to.ref)?.part.kind === "breadboard" ? 0 : 6, far = Math.hypot(a.x - b.x, a.y - b.y);
      const A = a.clone().setZ(a.z + plug), B = b.clone().setZ(b.z + plug), base = (plug ? 3 : 1.5) + far * 0.32 + (i % 3) * 1.5, top = Math.max(A.z, B.z);
      // A wire that starts right beside a part is only kept out of the part itself.
      const boxes = round.map((x, k) => (x.containsPoint(a) || x.containsPoint(b) ? raw[k]! : x));
      let best: { curve: THREE.CubicBezierCurve3; points: THREE.Vector3[]; cost: number } | undefined;
      for (const up of [base * 0.6, base, base * 1.5, base + 15, base + 30, base + 50]) for (const bow of [0, -0.15, 0.15, -0.35, 0.35, -0.6]) {
        const y = bow * far, curve = new THREE.CubicBezierCurve3(A, new THREE.Vector3(A.x, A.y + y, top + up), new THREE.Vector3(B.x, B.y + y, top + up), B);
        const points = curve.getPoints(40);
        const through = points.filter((q) => boxes.some((x) => x.containsPoint(q))).length;
        let covers = 0;
        for (const s of sights) if (points.some((q) => s.closestPointToPoint(q, true, near).distanceTo(q) < 1.3)) covers++;
        const cost = through * 30 + covers * 8 + (up - base * 0.6) * 0.5 + Math.abs(y) * 0.3;
        if (!best || cost < best.cost) best = { curve, points, cost };
      }
      this.lines.push([a, ...best!.points, b]);
      const m = new THREE.MeshStandardMaterial({ color: w.colour, roughness: 0.55 });
      const mesh = new THREE.Mesh(new THREE.TubeGeometry(best!.curve, 40, 0.7, 10), m);
      const plugs = !plug ? [] : [a, b].map((p) => { const c = new THREE.Mesh(new THREE.BoxGeometry(2.1, 2.1, plug + 0.6), new THREE.MeshStandardMaterial({ color: "#1d1e22", roughness: 0.6 })); c.position.set(p.x, p.y, p.z + plug / 2 + 0.3); return c; });
      for (const o of [mesh, ...plugs]) {
        o.userData["wired"] = { kind: "wire", index: i };
        this.root.add(o);
      }
      this.wires.push({ mesh, net: w.net, mat: m });
    });
  }

  /** What is under a point of the page. */
  hitAt(clientX: number, clientY: number): WiredHit | undefined {
    const h = this.viewer.rayAt(clientX, clientY).intersectObject(this.root, true).find((x) => x.object.userData["wired"]);
    const hit = h?.object.userData["wired"] as WiredHit | undefined;
    return hit?.kind === "part" && this.parts.get(hit.ref)?.part.kind === "breadboard" ? undefined : hit;
  }

  /** Turn a knob or press a button to where the input is, 0 to 1. */
  setInput(ref: string, v: number) {
    const p = this.parts.get(ref);
    for (const m of p?.movers ?? []) {
      const x = m.def.from + (m.def.to - m.def.from) * v, axis = new THREE.Vector3(...m.def.axis).normalize();
      if (m.def.kind === "turn") m.pivot.quaternion.setFromAxisAngle(axis, (x * Math.PI) / 180);
      else m.pivot.position.set(...m.def.origin).addScaledVector(axis, x);
    }
    this.viewer.render();
  }

  /** A servo's arm at its angle (deg) about its shaft. */
  setAngle(ref: string, deg: number): void {
    const p = this.parts.get(ref);
    if (!p || p.angle === deg) return;
    p.angle = deg;
    for (const m of p.movers) m.pivot.quaternion.setFromAxisAngle(new THREE.Vector3(...m.def.axis).normalize(), (deg * Math.PI) / 180);
    this.viewer.render();
  }
  /** Which way each arm really points in the picture (deg about z, by its body's place), for tests. */
  arms(): Record<string, number> {
    return Object.fromEntries([...this.parts].filter(([, p]) => p.part.kind === "servo" && p.movers[0]).map(([r, p]) => {
      const x = new THREE.Vector3(1, 0, 0).applyQuaternion(p.movers[0]!.pivot.getWorldQuaternion(new THREE.Quaternion()));
      return [r, (Math.atan2(x.y, x.x) * 180) / Math.PI];
    }));
  }

  /** The run's lights; the inputs are the panel's (a knob under the hand leads the run). */
  setLights(parts: Record<string, LivePart> | undefined) {
    let moved = false;
    for (const [ref, p] of this.parts) {
      const want = p.lens ? Math.min(1, Math.max(0, parts?.[ref]?.light ?? 0)) : 0;
      if (want !== p.want) (p.want = want), (moved = true);
    }
    if (moved && !this.frame) {
      this.last = performance.now();
      this.frame = requestAnimationFrame(this.glow);
    }
  }

  private glow = (t: number) => {
    const k = 1 - Math.exp(-Math.max(1, t - this.last) / FOLLOW_MS);
    this.last = t;
    let on = false;
    for (const p of this.parts.values()) {
      if (!p.lens || p.now === p.want) continue;
      p.now += (p.want - p.now) * k;
      if (Math.abs(p.want - p.now) < 0.002) p.now = p.want;
      else on = true;
      const l = p.lens;
      for (const m of l.mats) m.emissiveIntensity = p.now * 1.6;
      l.halo.material.opacity = Math.min(1, p.now * 0.95);
      l.halo.scale.setScalar(12 + 20 * p.now);
      if (l.lamp) l.lamp.intensity = p.now * 500;
    }
    this.frame = on ? requestAnimationFrame(this.glow) : 0;
    this.viewer.render();
  };

  /** How bright each LED is drawn now (for tests). */
  lights(): Record<string, number> {
    return Object.fromEntries([...this.parts].filter(([, p]) => p.lens).map(([r, p]) => [r, p.now]));
  }

  /** Mark parts and nets (picked here or in Zhinü), and what the pointer is on. */
  mark(refs: ReadonlySet<string>, nets: ReadonlySet<string>, hover?: WiredHit) {
    for (const m of this.marked) (m.emissive.copy((m.userData["was"] as THREE.Color | undefined) ?? new THREE.Color(0)), (m.emissiveIntensity = 1));
    this.marked = [];
    const accent = new THREE.Color(getComputedStyle(document.documentElement).getPropertyValue("--accent").trim() || "#c98a2b");
    const tint = (m: THREE.MeshStandardMaterial, k: number) => {
      m.userData["was"] ??= m.emissive.clone();
      m.emissive.copy(accent);
      m.emissiveIntensity = k;
      this.marked.push(m);
    };
    for (const [ref, p] of this.parts) {
      const k = refs.has(ref) ? 0.55 : hover?.kind === "part" && hover.ref === ref ? 0.2 : 0;
      if (k) p.group.traverse((o) => { const m = (o as THREE.Mesh).material; if (m instanceof THREE.MeshStandardMaterial && !p.lens?.mats.includes(m) && !m.map) tint(m, p.part.kind === "board" ? k / 3 : k); });
    }
    const over = hover?.kind === "wire" ? this.view?.wiring.wires[hover.index]?.net : undefined;
    for (const w of this.wires) {
      const k = nets.has(w.net) ? 0.7 : w.net === over ? 0.35 : 0;
      if (k) tint(w.mat, k);
    }
    this.viewer.render();
  }

  /** Where the camera stands to see everything along `dir`, as near as it fits. */
  private cameraFor(dir: THREE.Vector3): { position: THREE.Vector3; target: THREE.Vector3 } | undefined {
    const box = new THREE.Box3();
    for (const p of this.parts.values()) box.expandByObject(p.group);
    for (const l of this.lines) for (const q of l) box.expandByPoint(q);
    for (const l of this.labels) box.expandByPoint(l.sprite.position.clone().add(new THREE.Vector3(6, 0, 0)));
    if (box.isEmpty()) return undefined;
    const el = this.viewer.canvas, c = box.getCenter(new THREE.Vector3());
    const half = (this.viewer.getCamera().fov * Math.PI) / 360, aspect = (el.clientWidth || 1) / (el.clientHeight || 1);
    const right = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 0, 1), dir).normalize(), up = new THREE.Vector3().crossVectors(dir, right);
    let far = 0;
    for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) {
      const v = new THREE.Vector3(x, y, z).sub(c), n = v.dot(dir);
      far = Math.max(far, n + Math.abs(v.dot(up)) / Math.tan(half), n + Math.abs(v.dot(right)) / (Math.tan(half) * aspect));
    }
    return { position: c.clone().addScaledVector(dir, far * 1.04), target: c };
  }

  /** How much of the LEDs, knobs and buttons other parts and the wires hide from `eye`, 0 to 1. */
  private hidden(eye: THREE.Vector3): number {
    const targets = this.targets(), boxes = this.boxes(), ray = new THREE.Ray(), hit = new THREE.Vector3(), line = new THREE.Line3();
    if (!targets.length) return 0;
    let n = 0;
    for (const t of targets) {
      const far = t.at.distanceTo(eye);
      ray.set(eye, t.at.clone().sub(eye).normalize());
      line.set(t.at, eye);
      if (boxes.some((b) => { const h = b.ref !== t.ref && ray.intersectBox(b.box, hit); return !!h && h.distanceTo(eye) < far; }) || this.lines.some((l) => l.some((q) => line.closestPointToPoint(q, true, hit).distanceTo(q) < 1))) n++;
    }
    return n / targets.length;
  }

  /** Look at everything from the front and above, from where the LEDs and knobs are least hidden. */
  fit() {
    let best: { cam: NonNullable<ReturnType<WiredScene["cameraFor"]>>; cost: number } | undefined;
    for (const up of [START_UP, 52, 62]) for (const round of [START_ROUND, -8, 22, -22, 36, -36]) {
      const cam = this.cameraFor(from(round, up));
      if (!cam) return;
      const cost = this.hidden(cam.position) * 200 + Math.abs(round - START_ROUND) * 0.3 + (up - START_UP) * 0.5;
      if (!best || cost < best.cost) best = { cam, cost };
    }
    this.viewer.setCamera({ position: best!.cam.position.toArray(), target: best!.cam.target.toArray() });
    this.fitted = this.viewer.getCamera().position;
  }

  /** Fit again unless someone has moved the camera since (the library's shapes came in for the plain ones). */
  refit() {
    const p = this.viewer.getCamera().position;
    if (this.fitted?.every((v, i) => Math.abs(v - p[i]!) < 0.01)) this.fit();
  }

  /** A part's top on screen, for tests and for its card. */
  screenOf(ref: string, body?: string): { x: number; y: number } | undefined {
    const p = this.parts.get(ref), g = p?.group, o = (body === "knob" || body === "cap" ? p?.movers[0]?.pivot : body && g?.getObjectByName(body)) || g;
    if (!o) return undefined;
    const b = new THREE.Box3().setFromObject(o), c = b.getCenter(new THREE.Vector3());
    return this.viewer.project([c.x, c.y, b.max.z]);
  }

  /** What is written at the rails' ends (for tests). */
  railLabels(): string[] {
    return this.labels.map((l) => l.text);
  }

  private clear() {
    if (this.frame) cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.marked = [];
    this.root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh && !(o instanceof THREE.Sprite)) return;
      if (m.isMesh) m.geometry.dispose();
      const x = m.material as THREE.MeshStandardMaterial;
      if (m.isMesh) x.map?.dispose();
      x.dispose();
    });
    for (const l of this.labels) l.sprite.material.map?.dispose();
    this.labels = [];
    this.root.clear();
    this.parts.clear();
    this.wires = [];
    this.lines = [];
  }

  dispose() {
    this.clear();
    this.viewer.extra.remove(this.root);
  }
}

let halo: THREE.CanvasTexture | undefined;
function haloTexture() {
  if (halo) return halo;
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d")!, r = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  r.addColorStop(0, "rgba(255,255,255,0.95)");
  r.addColorStop(0.25, "rgba(255,255,255,0.45)");
  r.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = r;
  g.fillRect(0, 0, 128, 128);
  return (halo = new THREE.CanvasTexture(c));
}

/** A knob's or a button's input as the run takes it. */
export const inputOf = (kind: "turn" | "slide", v: number): LiveInput => (kind === "turn" ? { kind: "position", value: v } : { kind: "pressed", value: v > 0.5 });
