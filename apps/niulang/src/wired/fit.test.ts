/** Batch 47 item 1b: every point of every plain shape is where a wire or a leg can really go. */
import { PLUGGED_BOARDS, type Connect, type WiringKind, type WiringPart, wrongPoints } from "@zhinu/core";
import * as THREE from "three";
import { beforeAll, expect, test, vi } from "vitest";
import { boardConnect, breadboardConnect, standInConnect } from "../../../../packages/server/src/code/wiring.ts";
import { standIn } from "./shapes.ts";

// The pictures on a board's top are drawn on a canvas; here nobody looks at them.
beforeAll(() => {
  const g = new Proxy({}, { get: (_, k) => (k === "measureText" ? () => ({ width: 10 }) : () => undefined), set: () => true });
  vi.stubGlobal("document", { createElement: () => ({ getContext: () => g, width: 0, height: 0 }) });
});

export function trianglesOf(o: THREE.Object3D): number[] {
  const out: number[] = [], v = new THREE.Vector3();
  o.updateMatrixWorld(true);
  o.traverse((x) => {
    const m = x as THREE.Mesh;
    // A flat picture isn't the part's body.
    if (!m.isMesh || m.geometry instanceof THREE.PlaneGeometry) return;
    const p = m.geometry.getAttribute("position"), n = m.geometry.index?.count ?? p.count;
    for (let i = 0; i < n; i++) v.fromBufferAttribute(p, m.geometry.index ? m.geometry.index.getX(i) : i).applyMatrix4(m.matrixWorld), out.push(v.x, v.y, v.z);
  });
  return out;
}
const kinds: [string, Partial<WiringPart> & { kind: WiringKind }, Connect][] = [
  ["breadboard", { kind: "breadboard" }, breadboardConnect(30)],
  ["Uno", { kind: "board", board: "uno" }, boardConnect("uno")],
  ...Object.values(PLUGGED_BOARDS).map((b): [string, Partial<WiringPart> & { kind: WiringKind }, Connect] => [b.id, { kind: "board", board: b.id }, boardConnect(b.id)]),
  ...(["led", "resistor", "capacitor", "diode", "button"] as const).map((kind): [string, { kind: WiringKind }, Connect] => [kind, { kind }, standInConnect(kind, 2)]),
  ["electrolytic", { kind: "capacitor", polar: true }, standInConnect("capacitor", 2)],
  ["pot", { kind: "pot" }, standInConnect("pot", 3)],
  ["servo", { kind: "servo" }, standInConnect("servo", 3)],
  ["buzzer", { kind: "buzzer" }, standInConnect("buzzer", 2)],
  ["chip", { kind: "chip" }, standInConnect("chip", 14)],
  ["header", { kind: "header" }, standInConnect("header", 5)],
];
const solid = (part: Partial<WiringPart> & { kind: WiringKind }, connect: Connect) => trianglesOf(standIn({ ref: "X1", pins: [], ...part, connect }));

test.each(kinds)("1b: a wire or a leg can go to every point of the plain %s", (_, part, connect) => {
  expect(wrongPoints(connect, solid(part, connect))).toEqual([]);
});

test("1b: the check finds what Ben found: wires that stand on top of a servo's plug, or go through it", () => {
  const good = standInConnect("servo", 3), tri = solid({ kind: "servo" }, good);
  const at = (p: [number, number, number], out: [number, number, number]) => wrongPoints({ schemaVersion: 1, points: { "+": { at: p, out } } }, tri).join();
  // Just inside the open end, deep in the plug (all of the jumper inside), the wrong way round, and in the air before the open end.
  expect(at([66, 9.5, 1.3], [1, 0, 0])).toMatch(/through the part/);
  expect(at([62, 9.5, 1.3], [1, 0, 0])).toMatch(/through the part/);
  expect(at([57, 9.5, 1.3], [1, 0, 0])).toMatch(/through the part/);
  // The points as they were when Ben found it, of the plain servo and of the library's alike.
  const before = Object.fromEntries([["PWM", 12.04], ["+", 9.5], ["-", 6.96]].map(([n, y]) => [n, { at: [62, y, 2.6], out: [0, 0, 1] }])) as Connect["points"];
  expect(wrongPoints({ schemaVersion: 1, points: before }, tri)).toEqual(["PWM", "+", "-"].map((n) => `${n}: a wire stands on top of the plug there, not in its open end`));
  // And the right ones.
  expect(wrongPoints(good, tri)).toEqual([]);
  expect(at([70, 9.5, 1.3], [-1, 0, 0])).toMatch(/through the part/);
  expect(at([73, 9.5, 1.3], [1, 0, 0])).toMatch(/isn't on the part's surface/);
  expect(at([30, 40, 0], [0, 0, -1])).toMatch(/no leg/);
});
