import type { Connect, WiringPart, WiringView } from "@zhinu/core";
import * as THREE from "three";
import { breadboardConnect, standInConnect } from "../../../server/src/code/wiring.ts";
import { expect, test, vi } from "vitest";
import { type Stage, WiredScene } from "./scene.ts";

const legs = (xs: Record<string, number>): Connect => ({ schemaVersion: 1, points: Object.fromEntries(Object.entries(xs).map(([n, x]) => [n, { at: [x, 0, 0], out: [0, 0, 1] }])) });
/** A viewer that looks straight down: client x and y are the table's. */
function stage(parts: WiringPart[], at: [number, number, number][] = parts.map(() => [0, 0, 0]), wires: WiringView["wiring"]["wires"] = []) {
  const extra = new THREE.Group(), camera = new THREE.PerspectiveCamera(40, 1);
  const viewer = { extra, render: () => undefined, canvas: { clientWidth: 100, clientHeight: 100 }, getCamera: () => ({ fov: camera.fov, position: [0, 0, 200], target: [0, 0, 0] }), rayAt: (x: number, y: number) => new THREE.Raycaster(new THREE.Vector3(x, y, 200), new THREE.Vector3(0, 0, -1)) } as unknown as Stage;
  const scene = new WiredScene(viewer);
  scene.show({ wiring: { schemaVersion: 2, parts: parts.map((p, i) => ({ ref: p.ref, at: at[i]!, turn: 0 })), wires }, kept: false, parts, notes: [] } satisfies WiringView);
  extra.updateMatrixWorld(true);
  const centre = (name: string) => { extra.updateMatrixWorld(true); return new THREE.Box3().setFromObject(extra.getObjectByName(name)!).getCenter(new THREE.Vector3()); };
  return { scene, extra, centre };
}
const pot: WiringPart = { ref: "RV1", kind: "pot", pins: [], connect: legs({ 1: -5.08, 2: 0, 3: 5.08 }) };
const button: WiringPart = { ref: "SW1", kind: "button", pins: [], connect: legs({ 1: -2.54, 2: 2.54 }) };

test("1a: a plain potentiometer's knob takes a drag and turns about its shaft", () => {
  const { scene, extra, centre } = stage([pot], [[20, 30, 0]]);
  expect(scene.hitAt(20, 37)).toEqual({ kind: "part", ref: "RV1", input: "turn" });
  // The case beside the knob is the part, not its knob.
  expect(scene.hitAt(26, 33)).toEqual({ kind: "part", ref: "RV1" });
  const knob = extra.getObjectByName("knob")!, way = () => { extra.updateMatrixWorld(true); return new THREE.Vector3(0, 1, 0).applyQuaternion(knob.getWorldQuaternion(new THREE.Quaternion())); };
  scene.setInput("RV1", 0.5);
  expect(way().y).toBeCloseTo(1);
  scene.setInput("RV1", 0);
  const left = way();
  scene.setInput("RV1", 1);
  // Clockwise from above as it goes up: from the left stop over the back to the right one, 280° apart.
  expect(left.x).toBeCloseTo(-Math.sin((140 * Math.PI) / 180));
  expect(way().x).toBeCloseTo(Math.sin((140 * Math.PI) / 180));
  // It stays on its shaft.
  scene.setInput("RV1", 0.5);
  expect(centre("knob").x).toBeCloseTo(20);
});

test("1a: a plain button's cap goes down while it is pressed", () => {
  const { scene, centre } = stage([button]);
  expect(scene.hitAt(0, 0)).toEqual({ kind: "part", ref: "SW1", input: "slide" });
  const up = centre("cap").z;
  scene.setInput("SW1", 1);
  expect(centre("cap").z).toBeLessThan(up - 0.5);
  scene.setInput("SW1", 0);
  expect(centre("cap").z).toBeCloseTo(up);
});

// ---------- Batch 47 items 1 and 1b ----------

test("1b: a wire goes level into a servo's plug, not onto it", () => {
  const servo: WiringPart = { ref: "M1", kind: "servo", pins: [{ number: "1", name: "PWM", net: "S", point: "PWM" }], connect: { schemaVersion: 1, points: { PWM: { at: [70, 12.04, 1.3], out: [1, 0, 0] } } } };
  const pin: WiringPart = { ref: "J1", kind: "header", pins: [], connect: legs({ 1: 0 }) };
  const { extra } = stage([servo, pin], [[0, 0, 0], [120, 60, 0]], [{ net: "S", colour: "#e08a1e", from: { ref: "M1", point: "PWM" }, to: { ref: "J1", point: "1" } }]);
  const wire = extra.children[0]!.children.filter((o) => (o.userData["wired"] as { kind?: string })?.kind === "wire").map((o) => new THREE.Box3().setFromObject(o));
  expect(wire).toHaveLength(3); // the wire and its two plugs
  const plug = wire.find((b) => Math.abs(b.min.x - 70) < 0.5)!;
  // Its plug lies along the servo's, as high as it, starting at the open end.
  expect(plug.max.x - plug.min.x).toBeGreaterThan(6);
  expect(plug.max.z - plug.min.z).toBeLessThan(2.3);
  expect(plug.min.x).toBeGreaterThan(69.8);
  // And the wire never comes back over the plug.
  for (const b of wire) expect(b.min.x).toBeGreaterThan(69.8);
});

test("1: a leg under the pointer is its pin", () => {
  const { scene } = stage([{ ...pot, pins: [{ number: "2", name: "W", net: "WIPER", point: "2" }] }], [[20, 30, 0]]);
  expect(scene.hitAt(20, 30)).toMatchObject({ kind: "pin", ref: "RV1", point: "2" });
});

test("3: in an assembly the breadboard stands as one piece, and the assembly's own servo is only its horn, its wires at its plug", () => {
  const servo: WiringPart = { ref: "M1", kind: "servo", pins: [{ number: "1", name: "PWM", net: "S", point: "PWM" }], connect: { schemaVersion: 1, points: { PWM: { at: [70, 0, 0], out: [1, 0, 0] } }, moving: [{ body: "horn", kind: "turn", origin: [0, 0, 20], axis: [0, 0, 1], from: 0, to: 180 }] } };
  const pin: WiringPart = { ref: "J1", kind: "header", pins: [], connect: legs({ 1: 0 }) };
  const { scene, extra } = stage([servo, pin]);
  const box = (name: string, z: number) => { const m = new THREE.Mesh(new THREE.BoxGeometry(4, 4, 4), new THREE.MeshStandardMaterial()); m.position.z = z; const g = new THREE.Group(); g.name = name; g.add(m); return g; };
  const real = new Map([["M1", new THREE.Group().add(box("case", 10), box("horn", 20))]]);
  const view: WiringView = { wiring: { schemaVersion: 2, parts: [{ ref: "M1", at: [500, 0, 0], turn: 180 }, { ref: "J1", at: [10, 0, 0], turn: 0 }], wires: [{ net: "S", colour: "#e08a1e", from: { ref: "M1", point: "PWM" }, to: { ref: "J1", point: "1" } }] }, kept: false, parts: [servo, pin], notes: [] };
  // Held with its x downwards: a quarter turn about y.
  const q = Math.SQRT1_2, stand = { at: [-100, 0, 0] as [number, number, number], turn: 90, held: new Map([["M1", { translate: [0, 0, 90], rotate: [0, q, 0, q] }]]) };
  scene.show(view, real, stand);
  extra.updateMatrixWorld(true);
  const seen = (name: string) => { const m = extra.getObjectByName(name)!.children[0]!; let o: THREE.Object3D | null = m, on = true; while (o) { on &&= o.visible; o = o.parent; } return on; };
  expect([seen("case"), seen("horn")]).toEqual([false, true]);
  expect(scene.holds("M1")).toBe(true);
  expect(scene.drawsOf()).toEqual([{ ref: "M1", body: "horn" }]);
  const wire = extra.children[0]!.children.filter((o) => (o.userData["wired"] as { kind?: string })?.kind === "wire").map((o) => new THREE.Box3().setFromObject(o));
  // One end at the plug where the servo is held (20 mm up), going down; the other at the header, moved and turned with the breadboard.
  expect(wire.some((b) => Math.abs(b.max.z - 20) < 0.5 && Math.abs(b.min.x + b.max.x) < 0.5)).toBe(true);
  expect(wire.some((b) => b.containsPoint(new THREE.Vector3(-100, 10, 1)))).toBe(true);
  // Until its shape is read there is nothing of it here, so the window's own horn stays.
  scene.show(view, undefined, stand);
  expect(scene.drawsOf()).toEqual([]);
});

test("batch 49: without a run a servo's horn goes back to where the part starts", () => {
  const servo: WiringPart = { ref: "M1", kind: "servo", pins: [], connect: legs({ 1: 0 }), start: 15 };
  const { scene } = stage([servo]);
  const rest = scene.arms()["M1"]!;
  expect(scene.angles()).toEqual({ M1: 15 });
  scene.setAngle("M1", 70);
  expect(scene.arms()["M1"]).toBeCloseTo(rest + 55);
  scene.restArms();
  expect(scene.arms()["M1"]).toBeCloseTo(rest);
  expect(scene.angles()).toEqual({ M1: 15 });
});

test("moved in an assembly, it stands as one drawn there from the start, with the shapes and materials it had", () => {
  const led: WiringPart = { ref: "D1", kind: "led", pins: [], connect: { ...legs({ 1: 0, 2: 2.54 }), light: { body: "lens", colour: "#ff0000" } } };
  const servo: WiringPart = { ref: "M1", kind: "servo", pins: [], connect: legs({ 1: 0 }), start: 15 };
  // Rails in use have labels at their ends, which must not count when a wire's way is chosen.
  const bb: WiringPart = { ref: "BB1", kind: "breadboard", pins: [], connect: breadboardConnect(30) }, holes = Object.keys(bb.connect.points);
  const rail = (sign: string) => holes.filter((h) => h.startsWith(sign)), rows = holes.filter((h) => /^[a-j]\d+$/.test(h));
  const jumps = [2, 9, 16, 23].flatMap((n, i) => [["+", "#cc3333"], ["-", "#222222"]].map(([s, colour], k) => ({ net: s!, colour: colour!, from: { ref: "BB1", point: rail(s!)[n]! }, to: { ref: "BB1", point: rows[(n * 31 + i * 17 + k * 53) % rows.length]! } })));
  const parts = [pot, led, servo, bb], view: WiringView = { wiring: { schemaVersion: 2, parts: parts.map((p, i) => ({ ref: p.ref, at: [i * 30, i * 5, 0], turn: i * 90 })), wires: [{ net: "S", colour: "#e08a1e", from: { ref: "RV1", point: "2" }, to: { ref: "D1", point: "1" } }, { net: "P", colour: "#cc3333", from: { ref: "M1", point: "1" }, to: { ref: "RV1", point: "1" } }, ...jumps] }, kept: false, parts, notes: [] };
  const held = (z: number) => new Map([["M1", { translate: [5, 0, z], rotate: [0, 0, 0, 1] }]]);
  const a = { at: [0, 0, 0] as [number, number, number], turn: 0, held: held(40) }, b = { at: [-60, 20, 5] as [number, number, number], turn: 30, held: held(50) };
  const places = [b, { ...b, at: [150, -80, 0] as [number, number, number], turn: 90 }, { ...a, at: [0, -40, 0] as [number, number, number] }, { ...a, at: [-300, 200, 0] as [number, number, number], turn: 200 }];
  // Node has no canvas for the halo and the rails' labels.
  const ctx = new Proxy({}, { get: (_, k) => (k === "measureText" ? () => ({ width: 10 }) : k === "createRadialGradient" ? () => ({ addColorStop: () => undefined }) : () => undefined), set: () => true });
  vi.stubGlobal("document", { createElement: () => ({ getContext: () => ctx, width: 0, height: 0 }) });
  const { scene, extra } = stage([pot]), fresh = stage([pot]);
  scene.show(view, undefined, a);
  scene.setInput("RV1", 0.8);
  expect(scene.railLabels()).toHaveLength(2);
  const all = (g: THREE.Object3D) => { g.updateMatrixWorld(true); const out: THREE.Object3D[] = []; g.traverse((o) => out.push(o)); return out; };
  const materials = () => all(extra).flatMap((o) => (o as THREE.Mesh).material ?? []), before = materials();
  for (const place of places) {
    expect(scene.move(place)).toBe(true);
    fresh.scene.show(view, undefined, place);
    const mats = materials(), now = all(extra), want = all(fresh.extra);
    expect(mats.length === before.length && mats.every((m, i) => m === before[i])).toBe(true);
    expect(now.length).toBe(want.length);
    let off = 0;
    now.forEach((o, i) => {
      o.matrixWorld.elements.forEach((x, k) => { off = Math.max(off, Math.abs(x - want[i]!.matrixWorld.elements[k]!)); });
      const p = (o as THREE.Mesh).geometry?.getAttribute("position"), q = (want[i] as THREE.Mesh).geometry?.getAttribute("position");
      if (p) p.array.forEach((x, k) => { off = Math.max(off, Math.abs(x - q!.array[k]!)); });
    });
    expect(off).toBeLessThan(1e-3);
  }
  // The servo stands on the breadboard now: that is another drawing.
  expect(scene.move({ ...b, held: new Map() })).toBe(false);
  vi.unstubAllGlobals();
});

test("a wire on a breadboard that was moved takes the way it takes when drawn there: the rails' labels don't count", () => {
  const ctx = new Proxy({}, { get: (_, k) => (k === "measureText" ? () => ({ width: 10 }) : k === "createRadialGradient" ? () => ({ addColorStop: () => undefined }) : () => undefined), set: () => true });
  vi.stubGlobal("document", { createElement: () => ({ getContext: () => ctx, width: 0, height: 0 }) });
  // Among LEDs, which the wires' ways are chosen to leave in sight; seen from the labels' old place, half of them went another way.
  const connect = breadboardConnect(30), holes = Object.keys(connect.points), rows = holes.filter((h) => /^[a-j]\d+$/.test(h));
  const lamps = [3, 8, 13, 18].map((n, i) => ({ part: { ref: `D${i + 1}`, kind: "led", pins: [], connect: standInConnect("led", 2) } satisfies WiringPart, at: connect.points[`e${n}`]!.at }));
  const wires = Array.from({ length: 10 }, (_, i) => { const sign = i % 2 ? "+" : "-"; return { net: sign, colour: "#cc3333", from: { ref: "BB1", point: holes.filter((h) => h.startsWith(sign))[(i * 5) % 25]! }, to: { ref: "BB1", point: rows[i * 7]! } }; });
  const args = [[{ ref: "BB1", kind: "breadboard", pins: [], connect } satisfies WiringPart, ...lamps.map((l) => l.part)], [[0, 0, 0], ...lamps.map((l) => l.at)] as [number, number, number][], wires] as const;
  const moved = stage([...args[0]], [...args[1]], [...args[2]]), view: WiringView = { wiring: { schemaVersion: 2, parts: args[0].map((p, i) => ({ ref: p.ref, at: args[1][i]!, turn: 0 })), wires }, kept: false, parts: [...args[0]], notes: [] };
  const tubes = (g: THREE.Object3D) => { const out: number[][] = []; g.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh && m.geometry instanceof THREE.TubeGeometry) out.push([...m.geometry.getAttribute("position").array]); }); return out; };
  for (const [at, turn] of [[[150, -80, 0], 90], [[-300, 200, 0], 200], [[400, 0, 0], 0]] as [[number, number, number], number][]) {
    const stand = { at, turn, held: new Map() }, fresh = stage([pot]);
    fresh.scene.show(view, undefined, stand);
    expect(moved.scene.move(stand)).toBe(true);
    const a = tubes(moved.extra), b = tubes(fresh.extra);
    expect(a).toHaveLength(10);
    expect(a.map((x, i) => x.some((v, k) => Math.abs(v - b[i]![k]!) > 1e-3))).toEqual(a.map(() => false));
  }
  vi.unstubAllGlobals();
});
