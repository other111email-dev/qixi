import type { Connect, WiringPart, WiringView } from "@zhinu/core";
import * as THREE from "three";
import { expect, test } from "vitest";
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
