import type { Connect, WiringPart, WiringView } from "@zhinu/core";
import * as THREE from "three";
import { expect, test } from "vitest";
import { railsOf } from "./rails.ts";
import { standIn } from "./shapes.ts";

const connect = (points: Record<string, number>): Connect => ({ schemaVersion: 1, points: Object.fromEntries(Object.entries(points).map(([n, x]) => [n, { at: [x, 0, 0], out: [0, 0, 1] }])) });
const part = (kind: WiringPart["kind"], points: Record<string, number>, more: Partial<WiringPart> = {}): WiringPart => ({ ref: "X1", kind, pins: [], connect: connect(points), ...more });
/** Where a named mark is, along x. */
const markAt = (p: WiringPart, name: string) => {
  const g = standIn(p), o = g.getObjectByName(name);
  g.updateMatrixWorld(true);
  return o && new THREE.Box3().setFromObject(o).getCenter(new THREE.Vector3()).x;
};

test("review 3: a plain electrolytic has its stripe at the - leg, whatever its value and whoever's points it has", () => {
  expect(markAt(part("capacitor", { 1: -1.27, 2: 1.27 }, { value: "47uF", polar: true }), "minus")).toBeGreaterThan(1);
  expect(markAt(part("capacitor", { "-": 0, "+": 2.5, 2: 0, 1: 2.5 }, { value: "47uF", polar: true }), "minus")).toBeLessThan(0);
  expect(markAt(part("capacitor", { 1: -1.27, 2: 1.27 }, { value: "47uF", polar: true }), "plus")).toBeLessThan(0);
  expect(markAt(part("capacitor", { 1: -1.27, 2: 1.27 }, { value: "100n" }), "minus")).toBeUndefined();
});

test("review 3: a plain LED has a mark at its cathode", () => {
  expect(markAt(part("led", { 1: -1.27, 2: 1.27 }), "cathode")).toBeLessThan(-2);
  expect(markAt(part("led", { A: 0, K: 2.54 }), "cathode")).toBeGreaterThan(3);
});

test("review 1: each rail in use says what it carries, on a kept arrangement too", () => {
  const bb: WiringPart = { ref: "BB1", kind: "breadboard", pins: [], connect: connect({ "+1": 0, "+30": 70, "-1": 0, "-30": 70, "j+1": 0, "j+30": 70, a1: 0 }) };
  const wire = (net: string, colour: string, point: string) => ({ net, colour, from: { ref: "A1", point: "x" }, to: { ref: "BB1", point } });
  const view: WiringView = { wiring: { schemaVersion: 2, parts: [], wires: [wire("+3V3", "#d94f8e", "+4"), wire("GND", "#2a2b30", "-1"), wire("/VCC", "#c8402f", "j+2"), wire("S", "#3f9d5a", "a1")] }, kept: true, parts: [bb], notes: [], volts: { "+3V3": 3.3, GND: 0 } };
  expect(railsOf(view).map((r) => [r.at.point, r.text])).toEqual([["+30", "3.3 V"], ["-30", "GND"], ["j+30", "VCC"]]);
});
