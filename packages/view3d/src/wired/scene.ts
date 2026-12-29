/**
 * The breadboard's 3D half (batch 45 N, Niulang 0257): the parts and wires of a `WiringView` in Niulang's own viewer, and what a
 * live run moves in them: a knob, a button's cap, an LED's light. No React here: the run comes 20 times a second.
 * It draws a frame only when something changed, as the viewer does.
 */
import * as THREE from "three";
import { type BreadboardPlace, type Connect, holeStrip, type LiveInput, type LivePart, placePoint, standsInHoles, WiredNets, type WiredPicked, type WiredThing, type WiringPart, type WiringView } from "@zhinu/core";
import { railsOf } from "./rails.ts";
import { type Screen, screenOf } from "./display.ts";
import { labelSprite, standIn, standInMoves } from "./shapes.ts";

/** What the scene needs of the window it draws in: Niulang's viewer, or another. */
export interface Stage {
  /** Where its objects go. */
  readonly extra: THREE.Group;
  readonly canvas: { readonly clientWidth: number; readonly clientHeight: number };
  render(): void;
  rayAt(clientX: number, clientY: number): THREE.Raycaster;
  project(p: [number, number, number]): { x: number; y: number } | undefined;
  getCamera(): { position: readonly number[]; fov: number };
  setCamera(c: { position: readonly number[]; target: readonly number[] }): void;
}

/** The breadboard as one piece in an assembly: where it stands, and the parts that are the assembly's own, where those are. */
export interface Stand { at: BreadboardPlace["at"]; turn: number; held: ReadonlyMap<string, { translate: readonly number[]; rotate: readonly number[] }> }
export type WiredHit = WiredThing & { /** A knob or a button's cap: pressed, it works the run. */ input?: "turn" | "slide" };
type Mover = { def: NonNullable<Connect["moving"]>[number]; pivot: THREE.Object3D };

interface Placed { part: WiringPart; group: THREE.Group; movers: Mover[]; lens?: { body: THREE.Object3D; mats: THREE.MeshStandardMaterial[]; halo: THREE.Sprite; lamp?: THREE.PointLight; colour: THREE.Color }; now: number; want: number; /** A display's glass. */ screen?: Screen; /** A servo's arm (deg), as drawn. */ angle?: number; /** One of the assembly's own parts: only what turns is drawn here. */ held?: { drawn: boolean } }

/** A jumper wire's plug (mm), as drawn: it fits 2.54 mm rows. */
export const JUMPER = { long: 6, wide: 2.1 };
/** How far a wire goes on level out of a plug that lies level, before it turns (mm). */
const LEVEL_BEND = 16;
const Z = new THREE.Vector3(0, 0, 1);
/** How near the pointer has to be to a hole, a socket or a plug's contact (mm): half the way to the next. */
const NEAR = 1.27;
/** How long a glow takes to follow (ms): one of the run's 20 steps a second. */
const FOLLOW_MS = 50;
/** A direction to look from: degrees to the right of straight in front, degrees up from the table. */
const from = (round: number, up: number) => { const a = (round * Math.PI) / 180, e = (up * Math.PI) / 180; return new THREE.Vector3(Math.sin(a) * Math.cos(e), -Math.cos(a) * Math.cos(e), Math.sin(e)); };
const START_ROUND = 7, START_UP = 43;
const START = from(START_ROUND, START_UP);

export class WiredScene {
  private parts = new Map<string, Placed>();
  private wires: { index: number; mat: THREE.MeshStandardMaterial; ends: string[]; on: THREE.Object3D[] }[] = [];
  private view: WiringView | undefined;
  private frame = 0;
  private last = 0;
  private marked: THREE.MeshStandardMaterial[] = [];
  /** Lit holes, legs and sockets. */
  private spots: THREE.InstancedMesh[] = [];
  private nets: WiredNets | undefined;
  private viewer: Stage;
  private root = new THREE.Group();
  /** Each wire's way, for what it hides. */
  private lines: THREE.Vector3[][] = [];
  private fitted: readonly number[] | undefined;
  /** What each rail in use carries, written at its end. */
  private labels: { text: string; sprite: THREE.Sprite; at: { ref: string; point: string } }[] = [];

  constructor(viewer: Stage) {
    this.viewer = viewer;
    viewer.extra.add(this.root);
  }

  /** `shapes`: a part's library shape, already read; others get a stand-in. */
  show(view: WiringView, shapes: ReadonlyMap<string, THREE.Group> = new Map(), stand: Stand = { at: [0, 0, 0], turn: 0, held: new Map() }) {
    // Drawn again with other shapes: a lit LED stays lit.
    const lit = new Map([...this.parts].map(([r, p]) => [r, p.want])), angles = new Map([...this.parts].flatMap(([r, p]) => (p.angle === undefined ? [] : [[r, p.angle] as const])));
    this.clear();
    this.view = view;
    this.nets = new WiredNets(view);
    const lamps = view.parts.filter((p) => p.connect.light).length;
    for (const w of view.wiring.parts) {
      const part = view.parts.find((p) => p.ref === w.ref);
      if (!part) continue;
      const real = shapes.get(w.ref), group = real ?? standIn(part), does = real ? part.connect : standInMoves(part);
      const held = stand.held.get(w.ref);
      putAt(group, w, stand);
      group.traverse((o) => (o.userData["wired"] = { kind: "part", ref: w.ref }));
      this.root.add(group);
      const screen = part.kind === "display" ? screenOf(group) : undefined;
      const placed: Placed = { part, group, movers: [], now: 0, want: 0, ...(screen ? { screen } : {}), ...(held ? { held: { drawn: !!real } } : {}) };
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
      // The window draws the assembly's own part; here is only what turns on it, once its real shape is read.
      if (held) group.traverse((o) => { if ((o as THREE.Mesh).isMesh) o.visible = false; });
      if (held && real) for (const m of placed.movers) m.pivot.traverse((o) => { o.visible = true; });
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
      if (!this.pointOf(l.at)) continue;
      const sprite = labelSprite(l.text, l.colour);
      sprite.position.copy(this.labelAt(l.at, stand)!);
      sprite.raycast = () => undefined;
      this.root.add(sprite);
      this.labels.push({ text: l.text, sprite, at: l.at });
    }
    this.setLights(Object.fromEntries([...lit].map(([r, light]) => [r, { light }])));
    this.viewer.render();
  }

  /**
   * The same breadboard somewhere else: what is drawn is moved, not built again (every shape read and every material's
   * program compiled anew took seconds on a slow computer). False: another part is the assembly's own now, so `show` it.
   * Knobs and buttons go back to their start, as after `show`: the inputs are the panel's.
   */
  move(stand: Stand): boolean {
    const view = this.view;
    if (!view || [...this.parts].some(([ref, p]) => !!p.held !== stand.held.has(ref))) return false;
    for (const w of view.wiring.parts) { const p = this.parts.get(w.ref); if (p) putAt(p.group, w, stand); }
    // As `show` does before it lays the wires, which keep out of the parts as they stand then.
    for (const [ref, p] of this.parts) if (p.movers.length && p.part.kind !== "servo") this.setInput(ref, p.part.start ?? 0);
    this.root.updateMatrixWorld(true);
    // Their places are the table's, not the part's.
    for (const p of this.parts.values()) if (p.lens) {
      p.lens.halo.position.copy(new THREE.Box3().setFromObject(p.lens.body).getCenter(new THREE.Vector3()));
      p.lens.lamp?.position.copy(p.lens.halo.position).add(new THREE.Vector3(0, 0, 4));
    }
    this.dropSpots();
    this.drawWires(view, this.wires);
    for (const l of this.labels) l.sprite.position.copy(this.labelAt(l.at, stand)!);
    this.viewer.render();
    return true;
  }

  /** Beyond the end of the board, the two rails of a pair a little apart. */
  private labelAt(e: { ref: string; point: string }, stand: Stand): THREE.Vector3 | undefined {
    const plus = e.point.includes("+");
    return this.pointOf(e)?.add(new THREE.Vector3(...placePoint([0, 0, 0], stand.turn, [10 + (plus ? 0 : 1), plus ? 1.6 : -1.6, 1])));
  }

  private pointOf(e: { ref: string; point: string }): THREE.Vector3 | undefined {
    const p = this.parts.get(e.ref), at = p?.part.connect.points[e.point]?.at;
    return at && p.group.localToWorld(new THREE.Vector3(...at));
  }

  /** Which way a wire leaves at this point. */
  private outOf(e: { ref: string; point: string }): THREE.Vector3 {
    const p = this.parts.get(e.ref), out = p?.part.connect.points[e.point]?.out;
    return out ? new THREE.Vector3(...out).transformDirection(p.group.matrixWorld) : new THREE.Vector3(0, 0, 1);
  }

  /** Points on what a person looks at or works: an LED's lens, a knob, a button's cap, a display's glass. */
  private targets(): { ref: string; at: THREE.Vector3 }[] {
    return [...this.parts].flatMap(([ref, p]) => {
      const bodies = [...(p.movers.length ? p.movers.map((m) => m.pivot) : p.part.kind === "pot" || p.part.kind === "button" ? [p.group] : []), ...(p.lens ? [p.lens.body] : []), ...(p.screen ? [p.group.getObjectByName("glass")!] : [])];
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

  /** `had`: the wires as drawn before the breadboard was moved; they are bent anew. */
  private drawWires(view: WiringView, had: WiredScene["wires"] = []) {
    this.lines = [];
    this.wires = [];
    // What a wire goes over: each part's box, a little larger, a board on pins too; what lies under everything isn't in the way.
    const raw = [...this.boxes().map((b) => b.box), ...[...this.parts.values()].filter((p) => p.part.board && p.part.board !== "uno").map((p) => new THREE.Box3().setFromObject(p.group))], round = raw.map((b) => b.clone().expandByScalar(1.2));
    // Of several arcs, the one that covers least of the LEDs and knobs from where the view starts, then the shortest.
    // Without the labels: `show` has none yet, and after a move they are still at the old place.
    const eye = this.cameraFor(START, false)?.position ?? new THREE.Vector3(0, -200, 200);
    const sights = this.targets().map((t) => new THREE.Line3(t.at, eye)), near = new THREE.Vector3();
    view.wiring.wires.forEach((w, i) => {
      const a = this.pointOf(w.from), b = this.pointOf(w.to);
      if (!a || !b) return;
      // A jumper from the board has plugs; a short one on the breadboard is a bare wire pushed in. Each goes the way its
      // point opens: down into a hole or a socket, level into the open end of a cable's plug.
      const plug = this.parts.get(w.from.ref)?.part.kind === "breadboard" && this.parts.get(w.to.ref)?.part.kind === "breadboard" ? 0 : JUMPER.long, far = Math.hypot(a.x - b.x, a.y - b.y);
      const oa = this.outOf(w.from), ob = this.outOf(w.to), A = a.clone().addScaledVector(oa, plug), B = b.clone().addScaledVector(ob, plug), base = (plug ? 3 : 1.5) + far * 0.32 + (i % 3) * 1.5, top = Math.max(A.z, B.z);
      /** Where the wire bends to: up to the arc's height, first out of the plug if that lies level. */
      const bend = (from: THREE.Vector3, out: THREE.Vector3, up: number, y: number) => (out.z > 0.5 ? new THREE.Vector3(from.x, from.y + y, top + up) : from.clone().addScaledVector(out, LEVEL_BEND));
      // A wire that starts right beside a part is only kept out of the part itself.
      const boxes = round.map((x, k) => (x.containsPoint(a) || x.containsPoint(b) ? raw[k]! : x));
      let best: { curve: THREE.CubicBezierCurve3; points: THREE.Vector3[]; cost: number } | undefined;
      for (const up of [base * 0.6, base, base * 1.5, base + 15, base + 30, base + 50]) for (const bow of [0, -0.15, 0.15, -0.35, 0.35, -0.6]) {
        const y = bow * far, curve = new THREE.CubicBezierCurve3(A, bend(A, oa, up, y), bend(B, ob, up, y), B);
        const points = curve.getPoints(40);
        const through = points.filter((q) => boxes.some((x) => x.containsPoint(q))).length;
        let covers = 0;
        for (const s of sights) if (points.some((q) => s.closestPointToPoint(q, true, near).distanceTo(q) < 1.3)) covers++;
        const cost = through * 30 + covers * 8 + (up - base * 0.6) * 0.5 + Math.abs(y) * 0.3;
        if (!best || cost < best.cost) best = { curve, points, cost };
      }
      this.lines.push([a, ...best!.points, b]);
      const tube = new THREE.TubeGeometry(best!.curve, 40, 0.7, 10), old = had.find((x) => x.index === i);
      const lay = (c: THREE.Object3D, k: number) => { const [p, o] = k ? [b, ob] : [a, oa]; c.quaternion.setFromUnitVectors(Z, o); c.position.copy(p).addScaledVector(o, plug / 2 + 0.3); };
      if (old) {
        const [mesh, ...plugs] = old.on as THREE.Mesh[];
        mesh!.geometry.dispose();
        mesh!.geometry = tube;
        plugs.forEach(lay);
        return void this.wires.push(old);
      }
      const m = new THREE.MeshStandardMaterial({ color: w.colour, roughness: 0.55 });
      const mesh = new THREE.Mesh(tube, m);
      const plugs = !plug ? [] : [0, 1].map((k) => { const c = new THREE.Mesh(new THREE.BoxGeometry(JUMPER.wide, JUMPER.wide, plug + 0.6), new THREE.MeshStandardMaterial({ color: "#1d1e22", roughness: 0.6 })); lay(c, k); return c; });
      for (const o of [mesh, ...plugs]) {
        o.userData["wired"] = { kind: "wire", index: i };
        this.root.add(o);
      }
      this.wires.push({ index: i, mat: m, ends: [w.from.ref, w.to.ref], on: [mesh, ...plugs] });
    });
  }

  /** What is under a point of the page: a hole, a leg, a socket or a plug's contact before the part they are on. */
  hitAt(clientX: number, clientY: number, /** What is further away than this is behind something else (mm). */ before = Infinity): WiredHit | undefined {
    const h = this.viewer.rayAt(clientX, clientY).intersectObject(this.root, true).find((x) => { const w = x.object.userData["wired"] as WiredHit | undefined; return w && x.object.visible && !(w.kind === "part" && this.away.has(w.ref)); });
    if (h && h.distance > before) return undefined;
    const hit = h?.object.userData["wired"] as WiredHit | undefined;
    if (hit?.kind !== "part" || hit.input) return hit;
    const p = this.parts.get(hit.ref)!, at = p.group.worldToLocal(h!.point.clone());
    const near = (flat: boolean) => {
      let best: { point: string; d: number } | undefined;
      for (const { point } of this.nets!.pointsOf(hit.ref)) {
        const q = p.part.connect.points[point]!.at, d = Math.hypot(at.x - q[0], at.y - q[1], flat ? 0 : at.z - q[2]);
        if (d < (best?.d ?? Infinity)) best = { point, d };
      }
      return best;
    };
    if (p.part.kind === "breadboard") { const n = near(false); return n && n.d < NEAR ? { kind: "hole", ref: hit.ref, point: n.point } : undefined; }
    const n = standsInHoles(p.part) ? (isLeg(h!.object) ? near(true) : undefined) : ((x) => (x && x.d < NEAR ? x : undefined))(near(false));
    return n ? { kind: "pin", ref: hit.ref, point: n.point } : hit;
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
  /** No run: every servo's arm where the part starts, as first drawn. */
  restArms(): void {
    for (const [ref, p] of this.parts) if (p.part.kind === "servo") this.setAngle(ref, p.part.start ?? 0);
  }
  /** Each servo's angle as drawn (deg), for tests. */
  angles(): Record<string, number> {
    return Object.fromEntries([...this.parts].flatMap(([r, p]) => (p.angle === undefined ? [] : [[r, p.angle]])));
  }
  /** Which way each arm really points in the picture (deg about z, by its body's place), for tests. */
  arms(): Record<string, number> {
    return Object.fromEntries([...this.parts].filter(([, p]) => p.part.kind === "servo" && p.movers[0]).map(([r, p]) => {
      const x = new THREE.Vector3(1, 0, 0).applyQuaternion(p.movers[0]!.pivot.getWorldQuaternion(new THREE.Quaternion()));
      return [r, (Math.atan2(x.y, x.x) * 180) / Math.PI];
    }));
  }

  /** One of the assembly's own parts. */
  holds(ref: string): boolean {
    return !!this.parts.get(ref)?.held;
  }
  /**
   * The assembly's own parts whose moving bodies the window hides or draws itself: not drawn here, nor picked. `out`:
   * those that aren't in their place yet (a walkthrough's step): the wires to them are not there either.
   */
  hideHeld(refs: readonly string[], out: readonly string[] = []): void {
    this.away = new Set(refs.filter((r) => this.holds(r)));
    for (const [ref, p] of this.parts) if (p.held) for (const m of p.movers) m.pivot.visible = !this.away.has(ref);
    for (const w of this.wires) for (const o of w.on) o.visible = !w.ends.some((e) => out.includes(e));
    this.viewer.render();
  }
  private away = new Set<string>();
  /** How many wires are seen, and which of the assembly's own parts have their moving bodies drawn here (for tests). */
  seen(): { wires: number; held: string[] } {
    return { wires: this.wires.filter((w) => w.on[0]!.visible).length, held: this.drawsOf().map((x) => x.ref).filter((r) => !this.away.has(r)) };
  }
  /** The bodies of the assembly's own parts that are drawn here, by part. */
  drawsOf(): { ref: string; body: string }[] {
    return [...this.parts].flatMap(([ref, p]) => (p.held?.drawn ? p.movers.map((m) => ({ ref, body: m.def.body })) : []));
  }

  /** The run's lights and what its displays show; the inputs are the panel's (a knob under the hand leads the run). */
  setLights(parts: Record<string, LivePart> | undefined) {
    let moved = false, drawn = false;
    for (const [ref, p] of this.parts) {
      if (p.screen?.show(parts?.[ref]?.device?.display)) drawn = true;
      const want = p.lens ? Math.min(1, Math.max(0, parts?.[ref]?.light ?? 0)) : 0;
      if (want !== p.want) (p.want = want), (moved = true);
    }
    if (drawn && !moved) this.viewer.render();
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

  /** How much of each display's glass is drawn in dots (for tests). */
  glasses(): Record<string, number> {
    return Object.fromEntries([...this.parts].flatMap(([r, p]) => (p.screen ? [[r, p.screen.ink()]] : [])));
  }

  /** How bright each LED is drawn now (for tests). */
  lights(): Record<string, number> {
    return Object.fromEntries([...this.parts].filter(([, p]) => p.lens).map(([r, p]) => [r, p.now]));
  }

  /** Mark parts, pins and nets (picked here or in Zhinü), and what the pointer is on. */
  mark(picked: WiredPicked, hover?: WiredHit) {
    const refs = picked.parts;
    for (const m of this.marked) (m.emissive.copy((m.userData["was"] as THREE.Color | undefined) ?? new THREE.Color(0)), (m.emissiveIntensity = 1));
    this.marked = [];
    const accent = new THREE.Color(getComputedStyle(this.viewer.canvas instanceof Element ? this.viewer.canvas : document.documentElement).getPropertyValue("--accent").trim() || "#c98a2b");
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
    const nets = this.nets, view = this.view;
    this.dropSpots();
    if (!nets || !view) return this.viewer.render();
    const under = !hover || hover.kind === "part" ? [] : hover.kind === "wire" ? [view.wiring.wires[hover.index]?.net] : hover.kind === "hole" ? nets.hole(hover.ref, hover.point).net : [nets.pinAt(hover.ref, hover.point).pin?.net];
    // A picked pin: its leg and hole, and the wires that end in that row or at that socket.
    const ends = new Set(picked.points.flatMap((x) => { const h = nets.holeOf(x.ref, x.point); return h ? [`${h.ref} ${holeStrip(h.point)}`] : [`${x.ref} ${x.point}`]; }));
    const endOf = (e: { ref: string; point: string }) => (this.parts.get(e.ref)?.part.kind === "breadboard" ? `${e.ref} ${holeStrip(e.point)}` : `${e.ref} ${e.point}`);
    view.wiring.wires.forEach((x, i) => {
      const w = this.wires.find((y) => y.index === i), k = picked.nets.has(x.net) || ends.has(endOf(x.from)) || ends.has(endOf(x.to)) ? 0.7 : under.includes(x.net) ? 0.35 : 0;
      if (w && k) tint(w.mat, k);
    });
    const lit = [...picked.points, ...[...refs].flatMap((r) => (this.parts.get(r)?.part.kind === "breadboard" ? [] : nets.pointsOf(r).filter((x) => nets.pinAt(r, x.point).pin))), ...[...picked.nets].flatMap((n) => nets.pointsOn(n))];
    this.spot([...lit, ...lit.flatMap((x) => nets.holeOf(x.ref, x.point) ?? []), ...[...picked.nets].flatMap((n) => nets.holesOn(n))], accent, 0.95);
    const faint = under.flatMap((n) => (n === undefined || picked.nets.has(n) ? [] : [...nets.pointsOn(n), ...nets.holesOn(n)]));
    this.spot([...faint, ...(hover && (hover.kind === "hole" || hover.kind === "pin") ? [{ ref: hover.ref, point: hover.point }] : [])], accent, 0.45);
    this.viewer.render();
  }

  /** How many holes, legs and sockets are lit (for tests). */
  spotsLit(): number {
    return this.spots.filter((x) => (x.material as THREE.MeshBasicMaterial).opacity > 0.9).reduce((a, x) => a + x.count, 0);
  }

  private dropSpots() {
    for (const m of this.spots.splice(0)) { this.root.remove(m); m.geometry.dispose(); (m.material as THREE.Material).dispose(); m.dispose(); }
  }

  /** Light these places: a square over a hole, a socket or a plug's contact, a sleeve round a leg. */
  private spot(at: { ref: string; point: string }[], colour: THREE.Color, opacity: number) {
    const all = [...new Map(at.map((x) => [`${x.ref} ${x.point}`, x])).values()], isLegged = (ref: string) => { const p = this.parts.get(ref)?.part; return !!p && standsInHoles(p); };
    for (const sleeve of [false, true]) {
      const here = all.filter((x) => this.pointOf(x) && isLegged(x.ref) === sleeve);
      if (!here.length) continue;
      const m = new THREE.InstancedMesh(sleeve ? new THREE.CylinderGeometry(0.62, 0.62, 2.4, 12).rotateX(Math.PI / 2).translate(0, 0, 1.2) : new THREE.PlaneGeometry(1.9, 1.9), new THREE.MeshBasicMaterial({ color: colour, transparent: true, opacity, side: THREE.DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4 }), here.length);
      const one = new THREE.Object3D();
      here.forEach((x, i) => {
        const out = sleeve ? Z : this.outOf(x);
        one.quaternion.setFromUnitVectors(Z, out);
        one.position.copy(this.pointOf(x)!).addScaledVector(out, sleeve ? 0 : 0.08);
        one.updateMatrix();
        m.setMatrixAt(i, one.matrix);
      });
      m.raycast = () => undefined;
      m.renderOrder = 2;
      this.root.add(m);
      this.spots.push(m);
    }
  }

  /** Where the camera stands to see everything along `dir`, as near as it fits. */
  private cameraFor(dir: THREE.Vector3, labels = true): { position: THREE.Vector3; target: THREE.Vector3 } | undefined {
    const box = new THREE.Box3();
    for (const p of this.parts.values()) box.expandByObject(p.group);
    for (const l of this.lines) for (const q of l) box.expandByPoint(q);
    if (labels) for (const l of this.labels) box.expandByPoint(l.sprite.position.clone().add(new THREE.Vector3(6, 0, 0)));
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

  /** Where a hole, a leg or a socket is on screen, for tests. */
  screenOfPoint(ref: string, point: string): { x: number; y: number } | undefined {
    const at = this.pointOf({ ref, point });
    return at && this.viewer.project([at.x, at.y, at.z]);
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
    this.dropSpots();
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

/** Where a part of the breadboard is: with it, or where the assembly holds it. */
function putAt(group: THREE.Object3D, w: WiringView["wiring"]["parts"][number], stand: Stand) {
  const held = stand.held.get(w.ref);
  if (held) {
    group.position.fromArray(held.translate as number[]);
    group.quaternion.fromArray(held.rotate as number[]);
  } else {
    group.position.set(...placePoint(stand.at, stand.turn, w.at));
    group.rotation.set(0, 0, ((w.turn + stand.turn) * Math.PI) / 180);
  }
}

/** Part of a leg: the plain shapes and the library's bodies say so (`userData.leg`). */
function isLeg(o: THREE.Object3D | null): boolean {
  for (; o; o = o.parent) if (o.userData["leg"]) return true;
  return false;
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
